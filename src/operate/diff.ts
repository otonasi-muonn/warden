import { NONE, subtract, type PermissionSet } from '../domain/permissions.js';
import type { Guild, OverwriteType, Snowflake } from '../domain/types.js';
import type { ParsedDesired } from './desired.js';

/**
 * Pure structural diff between a live `Guild` and a desired (explicit-subset) state.
 * Produces a deterministic list of changes for preview (Slice A) and, later, for the
 * real API to drive (Slice B). EXPLICIT SUBSET: targets present in live but absent
 * from desired are NEVER emitted as removals — only listed targets are diffed.
 */

/** A role whose permission bits should change. At least one of `added`/`removed` is non-empty. */
export interface RolePermissionChange {
  readonly kind: 'role-permissions';
  readonly roleId: Snowflake;
  readonly added: PermissionSet;
  readonly removed: PermissionSet;
}

/**
 * A channel overwrite to add or modify. `op: 'add'` when live has no overwrite for
 * this (target,type); `'modify'` when it exists and the bits differ. The four
 * `*Added`/`*Removed` sets describe the delta against the live overwrite (for `'add'`,
 * `*Removed` are `NONE` and `*Added` carry the desired bits).
 */
export interface OverwriteChange {
  readonly kind: 'channel-overwrite';
  readonly channelId: Snowflake;
  readonly targetId: Snowflake;
  readonly targetType: OverwriteType;
  readonly op: 'add' | 'modify';
  readonly allowAdded: PermissionSet;
  readonly allowRemoved: PermissionSet;
  readonly denyAdded: PermissionSet;
  readonly denyRemoved: PermissionSet;
}

/**
 * A member whose ROLE MEMBERSHIP should change (ADR-005). `rolesAdded`/`rolesRemoved` are the
 * delta vs the live member's roles (at least one is non-empty). Delta — not absolute — so the
 * write (`member.roles.add/remove`) never touches managed/booster roles the member already holds.
 */
export interface MemberRolesChange {
  readonly kind: 'member-roles';
  readonly userId: Snowflake;
  readonly rolesAdded: readonly Snowflake[];
  readonly rolesRemoved: readonly Snowflake[];
}

/**
 * A desired target that cannot be diffed against live: the role/channel/member does not
 * exist, or the channel is a thread (threads carry no overwrites — they inherit the
 * parent's). Surfaced so guard can mark it infeasible; never silently dropped.
 */
export interface MissingTarget {
  readonly kind: 'missing-target';
  readonly targetType: 'role' | 'channel' | 'channel-thread' | 'member';
  readonly id: Snowflake;
}

export type Change = RolePermissionChange | OverwriteChange | MemberRolesChange | MissingTarget;

export interface Diff {
  readonly changes: readonly Change[];
}

const overwriteKey = (type: OverwriteType, id: Snowflake): string => `${type}:${id}`;

/**
 * Compute the diff. Roles: `added = desired \ live`, `removed = live \ desired`
 * (a change is emitted only when at least one is non-empty). Overwrites: per
 * (target,type), `add` if absent in live else `modify` with the four-way delta
 * (a `modify` is emitted only when the delta is non-empty). Targets absent in live,
 * or channels that are threads, become {@link MissingTarget}. Members: per managed member,
 * `rolesAdded = desired \ live`, `rolesRemoved = live \ desired` (emitted only when non-empty);
 * a member absent from live becomes a {@link MissingTarget}. Deterministic order: roles, then
 * channels (then their overwrites), then members — all in desired order.
 */
export function computeDiff(live: Guild, desired: ParsedDesired): Diff {
  const changes: Change[] = [];

  const liveRoleById = new Map(live.roles.map((r) => [r.id, r]));
  for (const dRole of desired.roles) {
    const liveRole = liveRoleById.get(dRole.id);
    if (liveRole === undefined) {
      changes.push({ kind: 'missing-target', targetType: 'role', id: dRole.id });
      continue;
    }
    const added = subtract(dRole.permissions, liveRole.permissions);
    const removed = subtract(liveRole.permissions, dRole.permissions);
    if (added !== NONE || removed !== NONE) {
      changes.push({ kind: 'role-permissions', roleId: dRole.id, added, removed });
    }
  }

  const liveChannelById = new Map(live.channels.map((c) => [c.id, c]));
  for (const dChannel of desired.channels) {
    const liveChannel = liveChannelById.get(dChannel.id);
    if (liveChannel === undefined) {
      changes.push({ kind: 'missing-target', targetType: 'channel', id: dChannel.id });
      continue;
    }
    if (liveChannel.type === 'thread') {
      changes.push({ kind: 'missing-target', targetType: 'channel-thread', id: dChannel.id });
      continue;
    }
    const liveOwByKey = new Map(liveChannel.overwrites.map((o) => [overwriteKey(o.type, o.id), o]));
    for (const dOw of dChannel.overwrites) {
      const liveOw = liveOwByKey.get(overwriteKey(dOw.type, dOw.id));
      if (liveOw === undefined) {
        // A desired overwrite the live channel lacks → create it. Listed explicitly,
        // so emit even when both sides are NONE (keeps applyDiff∘computeDiff a faithful
        // round-trip: every desired-listed overwrite is present after apply).
        changes.push({
          kind: 'channel-overwrite',
          channelId: dChannel.id,
          targetId: dOw.id,
          targetType: dOw.type,
          op: 'add',
          allowAdded: dOw.allow,
          allowRemoved: NONE,
          denyAdded: dOw.deny,
          denyRemoved: NONE,
        });
        continue;
      }
      const allowAdded = subtract(dOw.allow, liveOw.allow);
      const allowRemoved = subtract(liveOw.allow, dOw.allow);
      const denyAdded = subtract(dOw.deny, liveOw.deny);
      const denyRemoved = subtract(liveOw.deny, dOw.deny);
      if (
        allowAdded !== NONE ||
        allowRemoved !== NONE ||
        denyAdded !== NONE ||
        denyRemoved !== NONE
      ) {
        changes.push({
          kind: 'channel-overwrite',
          channelId: dChannel.id,
          targetId: dOw.id,
          targetType: dOw.type,
          op: 'modify',
          allowAdded,
          allowRemoved,
          denyAdded,
          denyRemoved,
        });
      }
    }
  }

  // Discord-managed roles (bot/integration/booster) are NEVER manually assigned/removed — like
  // `@everyone`, they sit OUTSIDE explicit-subset management. So a managed role a member holds but
  // desired omits must NOT become a removal (that would refuse the whole apply on a booster role).
  // An EXPLICIT attempt to ADD a managed role still surfaces via guard (infeasible). ADR-005.
  const managedRoleIds = new Set(live.roles.filter((r) => r.managed).map((r) => r.id));
  const liveMemberById = new Map(live.members.map((m) => [m.userId, m]));
  for (const dMember of desired.members) {
    const liveMember = liveMemberById.get(dMember.id);
    if (liveMember === undefined) {
      changes.push({ kind: 'missing-target', targetType: 'member', id: dMember.id });
      continue;
    }
    const liveSet = new Set(liveMember.roleIds);
    const desiredSet = new Set(dMember.roleIds);
    // delta vs live; live/desired both exclude @everyone, so no special-casing needed.
    const rolesAdded = dMember.roleIds.filter((r) => !liveSet.has(r));
    const rolesRemoved = liveMember.roleIds.filter(
      (r) => !desiredSet.has(r) && !managedRoleIds.has(r),
    );
    if (rolesAdded.length > 0 || rolesRemoved.length > 0) {
      changes.push({ kind: 'member-roles', userId: dMember.id, rolesAdded, rolesRemoved });
    }
  }

  return { changes };
}
