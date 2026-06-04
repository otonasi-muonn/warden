import {
  ALL,
  NONE,
  PermissionFlagsBits,
  type PermissionSet,
} from '../../src/domain/permissions.js';
import type { Channel, Guild, Member, Snowflake } from '../../src/domain/types.js';

/**
 * Independent reference implementation of the `raw` calculation, transcribed
 * line-by-line from the official Python pseudocode quoted in
 * `docs/spec/effective-permissions.md` §2.
 *
 * This is the DIFFERENTIAL-TEST ORACLE. It is intentionally written in a
 * different shape than the production engine (mirrors the pseudocode directly,
 * raw-only, no domain helpers) so that an *implementation* slip in one is
 * unlikely to be mirrored in the other. NOTE: a shared *spec misreading* is NOT
 * caught here — that is the job of the observed-behavior goldens.
 */

const ADMINISTRATOR = PermissionFlagsBits.Administrator;

function rolePermissions(guild: Guild, roleId: Snowflake): PermissionSet {
  const role = guild.roles.find((r) => r.id === roleId);
  if (!role) throw new Error(`reference: role not found: ${roleId}`);
  return role.permissions;
}

function computeBasePermissions(guild: Guild, member: Member): PermissionSet {
  if (member.userId === guild.ownerId) return ALL;

  let permissions = rolePermissions(guild, guild.id); // @everyone role
  for (const roleId of member.roleIds) {
    permissions |= rolePermissions(guild, roleId);
  }

  if ((permissions & ADMINISTRATOR) === ADMINISTRATOR) return ALL;
  return permissions;
}

function computeOverwrites(
  basePermissions: PermissionSet,
  guild: Guild,
  member: Member,
  channel: Channel,
): PermissionSet {
  if ((basePermissions & ADMINISTRATOR) === ADMINISTRATOR) return ALL;

  let permissions = basePermissions;
  const byId = new Map(channel.overwrites.map((o) => [o.id, o]));

  const everyone = byId.get(guild.id); // @everyone overwrite is keyed by guild id
  if (everyone) {
    permissions &= ~everyone.deny;
    permissions |= everyone.allow;
  }

  let allow = NONE;
  let deny = NONE;
  for (const roleId of member.roleIds) {
    const ow = byId.get(roleId);
    if (ow) {
      allow |= ow.allow;
      deny |= ow.deny;
    }
  }
  permissions &= ~deny;
  permissions |= allow;

  const memberOw = byId.get(member.userId);
  if (memberOw) {
    permissions &= ~memberOw.deny;
    permissions |= memberOw.allow;
  }

  return permissions;
}

/** The overwrite source for a channel: a thread inherits its parent's overwrites (EP-THREAD-INHERIT). */
function overwriteSource(guild: Guild, channel: Channel): Channel {
  if (channel.type !== 'thread') return channel;
  if (channel.parentId === undefined)
    throw new Error(`reference: thread without parent: ${channel.id}`);
  const parent = guild.channels.find((c) => c.id === channel.parentId);
  if (!parent) throw new Error(`reference: thread parent not found: ${channel.parentId}`);
  return parent;
}

/** Reference `raw` permissions for `memberId` in `channelId`. */
export function computeRawReference(
  guild: Guild,
  memberId: Snowflake,
  channelId: Snowflake,
): PermissionSet {
  const member = guild.members.find((m) => m.userId === memberId);
  if (!member) throw new Error(`reference: member not found: ${memberId}`);
  const channel = guild.channels.find((c) => c.id === channelId);
  if (!channel) throw new Error(`reference: channel not found: ${channelId}`);

  const base = computeBasePermissions(guild, member);
  return computeOverwrites(base, guild, member, overwriteSource(guild, channel));
}
