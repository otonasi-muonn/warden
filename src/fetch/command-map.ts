import { ApplicationCommandPermissionType } from 'discord-api-types/v10';
import type { CommandPermissionType } from '../domain/command.js';
import type { Snowflake } from '../domain/types.js';
import type { CommandPermissionSnapshot, CommandSnapshot } from './command-snapshot.js';

/**
 * Pure discord.js-shape → snapshot mappers for application commands. Import only
 * `discord-api-types` (pure enums), so they are unit-testable with plain stubs — this
 * mapping layer is where translation bugs hide, so it is CI-asserted (exhaustively over
 * the permission-type enum), not left to smoke. Orchestration lives in `command-source.ts`.
 */
interface DjsBitField {
  readonly bitfield: bigint;
}

export interface DjsApplicationCommand {
  readonly id: Snowflake;
  readonly name: string;
  /** `null` = everyone; a 0n bitfield serialises to "0" (admins only); else required perms. */
  readonly defaultMemberPermissions: DjsBitField | null;
}

export interface DjsCommandPermission {
  readonly id: Snowflake;
  readonly type: ApplicationCommandPermissionType;
  readonly permission: boolean;
}

/** Map the numeric overwrite type (Role=1 / User=2 / Channel=3) to a domain bucket. */
export const mapCommandPermissionType = (
  type: ApplicationCommandPermissionType,
): CommandPermissionType => {
  switch (type) {
    case ApplicationCommandPermissionType.Role:
      return 'role';
    case ApplicationCommandPermissionType.User:
      return 'user';
    case ApplicationCommandPermissionType.Channel:
      return 'channel';
    default:
      throw new Error(`warden: unsupported command permission type: ${String(type)}`);
  }
};

export const mapCommand = (c: DjsApplicationCommand): CommandSnapshot => ({
  id: c.id,
  name: c.name,
  defaultMemberPermissions:
    c.defaultMemberPermissions === null ? null : String(c.defaultMemberPermissions.bitfield),
});

export const mapCommandPermission = (p: DjsCommandPermission): CommandPermissionSnapshot => ({
  id: p.id,
  type: mapCommandPermissionType(p.type),
  allow: p.permission,
});
