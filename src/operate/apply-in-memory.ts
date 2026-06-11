import { subtract, union } from '../domain/permissions.js';
import type { Channel, ChannelOverwrite, Guild, Role } from '../domain/types.js';
import type { Diff, OverwriteChange, RolePermissionChange } from './diff.js';

/**
 * Overlay a {@link Diff} onto a copy of the live guild to produce the "desired guild",
 * purely in memory. Used by guard's anomaly-delta (re-analyze the post-change guild)
 * and, in Slice B, as the single source the real-API writes are derived from.
 *
 * Pure: the input `live` is never mutated (domain types are `readonly`; the result is
 * rebuilt). `MissingTarget` changes are skipped (nothing to apply). Targets/overwrites
 * not mentioned by the diff are carried over unchanged (explicit-subset).
 */
export function applyDiff(live: Guild, diff: Diff): Guild {
  // Index changes by kind for efficient lookup
  const roleChanges = new Map<string, RolePermissionChange>();
  const overwriteAdditions = new Map<string, OverwriteChange[]>();
  const overwriteModifications = new Map<string, Map<string, OverwriteChange>>();

  for (const change of diff.changes) {
    if (change.kind === 'role-permissions') {
      roleChanges.set(change.roleId, change);
    } else if (change.kind === 'channel-overwrite') {
      const owKey = `${change.targetType}:${change.targetId}`;
      if (change.op === 'add') {
        const list = overwriteAdditions.get(change.channelId) ?? [];
        list.push(change);
        overwriteAdditions.set(change.channelId, list);
      } else {
        // op === 'modify'
        const byKey =
          overwriteModifications.get(change.channelId) ?? new Map<string, OverwriteChange>();
        byKey.set(owKey, change);
        overwriteModifications.set(change.channelId, byKey);
      }
    }
    // MissingTarget: skip — no effect
  }

  const newRoles: Role[] = live.roles.map((r) => {
    const c = roleChanges.get(r.id);
    if (c === undefined) return { ...r };
    return { ...r, permissions: union(subtract(r.permissions, c.removed), c.added) };
  });

  const newChannels: Channel[] = live.channels.map((ch) => {
    const additions = overwriteAdditions.get(ch.id);
    const modifications = overwriteModifications.get(ch.id);

    if (additions === undefined && modifications === undefined) {
      // No changes for this channel — shallow-copy it with a new overwrites array
      return { ...ch, overwrites: [...ch.overwrites] };
    }

    // Apply modifications to existing overwrites
    const newOverwrites: ChannelOverwrite[] = ch.overwrites.map((ow) => {
      const owKey = `${ow.type}:${ow.id}`;
      const mod = modifications?.get(owKey);
      if (mod === undefined) return { ...ow };
      return {
        ...ow,
        allow: union(subtract(ow.allow, mod.allowRemoved), mod.allowAdded),
        deny: union(subtract(ow.deny, mod.denyRemoved), mod.denyAdded),
      };
    });

    // Append new overwrites
    if (additions !== undefined) {
      for (const add of additions) {
        newOverwrites.push({
          id: add.targetId,
          type: add.targetType,
          allow: add.allowAdded,
          deny: add.denyAdded,
        });
      }
    }

    return { ...ch, overwrites: newOverwrites };
  });

  return { ...live, roles: newRoles, channels: newChannels };
}
