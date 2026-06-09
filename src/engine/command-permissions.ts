import { has, PermissionFlagsBits, type PermissionSet } from '../domain/permissions.js';
import type {
  ApplicationCommand,
  CommandPermission,
  CommandPermissionType,
  GuildCommands,
} from '../domain/command.js';
import type { Channel, Guild, Member, Snowflake } from '../domain/types.js';
import { computeGuildPermissions } from './effective-permissions.js';

/**
 * Resolve whether a member can use an application command in a channel, per the
 * observed precedence in `docs/spec/command-permissions.md` §3 (grounded O1–O8).
 * Pure: no I/O, no discord.js. Reuses `computeGuildPermissions` for the owner/admin
 * bypass and the `default_member_permissions` gate.
 *
 *   usable = owner/admin ? true : memberAxis(member) AND channelAxis(channel)
 */
export interface CommandUsability {
  /** Final result: can the member invoke the command in the channel (overwrites applied). */
  readonly usable: boolean;
  /**
   * Usable by `default_member_permissions` ALONE (overwrites ignored). A separate lens
   * from {@link usable}: an allow overwrite can grant beyond the default (O5), so this is
   * NOT a subset relation — both are reported (cf. the engine's raw/effective split).
   */
  readonly byDefault: boolean;
  /** Member-axis gate result (USER/ROLE overwrites + default gate) — surfaces WHICH gate blocked. */
  readonly memberAllows: boolean;
  /** Channel-axis gate result (channel overwrites; threads use the parent). */
  readonly channelAllows: boolean;
}

const { Administrator } = PermissionFlagsBits;
const NONE: PermissionSet = 0n;

function requireCommand(commands: GuildCommands, commandId: Snowflake): ApplicationCommand {
  const command = commands.commands.find((c) => c.id === commandId);
  if (!command) throw new Error(`warden: command not found: ${commandId}`);
  return command;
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

const lookup = (
  ows: readonly CommandPermission[],
  type: CommandPermissionType,
  id: Snowflake,
): CommandPermission | undefined => ows.find((o) => o.type === type && o.id === id);

/**
 * Per-target resolution (P — observed O2.5, 2026-06-05): a command's OWN overwrite wins for its
 * target, and the app-default (`id === applicationId`) fills in targets the command does NOT
 * specify. NOT wholesale: a command's own channel overwrite does NOT shield the member axis from
 * an app-default `@everyone` (that case came back blocked on the live server).
 */
const resolve = (
  own: readonly CommandPermission[],
  app: readonly CommandPermission[],
  type: CommandPermissionType,
  id: Snowflake,
): CommandPermission | undefined => lookup(own, type, id) ?? lookup(app, type, id);

/** The "All Channels" sentinel (`guild_id − 1`). Defined only for numeric snowflakes; `null` otherwise. */
function allChannelsSentinel(guildId: Snowflake): string | null {
  try {
    return String(BigInt(guildId) - 1n);
  } catch {
    return null; // non-numeric id (e.g. a test fixture) ⇒ no All-Channels sentinel can exist
  }
}

/** The `default_member_permissions` gate for a NON-exempt member (`0n` = "0" sentinel = deny). */
function passesDefault(dmp: PermissionSet | null, guildPerms: PermissionSet): boolean {
  if (dmp === null) return true; // everyone
  if (dmp === NONE) return false; // "0" sentinel — admins only (member is non-admin here)
  return has(guildPerms, dmp); // member must hold the required guild permissions
}

/** Member axis: USER overwrite > ROLE overwrites (allow-wins) > default gate (O1 / O1.5 / O5). */
function memberAxis(
  own: readonly CommandPermission[],
  app: readonly CommandPermission[],
  member: Member,
  guild: Guild,
  command: ApplicationCommand,
  guildPerms: PermissionSet,
): boolean {
  const userOw = resolve(own, app, 'user', member.userId);
  if (userOw) return userOw.allow; // O1: USER overwrite wins over any role
  // `@everyone` (guild id) is an implicit ROLE everyone holds.
  const roleIds: readonly Snowflake[] = [guild.id, ...member.roleIds];
  const roleOws = roleIds
    .map((id) => resolve(own, app, 'role', id))
    .filter((o): o is CommandPermission => o !== undefined);
  if (roleOws.length > 0) return roleOws.some((o) => o.allow); // O1.5: allow-wins among roles
  return passesDefault(command.defaultMemberPermissions, guildPerms); // default gate (O5)
}

/** Channel axis: specific channel > All Channels > unrestricted; threads use the parent (O4 / O7). */
function channelAxis(
  own: readonly CommandPermission[],
  app: readonly CommandPermission[],
  guild: Guild,
  channelId: Snowflake,
): boolean {
  const channel = requireChannel(guild, channelId);
  let targetId = channel.id;
  if (channel.type === 'thread') {
    if (channel.parentId === undefined) {
      throw new Error(`warden: thread without parent: ${channel.id}`);
    }
    targetId = channel.parentId; // O7: a thread inherits its parent channel's command permission
  }
  const specific = resolve(own, app, 'channel', targetId);
  if (specific) return specific.allow; // O4: specific channel wins over All Channels
  const sentinel = allChannelsSentinel(guild.id);
  const all = sentinel !== null ? resolve(own, app, 'channel', sentinel) : undefined;
  if (all) return all.allow;
  return true; // no channel restriction
}

export function computeCommandUsable(
  guild: Guild,
  commands: GuildCommands,
  commandId: Snowflake,
  memberId: Snowflake,
  channelId: Snowflake,
): CommandUsability {
  const command = requireCommand(commands, commandId);
  // `requireMember` yields the member object (for roleIds); `computeGuildPermissions` independently
  // re-validates membership. The two missing-member guards are intentionally redundant — removing
  // requireMember's throw is an EQUIVALENT mutant (computeGuildPermissions throws the same error).
  const member = requireMember(guild, memberId);
  const guildPerms = computeGuildPermissions(guild, memberId); // owner/admin → ALL

  // O6: owner / Administrator bypass everything.
  if (has(guildPerms, Administrator)) {
    return { usable: true, byDefault: true, memberAllows: true, channelAllows: true };
  }

  const byDefault = passesDefault(command.defaultMemberPermissions, guildPerms);

  // (P) per-target: the command's own overwrites win per target; the app-default (id ===
  // applicationId) fills the rest — see `resolve`. (`?? []` empties: a Stryker mutant replacing
  // `[]` with a garbage array is EQUIVALENT — a non-overwrite element never matches a lookup.)
  const ownOws = commands.permissions.get(commandId) ?? [];
  const appOws = commands.permissions.get(commands.applicationId) ?? [];

  const memberAllows = memberAxis(ownOws, appOws, member, guild, command, guildPerms);
  const channelAllows = channelAxis(ownOws, appOws, guild, channelId);
  return { usable: memberAllows && channelAllows, byDefault, memberAllows, channelAllows };
}
