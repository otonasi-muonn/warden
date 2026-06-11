import { fromFlagNames, intersect, NONE, PermissionFlagsBits } from '../domain/permissions.js';
import type { PermissionName, PermissionSet } from '../domain/permissions.js';
import type { OverwriteType, Snowflake } from '../domain/types.js';

/**
 * The "desired state" file (sekkei §5.5). EXPLICIT SUBSET semantics: only the
 * roles/channels listed here are managed — anything absent is never touched
 * (never deleted, never stripped). Authored by humans as flag NAMES and reviewed
 * in Git; {@link parseDesired} validates and converts to a bigint `PermissionSet`,
 * failing loud on malformed input (never silently coerces).
 *
 * Slice A is read-only: this feeds diff + safety preview; there are no writes.
 */

/** A managed role's TARGET full permission bits (not a delta — the diff derives the delta vs live). */
export interface DesiredRole {
  readonly id: Snowflake;
  readonly permissions: PermissionSet;
}

/** A managed channel overwrite's target allow/deny bits. */
export interface DesiredOverwrite {
  readonly id: Snowflake;
  readonly type: OverwriteType;
  readonly allow: PermissionSet;
  readonly deny: PermissionSet;
}

/** A managed channel and the (subset of) overwrites to bring to a target state. */
export interface DesiredChannel {
  readonly id: Snowflake;
  readonly overwrites: readonly DesiredOverwrite[];
}

/**
 * A managed member's TARGET role set (ADR-005). `roleIds` is the ABSOLUTE desired set of role
 * ids the member should hold (NOT a delta — diff derives add/remove vs live). `@everyone`
 * (id === guildId) is implicit and must NOT be listed.
 */
export interface DesiredMember {
  readonly id: Snowflake;
  readonly roleIds: readonly Snowflake[];
}

/** The validated desired state: an explicit subset of roles/channels/members to manage. */
export interface ParsedDesired {
  readonly guildId: Snowflake;
  readonly roles: readonly DesiredRole[];
  readonly channels: readonly DesiredChannel[];
  readonly members: readonly DesiredMember[];
}

// ---------------------------------------------------------------------------
// Internal helpers — all narrowing done without `any` or `!`
// ---------------------------------------------------------------------------

/** True iff `v` is a non-null, non-array plain object. */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Validate that `names` is an array of strings and every string is a known
 * `PermissionFlagsBits` key; returns the validated names.
 */
function validatePermNames(names: unknown, context: string): PermissionName[] {
  if (!Array.isArray(names)) {
    throw new Error(`warden: ${context} must be an array of permission names, got ${typeof names}`);
  }
  const result: PermissionName[] = [];
  for (const item of names) {
    if (typeof item !== 'string') {
      throw new Error(`warden: ${context} contains a non-string entry: ${String(item)}`);
    }
    if (!(item in PermissionFlagsBits)) {
      throw new Error(`warden: ${context} contains unknown permission name "${item}"`);
    }
    result.push(item as PermissionName);
  }
  return result;
}

/** Parse a raw role entry and return a `DesiredRole`. */
function parseRole(raw: unknown, index: number): DesiredRole {
  const ctx = `roles[${String(index)}]`;
  if (!isPlainObject(raw)) {
    throw new Error(`warden: ${ctx} must be a plain object`);
  }
  const { id, permissions } = raw;
  if (typeof id !== 'string' || id === '') {
    throw new Error(`warden: ${ctx}.id must be a non-empty string`);
  }
  const names = validatePermNames(permissions, `${ctx}.permissions`);
  return { id, permissions: fromFlagNames(names) };
}

/** Parse a raw overwrite entry within a channel. */
function parseOverwrite(raw: unknown, chCtx: string, index: number): DesiredOverwrite {
  const ctx = `${chCtx}.overwrites[${String(index)}]`;
  if (!isPlainObject(raw)) {
    throw new Error(`warden: ${ctx} must be a plain object`);
  }
  const { id, type, allow, deny } = raw;
  if (typeof id !== 'string' || id === '') {
    throw new Error(`warden: ${ctx}.id must be a non-empty string`);
  }
  if (type !== 'role' && type !== 'member') {
    throw new Error(`warden: ${ctx}.type must be "role" or "member", got ${String(type)}`);
  }
  const allowNames = validatePermNames(allow, `${ctx}.allow`);
  const denyNames = validatePermNames(deny, `${ctx}.deny`);
  const allowBits = fromFlagNames(allowNames);
  const denyBits = fromFlagNames(denyNames);
  if (intersect(allowBits, denyBits) !== NONE) {
    throw new Error(`warden: ${ctx} has bits in both allow and deny (allow ∩ deny ≠ ∅)`);
  }
  return { id, type, allow: allowBits, deny: denyBits };
}

/** Parse a raw channel entry and return a `DesiredChannel`. */
function parseChannel(raw: unknown, index: number): DesiredChannel {
  const ctx = `channels[${String(index)}]`;
  if (!isPlainObject(raw)) {
    throw new Error(`warden: ${ctx} must be a plain object`);
  }
  const { id, overwrites } = raw;
  if (typeof id !== 'string' || id === '') {
    throw new Error(`warden: ${ctx}.id must be a non-empty string`);
  }
  // Missing overwrites key → treat as empty array (explicit-subset leniency)
  const rawOverwrites: unknown = overwrites === undefined ? [] : overwrites;
  if (!Array.isArray(rawOverwrites)) {
    throw new Error(`warden: ${ctx}.overwrites must be an array`);
  }
  const seenOw = new Set<string>();
  const parsedOverwrites: DesiredOverwrite[] = [];
  for (let i = 0; i < rawOverwrites.length; i++) {
    const ow = parseOverwrite(rawOverwrites[i], ctx, i);
    const key = `${ow.id}:${ow.type}`;
    if (seenOw.has(key)) {
      throw new Error(`warden: ${ctx} has duplicate overwrite (id="${ow.id}", type="${ow.type}")`);
    }
    seenOw.add(key);
    parsedOverwrites.push(ow);
  }
  return { id, overwrites: parsedOverwrites };
}

/** Parse a raw member entry and return a `DesiredMember`. */
function parseMember(raw: unknown, index: number, guildId: Snowflake): DesiredMember {
  const ctx = `members[${String(index)}]`;
  if (!isPlainObject(raw)) {
    throw new Error(`warden: ${ctx} must be a plain object`);
  }
  const { id, roleIds } = raw;
  if (typeof id !== 'string' || id === '') {
    throw new Error(`warden: ${ctx}.id must be a non-empty string`);
  }
  if (!Array.isArray(roleIds)) {
    throw new Error(`warden: ${ctx}.roleIds must be an array of role ids`);
  }
  const seen = new Set<string>();
  const result: Snowflake[] = [];
  for (const rid of roleIds) {
    if (typeof rid !== 'string' || rid === '') {
      throw new Error(`warden: ${ctx}.roleIds contains a non-string or empty id`);
    }
    if (rid === guildId) {
      throw new Error(
        `warden: ${ctx}.roleIds must not include @everyone (id === guildId "${guildId}") — it is implicit and unmanageable`,
      );
    }
    if (seen.has(rid)) {
      throw new Error(`warden: ${ctx}.roleIds has duplicate role id "${rid}"`);
    }
    seen.add(rid);
    result.push(rid);
  }
  return { id, roleIds: result };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Parse + validate a raw desired-state value (e.g. `JSON.parse` output) into a
 * {@link ParsedDesired}. Throws (fail-loud) on: non-object shape; missing/empty
 * `guildId`; unknown permission name; `allow ∩ deny ≠ ∅` (a bit both allowed and
 * denied is meaningless); duplicate role id, channel id, or overwrite (id,type).
 *
 * Thread / non-existent targets are LIVE-relative and rejected later (diff/guard),
 * not here — `parseDesired` has no live guild.
 */
export function parseDesired(raw: unknown): ParsedDesired {
  if (!isPlainObject(raw)) {
    throw new Error(
      `warden: parseDesired expects a plain object, got ${raw === null ? 'null' : Array.isArray(raw) ? 'array' : typeof raw}`,
    );
  }

  // --- guildId ---
  const { guildId, roles: rawRoles, channels: rawChannels, members: rawMembers } = raw;
  if (typeof guildId !== 'string' || guildId === '') {
    throw new Error(
      `warden: guildId must be a non-empty string, got ${guildId === undefined ? 'undefined' : JSON.stringify(guildId)}`,
    );
  }

  // --- roles ---
  const rolesInput: unknown = rawRoles === undefined ? [] : rawRoles;
  if (!Array.isArray(rolesInput)) {
    throw new Error(`warden: roles must be an array`);
  }
  const seenRoles = new Set<string>();
  const roles: DesiredRole[] = [];
  for (let i = 0; i < rolesInput.length; i++) {
    const role = parseRole(rolesInput[i], i);
    if (seenRoles.has(role.id)) {
      throw new Error(`warden: duplicate role id "${role.id}"`);
    }
    seenRoles.add(role.id);
    roles.push(role);
  }

  // --- channels ---
  const channelsInput: unknown = rawChannels === undefined ? [] : rawChannels;
  if (!Array.isArray(channelsInput)) {
    throw new Error(`warden: channels must be an array`);
  }
  const seenChannels = new Set<string>();
  const channels: DesiredChannel[] = [];
  for (let i = 0; i < channelsInput.length; i++) {
    const channel = parseChannel(channelsInput[i], i);
    if (seenChannels.has(channel.id)) {
      throw new Error(`warden: duplicate channel id "${channel.id}"`);
    }
    seenChannels.add(channel.id);
    channels.push(channel);
  }

  // --- members ---
  const membersInput: unknown = rawMembers === undefined ? [] : rawMembers;
  if (!Array.isArray(membersInput)) {
    throw new Error(`warden: members must be an array`);
  }
  const seenMembers = new Set<string>();
  const members: DesiredMember[] = [];
  for (let i = 0; i < membersInput.length; i++) {
    const member = parseMember(membersInput[i], i, guildId);
    if (seenMembers.has(member.id)) {
      throw new Error(`warden: duplicate member id "${member.id}"`);
    }
    seenMembers.add(member.id);
    members.push(member);
  }

  return { guildId, roles, channels, members };
}
