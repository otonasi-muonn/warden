import { Client, Events, GatewayIntentBits } from 'discord.js';
import { computeCommandUsable } from '../engine/command-permissions.js';
import { commandsSnapshotToDomain } from '../fetch/command-snapshot.js';
import { fetchGuildCommands } from '../fetch/command-source.js';
import { fetchGuildSnapshot } from '../fetch/discord-source.js';
import { snapshotToGuild } from '../fetch/snapshot.js';

/**
 * Read-only CLI: reads a live guild's application commands + permissions (bot token) and
 * prints, for a member, which commands the engine says are usable in a channel (and an
 * optional thread). Gate 3 live smoke — compare against what the member actually sees in
 * the picker. Verified by smoke, not unit tests.
 *
 *   npm run report-commands -- <guildId> <memberId> <channelId> [threadId]
 */

function printReport(
  guild: ReturnType<typeof snapshotToGuild>,
  commands: ReturnType<typeof commandsSnapshotToDomain>,
  memberId: string,
  channelIds: readonly string[],
): void {
  for (const command of commands.commands) {
    const cells = channelIds.map((channelId) => {
      const r = computeCommandUsable(guild, commands, command.id, memberId, channelId);
      return `${channelId}=${r.usable ? 'USABLE' : 'blocked'}(default:${r.byDefault ? 'Y' : 'N'})`;
    });
    console.log(`/${command.name}\t${cells.join('  ')}`);
  }
}

async function run(
  client: Client,
  guildId: string,
  memberId: string,
  channelId: string,
  threadId: string | undefined,
): Promise<number> {
  const guild = snapshotToGuild(
    await fetchGuildSnapshot(client, guildId, { memberIds: [memberId] }),
  );
  const commands = commandsSnapshotToDomain(await fetchGuildCommands(client, guildId));
  const channelIds = threadId === undefined ? [channelId] : [channelId, threadId];
  console.log(`member ${memberId} — usability by command (channel=result):`);
  printReport(guild, commands, memberId, channelIds);
  return 0;
}

async function main(): Promise<number> {
  process.loadEnvFile();
  const token = process.env['DISCORD_TOKEN'];
  if (token === undefined || token === '') {
    console.error('DISCORD_TOKEN missing in .env');
    return 1;
  }
  const [guildId, memberId, channelId, threadId] = process.argv.slice(2);
  if (guildId === undefined || memberId === undefined || channelId === undefined) {
    console.log('usage: npm run report-commands -- <guildId> <memberId> <channelId> [threadId]');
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
    return await run(client, guildId, memberId, channelId, threadId);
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
