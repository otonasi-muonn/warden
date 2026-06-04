import { Client, Events, GatewayIntentBits } from 'discord.js';
import { analyzeGuild } from '../analysis/analyze.js';
import type { Finding, Severity } from '../analysis/findings.js';
import { fetchGuildSnapshot } from '../fetch/discord-source.js';
import { snapshotToGuild } from '../fetch/snapshot.js';

/**
 * Read-only CLI: reads a live guild and reports permission anomalies (§5.4).
 * Needs the GUILD_MEMBERS privileged intent (full member list) for the
 * member-dependent detectors. Smoke-only — not unit tested.
 *
 *   npm run audit -- <guildId>
 */

const SEVERITY_ORDER: readonly Severity[] = ['high', 'medium', 'low'];

function printReport(findings: readonly Finding[], skipped: readonly string[]): void {
  if (findings.length === 0) {
    console.log('異常は検出されませんでした。');
  }
  for (const severity of SEVERITY_ORDER) {
    for (const f of findings.filter((x) => x.severity === severity)) {
      const perms = f.permissions.length > 0 ? ` [${f.permissions.join(', ')}]` : '';
      console.log(`[${severity.toUpperCase()}] ${f.ruleId}  ${f.targetIds.join(' / ')}${perms}`);
      console.log(`        ${f.message}`);
    }
  }
  if (skipped.length > 0) {
    console.log(`\n(未評価: ${skipped.join(' / ')} — 完全なメンバー一覧が必要)`);
  }
}

async function main(): Promise<number> {
  process.loadEnvFile();
  const token = process.env['DISCORD_TOKEN'];
  if (token === undefined || token === '') {
    console.error('DISCORD_TOKEN missing in .env');
    return 1;
  }
  const [guildId] = process.argv.slice(2);
  if (guildId === undefined) {
    console.log('usage: npm run audit -- <guildId>');
    return 1;
  }

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
  });
  await client.login(token);
  await new Promise<void>((resolve) => {
    client.once(Events.ClientReady, () => {
      resolve();
    });
  });
  try {
    const guild = snapshotToGuild(await fetchGuildSnapshot(client, guildId));
    const { findings, skipped } = analyzeGuild(guild, { complete: true });
    printReport(findings, skipped);
    return 0;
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
