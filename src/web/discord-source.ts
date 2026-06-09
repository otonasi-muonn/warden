import type { Client } from 'discord.js';
import type { GuildCommands } from '../domain/command.js';
import { commandsSnapshotToDomain } from '../fetch/command-snapshot.js';
import { fetchGuildCommands } from '../fetch/command-source.js';
import { fetchGuildSnapshot, MemberEnumerationError } from '../fetch/discord-source.js';
import { snapshotToGuild } from '../fetch/snapshot.js';
import type { GuildData, GuildDataSource, GuildRef } from './data-source.js';

/**
 * Live {@link GuildDataSource} over discord.js. The `Client` is injected (created and
 * logged-in by the entry point) so this module never owns the connection. IO →
 * coverage-excluded; validated by Gate B live smoke against the real test server.
 *
 * Degrade, don't crash: the overview needs the full member list (GUILD_MEMBERS
 * intent). When that fails, we DON'T 500 and DON'T show "0 members" — we fall back to
 * roles/channels only and flag `membersUnavailable`, so the page still surfaces
 * @everyone/role over-broad grants with an honest "members not fetched" banner.
 */
const INTENT_OFF_NOTE =
  'メンバーを取得できませんでした（GUILD_MEMBERS インテントが無効です）。ロール／@everyone のみ評価しています。';

/** Read application commands (+ permissions). Optional — a read failure must not break the page. */
async function readCommands(client: Client, guildId: string): Promise<GuildCommands | undefined> {
  try {
    return commandsSnapshotToDomain(await fetchGuildCommands(client, guildId));
  } catch {
    return undefined;
  }
}

export function discordDataSource(client: Client): GuildDataSource {
  return {
    async listGuilds(): Promise<readonly GuildRef[]> {
      const guilds = await client.guilds.fetch();
      return [...guilds.values()].map((g) => ({ id: g.id, name: g.name }));
    },

    async fetchGuild(guildId: string): Promise<GuildData> {
      const commands = await readCommands(client, guildId);
      const withCommands = commands !== undefined ? { commands } : {};
      try {
        const guild = snapshotToGuild(await fetchGuildSnapshot(client, guildId));
        return { guild, complete: true, membersUnavailable: false, notes: [], ...withCommands };
      } catch (cause) {
        if (cause instanceof MemberEnumerationError) {
          // Degrade: roles/channels only (no privileged intent needed for an empty memberIds list).
          const guild = snapshotToGuild(
            await fetchGuildSnapshot(client, guildId, { memberIds: [] }),
          );
          return {
            guild,
            complete: false,
            membersUnavailable: true,
            notes: [INTENT_OFF_NOTE],
            ...withCommands,
          };
        }
        throw cause;
      }
    },

    async fetchGuildForMember(guildId: string, memberId: string): Promise<GuildData> {
      // A single-member REST fetch — no privileged intent required.
      const guild = snapshotToGuild(
        await fetchGuildSnapshot(client, guildId, { memberIds: [memberId] }),
      );
      const commands = await readCommands(client, guildId);
      return {
        guild,
        complete: false,
        membersUnavailable: false,
        notes: [],
        ...(commands !== undefined ? { commands } : {}),
      };
    },
  };
}
