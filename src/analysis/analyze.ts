import {
  has,
  intersect,
  PermissionFlagsBits,
  subtract,
  toFlagNames,
} from '../domain/permissions.js';
import { computeGuildPermissions } from '../engine/effective-permissions.js';
import type { Guild, Member, Role, Snowflake } from '../domain/types.js';
import {
  CHANNEL_OVERRIDABLE_DANGEROUS,
  DANGEROUS,
  GUILD_SCOPED_DANGEROUS,
  type AnalysisResult,
  type Finding,
} from './findings.js';

/**
 * Deterministic anomaly detectors over a domain `Guild` (docs/spec/anomaly-analysis.md).
 * Pure: no I/O, no discord.js. Member-dependent detectors require a COMPLETE snapshot;
 * `analyzeGuild` skips them (and records the skip) otherwise — never silently empty.
 */

const NONE = 0n;
const { ManageRoles, Administrator } = PermissionFlagsBits;

// AN-OVERBROAD ---------------------------------------------------------------

function overbroadFindings(role: Role, label: string): Finding[] {
  const out: Finding[] = [];
  const guildScoped = intersect(role.permissions, GUILD_SCOPED_DANGEROUS);
  if (guildScoped !== NONE) {
    out.push({
      ruleId: 'AN-OVERBROAD',
      severity: 'high',
      targetIds: [role.id],
      permissions: toFlagNames(guildScoped),
      message: `${label} が、チャンネル上書きで打ち消せない危険権限を保持`,
    });
  }
  const overridable = intersect(role.permissions, CHANNEL_OVERRIDABLE_DANGEROUS);
  if (overridable !== NONE) {
    out.push({
      ruleId: 'AN-OVERBROAD',
      severity: 'medium',
      targetIds: [role.id],
      permissions: toFlagNames(overridable),
      message: `${label} が危険権限を保持（チャンネル上書きで個別 deny されうる＝潜在）`,
    });
  }
  return out;
}

function detectOverbroad(guild: Guild, complete: boolean): Finding[] {
  const out: Finding[] = [];
  const everyone = guild.roles.find((r) => r.id === guild.id);
  if (!everyone) throw new Error('warden: @everyone role missing from guild');
  out.push(...overbroadFindings(everyone, '@everyone'));
  if (complete && guild.members.length > 0) {
    // `@everyone` is naturally excluded: members never list it in roleIds, so it is never "held by all".
    for (const role of guild.roles) {
      if (guild.members.every((m) => m.roleIds.includes(role.id))) {
        out.push(...overbroadFindings(role, `全員が保持するロール ${role.id}`));
      }
    }
  }
  return out;
}

// AN-ESCALATION --------------------------------------------------------------

/** The position of the member's highest role (the assignment ceiling). `@everyone` is position 0. */
function highestPosition(guild: Guild, member: Member): number {
  let max = 0;
  for (const role of guild.roles) {
    if (member.roleIds.includes(role.id) && role.position > max) max = role.position;
  }
  return max;
}

function detectEscalation(guild: Guild, complete: boolean): Finding[] {
  if (!complete) return [];
  const out: Finding[] = [];
  for (const member of guild.members) {
    // ManageRoles judged at GUILD level — a per-channel deny doesn't remove the assign ability.
    const guildPerms = computeGuildPermissions(guild, member.userId);
    if (!has(guildPerms, ManageRoles)) continue;
    const ceiling = highestPosition(guild, member);
    for (const role of guild.roles) {
      if (role.position >= ceiling) continue; // can only assign roles below the highest
      if (member.roleIds.includes(role.id)) continue; // already holds it
      // Only dangerous perms the member doesn't already have = a real escalation.
      const gained = subtract(intersect(role.permissions, DANGEROUS), guildPerms);
      // Non-admin escalation is a documented, real risk → HIGH.
      const gainedNonAdmin = subtract(gained, Administrator);
      if (gainedNonAdmin !== NONE) {
        out.push({
          ruleId: 'AN-ESCALATION',
          severity: 'high',
          targetIds: [member.userId, role.id],
          permissions: toFlagNames(gainedNonAdmin),
          message: `メンバー ${member.userId} はロール ${role.id} を付与でき昇格しうる（capability・誤設定とは限らない）`,
        });
      }
      // Whether ManageRoles-only can assign an Administrator role is UNGROUNDED (likely false:
      // Discord generally blocks granting perms you lack). Surface it (no false negative) but keep
      // it OUT of the top tier until observed — don't put an unverified path in HIGH.
      if (has(gained, Administrator)) {
        out.push({
          ruleId: 'AN-ESCALATION',
          severity: 'medium',
          targetIds: [member.userId, role.id],
          permissions: ['Administrator'],
          message: `メンバー ${member.userId} はロール ${role.id}（Administrator）を付与しうる — [未接地] ManageRoles のみで Admin ロールを付与できるかは未確認（過剰報告の可能性）`,
        });
      }
    }
  }
  return out;
}

// AN-ORPHAN-OVERWRITE --------------------------------------------------------

function detectOrphanOverwrites(guild: Guild, complete: boolean): Finding[] {
  const out: Finding[] = [];
  const roleIds = new Set(guild.roles.map((r) => r.id));
  const memberIds = new Set(guild.members.map((m) => m.userId));
  for (const channel of guild.channels) {
    for (const ow of channel.overwrites) {
      if (ow.type === 'member' && !complete) continue; // member orphan needs a complete member list
      const exists = ow.type === 'role' ? roleIds.has(ow.id) : memberIds.has(ow.id);
      if (!exists) {
        out.push({
          ruleId: 'AN-ORPHAN-OVERWRITE',
          severity: 'low',
          targetIds: [channel.id, ow.id],
          permissions: [],
          message: `チャンネル ${channel.id} の上書き対象 ${ow.id}（${ow.type}）が存在しない（孤児）`,
        });
      }
    }
  }
  return out;
}

// AN-DEAD-ROLE ---------------------------------------------------------------

function detectDeadRoles(guild: Guild, complete: boolean): Finding[] {
  if (!complete) return [];
  const out: Finding[] = [];
  const rolesWithMembers = new Set<Snowflake>();
  for (const member of guild.members) {
    for (const roleId of member.roleIds) rolesWithMembers.add(roleId);
  }
  for (const role of guild.roles) {
    if (role.id === guild.id) continue; // @everyone is implicitly held by all
    const dangerous = intersect(role.permissions, DANGEROUS);
    if (dangerous !== NONE && !rolesWithMembers.has(role.id)) {
      out.push({
        ruleId: 'AN-DEAD-ROLE',
        severity: 'low',
        targetIds: [role.id],
        permissions: toFlagNames(dangerous),
        message: `ロール ${role.id} は危険権限を持つがメンバー 0（潜在ハザード＋設定ドリフト兆候）`,
      });
    }
  }
  return out;
}

// Composition ----------------------------------------------------------------

const MEMBER_DEPENDENT_DETECTORS: readonly string[] = [
  'AN-ESCALATION (member-aware)',
  'AN-DEAD-ROLE',
  'AN-ORPHAN-OVERWRITE (member targets)',
  'AN-OVERBROAD (all-member-held roles)',
];

/**
 * Run all detectors. With an incomplete snapshot (`complete: false`), member-dependent
 * detectors are skipped and listed in `skipped` (fail-safe — not silently empty).
 */
export function analyzeGuild(guild: Guild, options: { complete: boolean }): AnalysisResult {
  const findings = [
    ...detectOverbroad(guild, options.complete),
    ...detectEscalation(guild, options.complete),
    ...detectOrphanOverwrites(guild, options.complete),
    ...detectDeadRoles(guild, options.complete),
  ];
  return { findings, skipped: options.complete ? [] : MEMBER_DEPENDENT_DETECTORS };
}
