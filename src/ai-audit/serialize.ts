import type { Finding } from '../analysis/findings.js';
import { toFlagNames, type PermissionName } from '../domain/permissions.js';
import type { Channel, Guild, Member, Role } from '../domain/types.js';

/**
 * M6 audit payload (ADR-004). Builds a readable JSON snapshot of a guild's permission structure
 * (real role/member/channel NAMES + ids, permissions rendered as flag names) plus the deterministic
 * M4 findings, for Claude Code to audit. Names are included ON PURPOSE — they are the contextual
 * signal that lets the model find ambiguous risks rule-based detection misses (a "Muted" role that
 * can still post, an "announcements" channel @everyone can write to, etc.).
 *
 * No pseudonymization (removed in ADR-004): Discord display names are handles, not legal PII, and
 * for self-audit the graph already travels to the model the way the rest of the repo does. Pure —
 * no I/O, no discord.js; permission bitfields are rendered via the engine's `toFlagNames`.
 */

interface AuditRole {
  readonly id: string;
  readonly name?: string;
  readonly permissions: readonly PermissionName[];
  readonly position: number;
}

interface AuditOverwrite {
  readonly id: string;
  readonly type: 'role' | 'member';
  readonly allow: readonly PermissionName[];
  readonly deny: readonly PermissionName[];
}

interface AuditChannel {
  readonly id: string;
  readonly name?: string;
  readonly type: string;
  readonly parentId?: string;
  readonly overwrites: readonly AuditOverwrite[];
}

interface AuditMember {
  readonly id: string;
  readonly name?: string;
  readonly roleIds: readonly string[];
}

interface AuditPayload {
  readonly note: string;
  readonly guild: {
    readonly ownerId: string;
    /** The base role held by all members (`id === guild.id`). */
    readonly everyoneRoleId: string;
    readonly roles: readonly AuditRole[];
    readonly members: readonly AuditMember[];
    readonly channels: readonly AuditChannel[];
  };
  /** What M4's deterministic rules already flagged — do not re-report these. */
  readonly knownFindings: readonly Finding[];
}

const NOTE =
  "This is a Discord guild's full permission structure (real role/member/channel names + ids, " +
  'permissions as flag names) plus the findings M4 already detected (knownFindings). Report only ' +
  'NEW, ambiguous risks NOT already in knownFindings — as advice, not verdicts — citing the ' +
  "roles/members/channels involved. A human acts via warden's human-gated plan→apply; never apply changes yourself.";

function roleView(r: Role): AuditRole {
  const base = { id: r.id, permissions: toFlagNames(r.permissions), position: r.position };
  return r.name === undefined || r.name === '' ? base : { ...base, name: r.name };
}

function memberView(m: Member): AuditMember {
  const base = { id: m.userId, roleIds: m.roleIds };
  return m.displayName === undefined || m.displayName === ''
    ? base
    : { ...base, name: m.displayName };
}

function channelView(c: Channel): AuditChannel {
  const overwrites: AuditOverwrite[] = c.overwrites.map((ow) => ({
    id: ow.id,
    type: ow.type,
    allow: toFlagNames(ow.allow),
    deny: toFlagNames(ow.deny),
  }));
  const base = { id: c.id, type: c.type, overwrites };
  const withParent = c.parentId === undefined ? base : { ...base, parentId: c.parentId };
  return c.name === undefined || c.name === '' ? withParent : { ...withParent, name: c.name };
}

/**
 * Serialize a guild + its M4 findings into the readable audit payload (deterministic JSON,
 * 2-space indent). Real names are kept; the model uses them to reason about intent.
 */
export function serializeAuditPayload(guild: Guild, findings: readonly Finding[]): string {
  const payload: AuditPayload = {
    note: NOTE,
    guild: {
      ownerId: guild.ownerId,
      everyoneRoleId: guild.id,
      roles: guild.roles.map(roleView),
      members: guild.members.map(memberView),
      channels: guild.channels.map(channelView),
    },
    knownFindings: findings,
  };
  return JSON.stringify(payload, null, 2);
}
