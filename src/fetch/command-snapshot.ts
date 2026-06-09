import type { CommandPermissionType, GuildCommands } from '../domain/command.js';
import type { Snowflake } from '../domain/types.js';

/**
 * Serializable, Discord-API-shaped snapshot of a guild's application commands + their
 * v2 permission overwrites. `defaultMemberPermissions` is a decimal string (or `null`
 * for "everyone"); `"0"` is the admins-only sentinel. {@link commandsSnapshotToDomain}
 * parses it to the domain's `bigint | null`.
 */
export interface CommandSnapshot {
  readonly id: Snowflake;
  readonly name: string;
  readonly defaultMemberPermissions: string | null;
}

export interface CommandPermissionSnapshot {
  readonly id: Snowflake;
  readonly type: CommandPermissionType;
  readonly allow: boolean;
}

export interface CommandPermissionsEntry {
  readonly commandId: Snowflake;
  readonly overwrites: readonly CommandPermissionSnapshot[];
}

export interface CommandsSnapshot {
  readonly applicationId: Snowflake;
  readonly commands: readonly CommandSnapshot[];
  /** Per-command overwrites; the entry whose `commandId === applicationId` is the app-default. */
  readonly permissions: readonly CommandPermissionsEntry[];
  /** When this was read (ISO-8601). Informational — not persisted. */
  readonly fetchedAt: string;
}

/** Parse a {@link CommandsSnapshot} into the domain {@link GuildCommands} (perms → `bigint | null`). */
export const commandsSnapshotToDomain = (snapshot: CommandsSnapshot): GuildCommands => ({
  applicationId: snapshot.applicationId,
  commands: snapshot.commands.map((c) => ({
    id: c.id,
    name: c.name,
    defaultMemberPermissions:
      c.defaultMemberPermissions === null ? null : BigInt(c.defaultMemberPermissions),
  })),
  permissions: new Map(
    snapshot.permissions.map((p) => [
      p.commandId,
      p.overwrites.map((o) => ({ id: o.id, type: o.type, allow: o.allow })),
    ]),
  ),
});
