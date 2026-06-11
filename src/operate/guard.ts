import { analyzeGuild } from '../analysis/analyze.js';
import { DANGEROUS, type Finding } from '../analysis/findings.js';
import { computeGuildPermissions } from '../engine/effective-permissions.js';
import {
  has,
  intersect,
  NONE,
  PermissionFlagsBits,
  toFlagNames,
  union,
  type PermissionName,
} from '../domain/permissions.js';
import type { Guild, Role, Snowflake } from '../domain/types.js';
import type { Diff, RolePermissionChange } from './diff.js';

/**
 * Pure safety evaluation of a {@link Diff} (sekkei §5.5 安全機構). Three layers:
 *
 *  1. 強い権限の警告 — any change that INCREASES a DANGEROUS capability: adding the bit to
 *     a role's perms, adding it to an overwrite's allow, removing it from an overwrite's deny
 *     (un-restricting), OR granting a member a role that carries dangerous perms → a {@link DangerWarning}.
 *  2. anomaly-delta — re-run the M4 analyzer on live vs the desired guild and surface
 *     findings present ONLY in desired ({@link newAnomalies}). This catches a newly-introduced
 *     AN-ESCALATION (self-escalation), AN-OVERBROAD, etc. NOTE: it is bounded by the analyzer's
 *     own detector coverage — it is a notification of introduced anomalies, NOT a total safety
 *     net. Layer 1 is the direct dangerous-grant signal.
 *  3. Discord 階層 feasibility — the bot can only edit roles below its own highest role,
 *     cannot grant Administrator it does not itself hold, and (for member role assignment) can
 *     only add/remove roles below its highest and never managed/booster roles. Infeasible
 *     changes (incl. missing/thread targets from the diff) → {@link InfeasibleChange}.
 *
 * PRECONDITION: `live`/`desired` MUST be COMPLETE snapshots (full member list). The member-
 * dependent detectors (AN-ESCALATION, AN-DEAD-ROLE) are run with `complete: true`; on a partial
 * snapshot their results — and thus the safety verdict — are invalid. The `plan` CLI guarantees
 * completeness (its fetch fails loud on a missing GUILD_MEMBERS intent).
 *
 * Read-only: returns a report; applies nothing.
 */

/** A change that adds a dangerous permission — requires two-step confirmation before apply. */
export interface DangerWarning {
  readonly kind: 'role-permissions' | 'channel-overwrite' | 'member-roles';
  /** The role id (role change), the overwrite target id, or the member id (member-roles change). */
  readonly targetId: Snowflake;
  /** Present for overwrite changes. */
  readonly channelId?: Snowflake;
  /** The dangerous permission names being added (for member-roles: gained via the granted roles). */
  readonly permissions: readonly PermissionName[];
}

/** A change the managing bot cannot perform (or that targets something unwritable). */
export interface InfeasibleChange {
  readonly reason:
    | 'missing-target'
    | 'thread-target'
    | 'role-above-bot'
    | 'grant-admin-without-admin'
    | 'managed-role';
  readonly targetId: Snowflake;
  readonly detail: string;
}

export interface SafetyReport {
  readonly dangerWarnings: readonly DangerWarning[];
  /** Anomalies the change would INTRODUCE (present in desired, absent in live). */
  readonly newAnomalies: readonly Finding[];
  readonly infeasible: readonly InfeasibleChange[];
  /** True iff any dangerous permission is being added (≥1 {@link DangerWarning}). */
  readonly requiresTwoStepConfirm: boolean;
}

/** What guard needs to know about the managing bot to judge hierarchy feasibility. */
export interface BotContext {
  readonly botUserId: Snowflake;
}

const { Administrator } = PermissionFlagsBits;

/**
 * A finding's stable identity for set-difference. Excludes the free-text `message` and
 * `severity` (the detectors emit each severity as a distinct finding — different ruleId or
 * permission set — so identical key ⇒ identical finding); `targetIds` order is preserved
 * (positional, e.g. `[member, role]` for escalation, so distinct findings never collide);
 * `permissions` is order-normalised.
 *
 * NOTE (equivalent mutants): the key's INTERNAL format (the `|`/`,` separators, the `.sort()`,
 * the `[...]` copy) is unobservable — the same key function is applied to both the live and the
 * desired sides, so any consistent format yields the same set-difference. Mutating the format is
 * behaviourally equivalent and intentionally not test-killable.
 */
const findingKey = (f: Finding): string =>
  `${f.ruleId}|${f.targetIds.join(',')}|${[...f.permissions].sort().join(',')}`;

/** The highest role position the member holds (0 if it holds none of the guild's roles). */
const highestRolePosition = (guild: Guild, roleIds: readonly Snowflake[]): number => {
  const positions = guild.roles.filter((r) => roleIds.includes(r.id)).map((r) => r.position);
  // The empty fallback (`0`) is equivalent to `-Infinity` under the `role.position >= botHighest`
  // test below, since Discord positions are never negative — so that mutant is non-killable.
  return positions.length > 0 ? Math.max(...positions) : 0;
};

/**
 * Evaluate the three safety layers. `desired` is the result of `applyDiff(live, diff)`
 * (passed in so guard stays independent of the apply step and easy to test). The bot's
 * own roles/permissions are read from `live` (a complete snapshot includes the bot).
 */
export function evaluateSafety(
  live: Guild,
  desired: Guild,
  diff: Diff,
  bot: BotContext,
): SafetyReport {
  const dangerWarnings: DangerWarning[] = [];
  const infeasible: InfeasibleChange[] = [];
  const liveRoleById = new Map(live.roles.map((r) => [r.id, r]));

  // Layer 1 (danger) + missing/thread targets — one walk over the changes.
  for (const change of diff.changes) {
    if (change.kind === 'role-permissions') {
      const dangerous = intersect(change.added, DANGEROUS);
      if (dangerous !== NONE) {
        dangerWarnings.push({
          kind: 'role-permissions',
          targetId: change.roleId,
          permissions: toFlagNames(dangerous),
        });
      }
    } else if (change.kind === 'channel-overwrite') {
      // A dangerous capability is increased either by ADDING it to allow, or by REMOVING it
      // from deny (un-restricting re-enables it). Conservative/fail-safe: a deny-removal is
      // flagged even if the target lacks the bit elsewhere — over-warning beats a silent
      // false-negative for a safety preview.
      const dangerous = intersect(union(change.allowAdded, change.denyRemoved), DANGEROUS);
      if (dangerous !== NONE) {
        dangerWarnings.push({
          kind: 'channel-overwrite',
          targetId: change.targetId,
          channelId: change.channelId,
          permissions: toFlagNames(dangerous),
        });
      }
    } else if (change.kind === 'member-roles') {
      // Granting a role that carries dangerous permissions gives the member that capability.
      // (Removing roles never increases capability.) Layer 2 (anomaly-delta) additionally
      // catches a resulting AN-ESCALATION on the post-change guild.
      let dangerous = NONE;
      for (const roleId of change.rolesAdded) {
        const role = liveRoleById.get(roleId);
        if (role !== undefined)
          dangerous = union(dangerous, intersect(role.permissions, DANGEROUS));
      }
      if (dangerous !== NONE) {
        dangerWarnings.push({
          kind: 'member-roles',
          targetId: change.userId,
          permissions: toFlagNames(dangerous),
        });
      }
    } else {
      infeasible.push({
        reason: change.targetType === 'channel-thread' ? 'thread-target' : 'missing-target',
        targetId: change.id,
        detail:
          change.targetType === 'channel-thread'
            ? `チャンネル ${change.id} はスレッドのため上書きを持てない`
            : `対象 ${change.id}（${change.targetType}）がライブに存在しない`,
      });
    }
  }

  // Layer 3 (Discord hierarchy feasibility) for role-permission edits.
  const botMember = live.members.find((m) => m.userId === bot.botUserId);
  const botHighest = botMember === undefined ? 0 : highestRolePosition(live, botMember.roleIds);
  const botHasAdmin =
    botMember !== undefined && has(computeGuildPermissions(live, bot.botUserId), Administrator);

  const roleChangeById = new Map<Snowflake, RolePermissionChange>();
  for (const change of diff.changes) {
    if (change.kind === 'role-permissions') roleChangeById.set(change.roleId, change);
  }
  for (const role of live.roles) {
    const change = roleChangeById.get(role.id);
    if (change === undefined) continue;
    if (role.position >= botHighest) {
      infeasible.push({
        reason: 'role-above-bot',
        targetId: role.id,
        detail: `ロール ${role.id}（position ${String(role.position)}）は bot の最上位 position ${String(botHighest)} 以上で編集不可`,
      });
    }
    if (has(change.added, Administrator) && !botHasAdmin) {
      infeasible.push({
        reason: 'grant-admin-without-admin',
        targetId: role.id,
        detail: `bot 自身が Administrator を持たないため付与できない`,
      });
    }
  }

  // Layer 3 (member role assignment feasibility): the bot can only add/remove roles BELOW its own
  // highest role, and never managed (bot/integration/booster) roles. A desired role absent from the
  // live guild can't be assigned. One reason per role (managed takes precedence over above-bot).
  const checkAssignable = (role: Role, userId: Snowflake): void => {
    if (role.managed) {
      infeasible.push({
        reason: 'managed-role',
        targetId: role.id,
        detail: `ロール ${role.id} は managed（bot/integration/booster）のため付与/剥奪できない（メンバー ${userId}）`,
      });
      return;
    }
    if (role.position >= botHighest) {
      infeasible.push({
        reason: 'role-above-bot',
        targetId: role.id,
        detail: `ロール ${role.id}（position ${String(role.position)}）は bot の最上位 position ${String(botHighest)} 以上で付与/剥奪不可（メンバー ${userId}）`,
      });
    }
  };
  for (const change of diff.changes) {
    if (change.kind !== 'member-roles') continue;
    // Added roles come from desired and MAY not exist (user-authored) → validate existence.
    for (const roleId of change.rolesAdded) {
      const role = liveRoleById.get(roleId);
      if (role === undefined) {
        infeasible.push({
          reason: 'missing-target',
          targetId: roleId,
          detail: `ロール ${roleId} がライブに存在しないためメンバー ${change.userId} へ付与不可`,
        });
        continue;
      }
      checkAssignable(role, change.userId);
    }
    // Removed roles are always live roles (a member's live roleIds ⊆ guild.roles), so iterate the
    // live roles directly — there is no missing-role case to defend against here.
    const removed = new Set(change.rolesRemoved);
    for (const role of live.roles) {
      if (removed.has(role.id)) checkAssignable(role, change.userId);
    }
  }

  // Layer 2 (anomaly-delta): findings present in desired but absent in live.
  const liveKeys = new Set(analyzeGuild(live, { complete: true }).findings.map(findingKey));
  const newAnomalies = analyzeGuild(desired, { complete: true }).findings.filter(
    (f) => !liveKeys.has(findingKey(f)),
  );

  return {
    dangerWarnings,
    newAnomalies,
    infeasible,
    // Two-step confirmation for any dangerous grant AND for any change that INTRODUCES a
    // high-severity anomaly (e.g. a new escalation path) — sekkei §5.5.
    requiresTwoStepConfirm:
      dangerWarnings.length > 0 || newAnomalies.some((f) => f.severity === 'high'),
  };
}
