import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { CommandPermission, GuildCommands } from '../domain/command.js';
import { fromFlagNames, type PermissionName } from '../domain/permissions.js';
import type {
  Channel,
  ChannelOverwrite,
  ChannelType,
  Guild,
  Member,
  Role,
} from '../domain/types.js';
import type { GuildData, GuildDataSource, GuildRef } from './data-source.js';

/**
 * A deterministic {@link GuildDataSource} backed by flag-name JSON fixtures on disk
 * (NO token, NO network) — used by the Playwright E2E so real pages are exercised
 * reproducibly. Permissions are stored as flag NAMES (readable, reviewable, free of
 * numeric transcription error); ids are pseudonymous so fixtures are safe to commit.
 * IO → coverage-excluded; validated by the E2E that renders these fixtures.
 *
 * A fixture may set `"degraded": "members-unavailable"` to simulate the GUILD_MEMBERS
 * intent being off, so the degrade banner can be E2E-verified without a live server.
 */
interface FixtureOverwrite {
  readonly id: string;
  readonly type: 'role' | 'member';
  readonly allow: readonly string[];
  readonly deny: readonly string[];
}
interface FixtureChannel {
  readonly id: string;
  readonly type: ChannelType;
  readonly overwrites: readonly FixtureOverwrite[];
  readonly parentId?: string;
  readonly name?: string;
}
interface FixtureRole {
  readonly id: string;
  readonly permissions: readonly string[];
  readonly position: number;
  /** Defaults to false when absent from the JSON fixture. */
  readonly managed?: boolean;
  readonly name?: string;
}
interface FixtureMember {
  readonly userId: string;
  readonly roleIds: readonly string[];
  readonly communicationDisabledUntil?: string;
  readonly displayName?: string;
}
interface FixtureCommandPermission {
  readonly id: string;
  readonly type: 'role' | 'user' | 'channel';
  readonly allow: boolean;
}
interface FixtureCommand {
  readonly id: string;
  readonly name: string;
  /** Flag names = required perms; `[]` = "0" (admins only); `null` = everyone. */
  readonly defaultMemberPermissions: readonly string[] | null;
}
interface FixtureCommands {
  readonly applicationId: string;
  readonly commands: readonly FixtureCommand[];
  readonly permissions: readonly {
    readonly commandId: string;
    readonly overwrites: readonly FixtureCommandPermission[];
  }[];
}
interface FixtureGuild {
  readonly id: string;
  readonly ownerId: string;
  readonly roles: readonly FixtureRole[];
  readonly members: readonly FixtureMember[];
  readonly channels: readonly FixtureChannel[];
  readonly degraded?: 'members-unavailable';
  readonly commands?: FixtureCommands;
}

const names = (flags: readonly string[]): bigint =>
  fromFlagNames(flags as readonly PermissionName[]);

const toOverwrite = (o: FixtureOverwrite): ChannelOverwrite => ({
  id: o.id,
  type: o.type,
  allow: names(o.allow),
  deny: names(o.deny),
});

const toChannel = (c: FixtureChannel): Channel => ({
  id: c.id,
  type: c.type,
  overwrites: c.overwrites.map(toOverwrite),
  ...(c.parentId !== undefined ? { parentId: c.parentId } : {}),
  ...(c.name !== undefined ? { name: c.name } : {}),
});

const toRole = (r: FixtureRole): Role => ({
  id: r.id,
  permissions: names(r.permissions),
  position: r.position,
  managed: r.managed ?? false,
  ...(r.name !== undefined ? { name: r.name } : {}),
});

const toMember = (m: FixtureMember): Member => ({
  userId: m.userId,
  roleIds: [...m.roleIds],
  ...(m.communicationDisabledUntil !== undefined
    ? { communicationDisabledUntil: m.communicationDisabledUntil }
    : {}),
  ...(m.displayName !== undefined ? { displayName: m.displayName } : {}),
});

const toGuild = (f: FixtureGuild): Guild => ({
  id: f.id,
  ownerId: f.ownerId,
  roles: f.roles.map(toRole),
  members: f.members.map(toMember),
  channels: f.channels.map(toChannel),
});

const toCommands = (f: FixtureGuild): GuildCommands | undefined => {
  const c = f.commands;
  if (c === undefined) return undefined;
  return {
    applicationId: c.applicationId,
    commands: c.commands.map((cmd) => ({
      id: cmd.id,
      name: cmd.name,
      defaultMemberPermissions:
        cmd.defaultMemberPermissions === null ? null : names(cmd.defaultMemberPermissions),
    })),
    permissions: new Map(
      c.permissions.map((p) => [
        p.commandId,
        p.overwrites.map((o): CommandPermission => ({ id: o.id, type: o.type, allow: o.allow })),
      ]),
    ),
  };
};

export function fixtureDataSource(dir: string): GuildDataSource {
  const read = (guildId: string): FixtureGuild => {
    const parsed: unknown = JSON.parse(readFileSync(join(dir, `${guildId}.json`), 'utf8'));
    return parsed as FixtureGuild;
  };
  return {
    listGuilds(): Promise<readonly GuildRef[]> {
      const ids = readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => ({ id: f.replace(/\.json$/, '') }));
      return Promise.resolve(ids);
    },
    fetchGuild(guildId: string): Promise<GuildData> {
      const f = read(guildId);
      const commands = toCommands(f);
      const withCommands = commands !== undefined ? { commands } : {};
      if (f.degraded === 'members-unavailable') {
        return Promise.resolve({
          guild: { ...toGuild(f), members: [] },
          complete: false,
          membersUnavailable: true,
          notes: ['メンバーを取得できませんでした（GUILD_MEMBERS インテント無効・fixture）。'],
          ...withCommands,
        });
      }
      return Promise.resolve({
        guild: toGuild(f),
        complete: true,
        membersUnavailable: false,
        notes: [],
        ...withCommands,
      });
    },
    fetchGuildForMember(guildId: string): Promise<GuildData> {
      const f = read(guildId);
      const commands = toCommands(f);
      return Promise.resolve({
        guild: toGuild(f),
        complete: false,
        membersUnavailable: false,
        notes: [],
        ...(commands !== undefined ? { commands } : {}),
      });
    },
  };
}
