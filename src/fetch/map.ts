import { ChannelType as DiscordChannelType, OverwriteType } from 'discord-api-types/v10';
import type { ChannelType, Snowflake } from '../domain/types.js';
import type {
  ChannelSnapshot,
  MemberSnapshot,
  OverwriteSnapshot,
  RoleSnapshot,
} from './snapshot.js';

/**
 * Pure discord.js-shape → snapshot mappers. These import only `discord-api-types`
 * (pure enums) and read minimal structural shapes, so they are unit-testable with
 * plain stubs — this mapping layer is where translation bugs hide, so it is
 * CI-asserted (see `tests/fetch/map.test.ts`), not left to smoke. The discord.js
 * runtime orchestration lives in `discord-source.ts`.
 */

interface DjsBitField {
  readonly bitfield: bigint;
}
export interface DjsRole {
  readonly id: Snowflake;
  readonly permissions: DjsBitField;
  readonly position: number;
  /** discord.js `Role.managed` — true for integration/bot-owned and premium-subscriber roles. */
  readonly managed: boolean;
  /** discord.js `Role.name` — display-only; optional so test stubs need not supply it. */
  readonly name?: string;
}
export interface DjsOverwrite {
  readonly id: Snowflake;
  readonly type: OverwriteType;
  readonly allow: DjsBitField;
  readonly deny: DjsBitField;
}
export interface DjsChannel {
  readonly id: Snowflake;
  readonly type: DiscordChannelType;
  readonly parentId: Snowflake | null;
  /** Absent on threads (they inherit the parent's overwrites). */
  readonly permissionOverwrites?: { readonly cache: ReadonlyMap<Snowflake, DjsOverwrite> };
  /** discord.js channel `name` — display-only. */
  readonly name?: string;
}
export interface DjsMember {
  readonly id: Snowflake;
  readonly roles: { readonly cache: ReadonlyMap<Snowflake, unknown> };
  readonly communicationDisabledUntilTimestamp: number | null;
  /** discord.js `GuildMember.displayName` (nickname ?? global ?? username) — display-only. */
  readonly displayName?: string;
}

/** Map a discord.js channel type to a domain bucket, or `null` for kinds we exclude (categories). */
export const mapChannelType = (type: DiscordChannelType): ChannelType | null => {
  switch (type) {
    case DiscordChannelType.GuildText:
    case DiscordChannelType.GuildAnnouncement:
      return 'text';
    case DiscordChannelType.GuildVoice:
      return 'voice';
    case DiscordChannelType.GuildStageVoice:
      return 'stage';
    case DiscordChannelType.GuildForum:
    case DiscordChannelType.GuildMedia:
      return 'forum';
    case DiscordChannelType.PublicThread:
    case DiscordChannelType.PrivateThread:
    case DiscordChannelType.AnnouncementThread:
      return 'thread';
    case DiscordChannelType.GuildCategory:
      return null;
    default:
      throw new Error(`warden: unsupported channel type: ${String(type)}`);
  }
};

export const mapRole = (r: DjsRole): RoleSnapshot => ({
  id: r.id,
  permissions: String(r.permissions.bitfield),
  position: r.position,
  managed: r.managed,
  ...(r.name !== undefined ? { name: r.name } : {}),
});

export const mapOverwrite = (o: DjsOverwrite): OverwriteSnapshot => ({
  id: o.id,
  type: o.type === OverwriteType.Role ? 'role' : 'member',
  allow: String(o.allow.bitfield),
  deny: String(o.deny.bitfield),
});

/** Map a channel; returns `null` for excluded kinds (categories). Only threads carry `parentId`. */
export const mapChannel = (c: DjsChannel): ChannelSnapshot | null => {
  const type = mapChannelType(c.type);
  if (type === null) return null;
  const overwrites = c.permissionOverwrites
    ? [...c.permissionOverwrites.cache.values()].map(mapOverwrite)
    : [];
  return {
    id: c.id,
    type,
    overwrites,
    // A thread inherits its parent's overwrites; only then is parentId meaningful to the engine.
    ...(type === 'thread' && c.parentId !== null ? { parentId: c.parentId } : {}),
    ...(c.name !== undefined ? { name: c.name } : {}),
  };
};

/** Map a member; drops the implicit `@everyone` role and converts timeout to ISO. */
export const mapMember = (m: DjsMember, everyoneId: Snowflake): MemberSnapshot => {
  const roleIds = [...m.roles.cache.keys()].filter((id) => id !== everyoneId);
  const ts = m.communicationDisabledUntilTimestamp;
  return {
    userId: m.id,
    roleIds,
    ...(ts !== null ? { communicationDisabledUntil: new Date(ts).toISOString() } : {}),
    ...(m.displayName !== undefined ? { displayName: m.displayName } : {}),
  };
};
