import {
  ALL,
  has,
  intersect,
  NONE,
  PermissionFlagsBits,
  subtract,
  union,
  type PermissionSet,
} from '../domain/permissions.js';
import type { Channel, ChannelType, Guild, Member, Role, Snowflake } from '../domain/types.js';

/**
 * The two outputs of the effective-permission engine. See
 * `docs/spec/effective-permissions.md` §1.
 *
 * - `raw`: the official `compute_permissions` result (bit math only). Matches the
 *   Discord API / `discord.js.permissionsIn` — usable as a differential oracle.
 * - `effective`: `raw` with the implicit denies, timeout, and thread send-gate
 *   applied. Invariant: `effective ⊆ raw`.
 */
export interface ChannelPermissions {
  readonly raw: PermissionSet;
  readonly effective: PermissionSet;
}

const {
  Administrator,
  ViewChannel,
  SendMessages,
  SendMessagesInThreads,
  ReadMessageHistory,
  Connect,
} = PermissionFlagsBits;

/** Permissions implicitly denied when the governing send bit is absent (EP-DENY-SEND). */
const SEND_DEPENDENTS: PermissionSet =
  PermissionFlagsBits.MentionEveryone |
  PermissionFlagsBits.SendTTSMessages |
  PermissionFlagsBits.AttachFiles |
  PermissionFlagsBits.EmbedLinks;

/** Voice/stage perms that require being connected; voided when CONNECT is denied (EP-DENY-CONNECT). */
const VOICE_CONNECT_DEPENDENT: PermissionSet =
  PermissionFlagsBits.Speak |
  PermissionFlagsBits.Stream |
  PermissionFlagsBits.PrioritySpeaker |
  PermissionFlagsBits.UseVAD |
  PermissionFlagsBits.RequestToSpeak |
  PermissionFlagsBits.UseEmbeddedActivities |
  PermissionFlagsBits.UseSoundboard |
  PermissionFlagsBits.UseExternalSounds;

/** The only permissions a timed-out member retains (EP-TIMEOUT). */
const TIMEOUT_ALLOWED: PermissionSet = union(ViewChannel, ReadMessageHistory);

function requireRole(guild: Guild, roleId: Snowflake): Role {
  const role = guild.roles.find((r) => r.id === roleId);
  if (!role) throw new Error(`warden: role not found: ${roleId}`);
  return role;
}

function requireMember(guild: Guild, memberId: Snowflake): Member {
  const member = guild.members.find((m) => m.userId === memberId);
  if (!member) throw new Error(`warden: member not found: ${memberId}`);
  return member;
}

function requireChannel(guild: Guild, channelId: Snowflake): Channel {
  const channel = guild.channels.find((c) => c.id === channelId);
  if (!channel) throw new Error(`warden: channel not found: ${channelId}`);
  return channel;
}

/** A thread inherits its parent's overwrites (EP-THREAD-INHERIT); other channels use their own. */
function overwriteSource(guild: Guild, channel: Channel): Channel {
  if (channel.type !== 'thread') return channel;
  if (channel.parentId === undefined)
    throw new Error(`warden: thread without parent: ${channel.id}`);
  return requireChannel(guild, channel.parentId);
}

/** EP-BASE: @everyone base OR every held role's permissions. */
function basePermissions(guild: Guild, member: Member): PermissionSet {
  let base = requireRole(guild, guild.id).permissions;
  for (const roleId of member.roleIds) {
    base = union(base, requireRole(guild, roleId).permissions);
  }
  return base;
}

/** EP-CH-EVERYONE / EP-CH-ROLE / EP-CH-MEMBER: apply the channel overwrites in order. */
function applyOverwrites(
  base: PermissionSet,
  guild: Guild,
  member: Member,
  source: Channel,
): PermissionSet {
  const byId = new Map(source.overwrites.map((o) => [o.id, o]));
  let permissions = base;

  const everyone = byId.get(guild.id); // @everyone overwrite is keyed by the guild id
  if (everyone) permissions = union(subtract(permissions, everyone.deny), everyone.allow);

  let allow = NONE;
  let deny = NONE;
  for (const roleId of member.roleIds) {
    const ow = byId.get(roleId);
    if (ow) {
      allow = union(allow, ow.allow);
      deny = union(deny, ow.deny);
    }
  }
  permissions = union(subtract(permissions, deny), allow);

  const memberOw = byId.get(member.userId);
  if (memberOw) permissions = union(subtract(permissions, memberOw.deny), memberOw.allow);

  return permissions;
}

function isTimedOut(member: Member, now: Date): boolean {
  // This guard is required for type-narrowing (Date.parse takes a string). It also
  // produces a known EQUIVALENT mutant in Stryker (`=== undefined` → `false`), since
  // Date.parse(undefined) is NaN and still yields false — unkillable, hence expected.
  if (member.communicationDisabledUntil === undefined) return false;
  const until = Date.parse(member.communicationDisabledUntil);
  return !Number.isNaN(until) && until > now.getTime();
}

/** Derive `effective` from `raw` per spec §3 (EP-EXEMPT → EP-DENY-VIEW → EP-TIMEOUT → EP-DENY-SEND). */
function deriveEffective(
  raw: PermissionSet,
  channelType: ChannelType,
  exempt: boolean,
  timedOut: boolean,
): PermissionSet {
  if (exempt) return raw; // EP-EXEMPT: owner/admin keep everything
  if (!has(raw, ViewChannel)) return NONE; // EP-DENY-VIEW: can't see the channel → nothing

  let effective = raw;
  if (timedOut) effective = intersect(effective, TIMEOUT_ALLOWED); // EP-TIMEOUT

  // EP-DENY-SEND (+ EP-THREAD-SEND): the send-governing bit is SEND_MESSAGES_IN_THREADS
  // in a thread, SEND_MESSAGES otherwise. When it is absent the member cannot send, so
  // drop the send-dependent perms — and in a thread also drop SEND_MESSAGES itself, which
  // does not govern thread sending (observed: a SMIT-denied thread cannot be posted to).
  const inThread = channelType === 'thread';
  const sendBit = inThread ? SendMessagesInThreads : SendMessages;
  if (!has(raw, sendBit)) {
    effective = subtract(effective, SEND_DEPENDENTS);
    if (inThread) effective = subtract(effective, SendMessages);
  }

  // EP-DENY-CONNECT: denying CONNECT in a voice/stage channel bars participation
  // (observed: cannot join → cannot speak/stream/...). Drop the connect-dependent perms.
  if ((channelType === 'voice' || channelType === 'stage') && !has(raw, Connect)) {
    effective = subtract(effective, VOICE_CONNECT_DEPENDENT);
  }
  return effective;
}

/**
 * Compute what `memberId` can actually do in `channelId`, as a `{ raw, effective }`
 * pair. Pure: no I/O, no `discord.js` runtime. `now` is injectable for deterministic
 * timeout evaluation.
 */
export function computeChannelPermissions(
  guild: Guild,
  memberId: Snowflake,
  channelId: Snowflake,
  now: Date = new Date(),
): ChannelPermissions {
  const member = requireMember(guild, memberId);
  const channel = requireChannel(guild, channelId);
  const source = overwriteSource(guild, channel);

  const base = basePermissions(guild, member);
  const exempt = member.userId === guild.ownerId || has(base, Administrator);
  const raw = exempt ? ALL : applyOverwrites(base, guild, member, source);

  const effective = deriveEffective(raw, channel.type, exempt, isTimedOut(member, now));
  return { raw, effective };
}

/**
 * Guild-level permissions (NO channel overwrites applied): `@everyone` base OR every held
 * role, with owner/Administrator short-circuiting to ALL. Use this for guild-scoped
 * capabilities a channel overwrite cannot revoke — e.g. role assignment (`ManageRoles`).
 * A per-channel deny of "Manage Permissions" does NOT remove the guild assign ability.
 */
export function computeGuildPermissions(guild: Guild, memberId: Snowflake): PermissionSet {
  const member = requireMember(guild, memberId);
  const base = basePermissions(guild, member);
  return member.userId === guild.ownerId || has(base, Administrator) ? ALL : base;
}
