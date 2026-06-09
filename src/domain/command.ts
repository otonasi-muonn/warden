import type { PermissionSet } from './permissions.js';
import type { Snowflake } from './types.js';

/**
 * Application command permissions v2 (docs/spec/command-permissions.md). Pure domain
 * shapes — no I/O, no discord.js. Permission constants come from `PermissionFlagsBits`.
 */

/** Overwrite target kind. Mirrors Discord's numeric types ROLE=1 / USER=2 / CHANNEL=3. */
export type CommandPermissionType = 'role' | 'user' | 'channel';

/**
 * One v2 permission overwrite: allow or deny a role, user, or channel for a command.
 * `id` is a role/user/channel id, or a sentinel: `@everyone` = guild id (ROLE),
 * `All Channels` = guild id − 1 (CHANNEL).
 */
export interface CommandPermission {
  readonly id: Snowflake;
  readonly type: CommandPermissionType;
  /** true = allow, false = deny. */
  readonly allow: boolean;
}

/** An application command, reduced to what governs usability. */
export interface ApplicationCommand {
  readonly id: Snowflake;
  readonly name: string;
  /**
   * `default_member_permissions`: `null` = everyone (no gate); `0n` = the "0" sentinel
   * (admins only); otherwise the guild permissions a member must hold by default.
   */
  readonly defaultMemberPermissions: PermissionSet | null;
}

/**
 * A guild's application commands plus their permission overwrites. `permissions` is keyed
 * by command id; the entry keyed by {@link applicationId} holds the app-default overwrites
 * (applied to commands with no own overwrites — see the (W) rule in the spec).
 */
export interface GuildCommands {
  readonly applicationId: Snowflake;
  readonly commands: readonly ApplicationCommand[];
  readonly permissions: ReadonlyMap<Snowflake, readonly CommandPermission[]>;
}
