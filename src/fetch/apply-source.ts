import type { Client } from 'discord.js';
import {
  has,
  PermissionFlagsBits,
  type PermissionName,
  type PermissionSet,
} from '../domain/permissions.js';
import type { Guild as DomainGuild, Snowflake } from '../domain/types.js';
import type { Change } from '../operate/diff.js';

/**
 * discord.js write orchestration for M5 Slice B (structure apply). The `Client` is
 * injected (type-only import — no discord.js runtime here), so this is unit-testable
 * with a stub client AND validated live by smoke (calibration: IO = contract/stub +
 * smoke, never engine-grade).
 *
 * The ABSOLUTE target state comes from the `desired` guild (`applyDiff` output) — the
 * change list only says WHICH targets to write. `role.setPermissions` and
 * `permissionOverwrites.edit` take absolute values, so re-applying is idempotent.
 *
 * STOP-ON-FAILURE: writes run in order; the first failure stops the run and is recorded
 * in {@link ApplyResult.stoppedAt}. Recovery = re-run `plan` (live is re-read, the diff
 * shows only the remaining delta). No rollback — Discord has no transactions and a revert
 * write could itself fail (ADR-001).
 *
 * PRECONDITION: the caller (the `apply` CLI) has already enforced the safety gate — it
 * refuses when guard reports `infeasible`, so `MissingTarget` changes never reach here.
 */

export interface AppliedChange {
  readonly kind: 'role-permissions' | 'channel-overwrite' | 'member-roles';
  /** Role id, overwrite target id, or member (user) id. */
  readonly targetId: Snowflake;
  /** Present for overwrite changes. */
  readonly channelId?: Snowflake;
}

export interface ApplyFailure {
  readonly change: Change;
  readonly message: string;
}

export interface ApplyResult {
  readonly applied: readonly AppliedChange[];
  /** Present iff a write failed — application STOPPED here (stop-on-failure). */
  readonly stoppedAt?: ApplyFailure;
}

const PERMISSION_NAMES = Object.keys(PermissionFlagsBits) as PermissionName[];

/**
 * Build the EXACT per-permission overwrite options from a desired overwrite's allow/deny.
 * Every known permission is set explicitly (allow→true, deny→false, neither→null) so the
 * edit brings the overwrite to exactly the desired state — clearing any live bits not in
 * desired — while `.edit` (not `.set`) touches only this target, preserving the others
 * (explicit-subset).
 */
const overwriteEditOptions = (
  allow: PermissionSet,
  deny: PermissionSet,
): Partial<Record<PermissionName, boolean | null>> => {
  const options: Partial<Record<PermissionName, boolean | null>> = {};
  for (const name of PERMISSION_NAMES) {
    const bit = PermissionFlagsBits[name];
    options[name] = has(allow, bit) ? true : has(deny, bit) ? false : null;
  }
  return options;
};

const REASON = 'warden: structure apply (M5)';
/** Distinct audit-log reason so member role changes are legible in Discord's audit log (ADR-005). */
const MEMBER_REASON = 'warden: member role apply (ADR-005)';

/**
 * Apply the structural `changes` to the live guild, pushing each target's absolute desired
 * state. Returns what was applied; on the first failure, stops and records
 * {@link ApplyResult.stoppedAt}.
 */
export async function applyChanges(
  client: Client,
  guildId: Snowflake,
  changes: readonly Change[],
  desired: DomainGuild,
): Promise<ApplyResult> {
  const guild = await client.guilds.fetch(guildId);
  const applied: AppliedChange[] = [];

  for (const change of changes) {
    try {
      if (change.kind === 'role-permissions') {
        const desiredRole = desired.roles.find((r) => r.id === change.roleId);
        if (desiredRole === undefined) {
          throw new Error(`warden: desired state missing role ${change.roleId}`);
        }
        const role = await guild.roles.fetch(change.roleId);
        if (role === null) {
          throw new Error(`warden: role ${change.roleId} not found on the live guild`);
        }
        await role.setPermissions(desiredRole.permissions, REASON);
        applied.push({ kind: 'role-permissions', targetId: change.roleId });
      } else if (change.kind === 'channel-overwrite') {
        const desiredOw = desired.channels
          .find((c) => c.id === change.channelId)
          ?.overwrites.find((o) => o.id === change.targetId && o.type === change.targetType);
        if (desiredOw === undefined) {
          throw new Error(`warden: desired state missing overwrite ${change.targetId}`);
        }
        const channel = await guild.channels.fetch(change.channelId);
        if (channel === null || !('permissionOverwrites' in channel)) {
          throw new Error(`warden: channel ${change.channelId} not found or not editable`);
        }
        await channel.permissionOverwrites.edit(
          change.targetId,
          overwriteEditOptions(desiredOw.allow, desiredOw.deny),
          { reason: REASON },
        );
        applied.push({
          kind: 'channel-overwrite',
          targetId: change.targetId,
          channelId: change.channelId,
        });
      } else if (change.kind === 'member-roles') {
        // Member roles are written as a DELTA (add/remove), not an absolute set — so managed/booster
        // roles the member holds are never touched (ADR-005). Both calls are idempotent.
        // add THEN remove, sequentially (each is its own PATCH). If add succeeds but remove fails,
        // stop-on-failure records it; re-running plan/apply converges (add is then a no-op).
        const m = await guild.members.fetch(change.userId);
        if (change.rolesAdded.length > 0) await m.roles.add(change.rolesAdded, MEMBER_REASON);
        if (change.rolesRemoved.length > 0)
          await m.roles.remove(change.rolesRemoved, MEMBER_REASON);
        applied.push({ kind: 'member-roles', targetId: change.userId });
      }
      // `missing-target` is gated out by the CLI before apply — skipped defensively.
    } catch (e: unknown) {
      return {
        applied,
        stoppedAt: { change, message: e instanceof Error ? e.message : String(e) },
      };
    }
  }

  return { applied };
}
