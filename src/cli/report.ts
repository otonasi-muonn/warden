import { Client, Events, GatewayIntentBits } from 'discord.js';
import { toFlagNames, type PermissionSet } from '../domain/permissions.js';
import type { Channel } from '../domain/types.js';
import { computeChannelPermissions } from '../engine/effective-permissions.js';
import { fetchGuildSnapshot } from '../fetch/discord-source.js';
import { snapshotToGuild } from '../fetch/snapshot.js';

/**
 * Read-only CLI: reads a live guild via the fetch layer and prints what a member
 * can actually do, computed by the engine. Demonstration entry point for M2 —
 * verified by live smoke (Gate C), not unit tests.
 *
 *   npm run report -- <guildId> <memberId> [channelId]
 */

const fmt = (set: PermissionSet): string => {
  const names = toFlagNames(set);
  return names.length === 0 ? '(none)' : names.sort().join(', ');
};

/** discord.js raises code 10007 (Unknown Member) / 10013 (Unknown User) for a departed member. */
const isUnknownMember = (e: unknown): boolean =>
  e instanceof Error && 'code' in e && (e.code === 10007 || e.code === 10013);

function printReport(
  guild: ReturnType<typeof snapshotToGuild>,
  memberId: string,
  channels: readonly Channel[],
  now: Date,
): void {
  for (const channel of channels) {
    const { raw, effective } = computeChannelPermissions(guild, memberId, channel.id, now);
    console.log(`# ${channel.id} (${channel.type})`);
    console.log(`  raw:       ${fmt(raw)}`);
    console.log(`  effective: ${fmt(effective)}`);
  }
}

async function run(
  client: Client,
  guildId: string,
  memberId: string,
  channelId?: string,
): Promise<number> {
  try {
    const guild = snapshotToGuild(
      await fetchGuildSnapshot(client, guildId, { memberIds: [memberId] }),
    );
    const channels =
      channelId === undefined ? guild.channels : guild.channels.filter((c) => c.id === channelId);
    if (channels.length === 0) {
      console.error(`チャンネルが見つかりません: ${channelId ?? '(none)'}`);
      return 1;
    }
    printReport(guild, memberId, channels, new Date());
    return 0;
  } catch (e) {
    if (isUnknownMember(e)) {
      console.error(`そのメンバーはサーバーにいません: ${memberId}`);
      return 1;
    }
    throw e;
  }
}

async function main(): Promise<number> {
  process.loadEnvFile();
  const token = process.env['DISCORD_TOKEN'];
  if (token === undefined || token === '') {
    console.error('DISCORD_TOKEN missing in .env');
    return 1;
  }
  const [guildId, memberId, channelId] = process.argv.slice(2);
  if (guildId === undefined || memberId === undefined) {
    console.log('usage: npm run report -- <guildId> <memberId> [channelId]');
    return 1;
  }

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  await client.login(token);
  await new Promise<void>((resolve) => {
    client.once(Events.ClientReady, () => {
      resolve();
    });
  });
  try {
    return await run(client, guildId, memberId, channelId);
  } finally {
    await client.destroy();
  }
}

main()
  .then((code) => {
    process.exit(code);
  })
  .catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
