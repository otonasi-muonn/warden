import { fromFlagNames, type PermissionName, type PermissionSet } from '../domain/permissions.js';
import type { Snowflake } from '../domain/types.js';

/** Severity of an anomaly. `high` = active hazard, `medium` = latent/channel-overridable, `low` = hygiene. */
export type Severity = 'high' | 'medium' | 'low';

export type RuleId = 'AN-OVERBROAD' | 'AN-ESCALATION' | 'AN-ORPHAN-OVERWRITE' | 'AN-DEAD-ROLE';

export interface Finding {
  readonly ruleId: RuleId;
  readonly severity: Severity;
  /** The role/member/channel ids this finding is about. */
  readonly targetIds: readonly Snowflake[];
  /** The dangerous permissions involved, by name. */
  readonly permissions: readonly PermissionName[];
  readonly message: string;
}

export interface AnalysisResult {
  readonly findings: readonly Finding[];
  /** Detectors not fully evaluated because the snapshot was incomplete (fail-safe — not silently empty). */
  readonly skipped: readonly string[];
}

/**
 * Dangerous permissions split by whether a CHANNEL OVERWRITE can cancel the guild grant's
 * effect (see docs/spec/anomaly-analysis.md §1). NOT "does the bit appear in overwrites":
 * `ManageRoles` appears as "Manage Permissions" in overwrites, but its guild assign ability
 * cannot be revoked per-channel → guild-scoped.
 */
export const GUILD_SCOPED_DANGEROUS: PermissionSet = fromFlagNames([
  'Administrator',
  'ManageGuild',
  'ManageRoles',
  'BanMembers',
  'KickMembers',
  'ModerateMembers',
  'ManageNicknames',
  'ManageGuildExpressions',
  'ManageEvents',
  'ViewAuditLog',
]);

/** Dangerous permissions a per-channel overwrite CAN deny (so a guild grant is only latent). */
export const CHANNEL_OVERRIDABLE_DANGEROUS: PermissionSet = fromFlagNames([
  'ManageChannels',
  'ManageWebhooks',
  'ManageMessages',
  'ManageThreads',
  'MentionEveryone',
]);

/** Union of all dangerous permissions. */
export const DANGEROUS: PermissionSet = GUILD_SCOPED_DANGEROUS | CHANNEL_OVERRIDABLE_DANGEROUS;
