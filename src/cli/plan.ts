import { readFileSync } from 'node:fs';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { fetchGuildSnapshot } from '../fetch/discord-source.js';
import { snapshotToGuild } from '../fetch/snapshot.js';
import { parseDesired } from '../operate/desired.js';
import { computeDiff } from '../operate/diff.js';
import { applyDiff } from '../operate/apply-in-memory.js';
import { evaluateSafety } from '../operate/guard.js';
import { printPreview } from './preview.js';

/**
 * Read-only dry-run CLI: reads a live guild, computes a diff against a desired-state
 * file, evaluates safety, and prints a Japanese-labelled preview (§5.5 Slice A).
 * Nothing is written to Discord — this is preview-only. (Writing is `apply`, Slice B.)
 *
 *   npm run plan -- <guildId> <desiredFile.json>
 */

async function main(): Promise<number> {
  process.loadEnvFile();
  const token = process.env['DISCORD_TOKEN'];
  if (token === undefined || token === '') {
    console.error('DISCORD_TOKEN missing in .env');
    return 1;
  }

  const [guildId, desiredPath] = process.argv.slice(2);
  if (guildId === undefined || desiredPath === undefined) {
    console.log('usage: npm run plan -- <guildId> <desiredFile.json>');
    return 1;
  }

  let parsed: ReturnType<typeof parseDesired>;
  try {
    const raw: unknown = JSON.parse(readFileSync(desiredPath, 'utf8'));
    parsed = parseDesired(raw);
  } catch (e: unknown) {
    console.error(e instanceof Error ? e.message : String(e));
    return 1;
  }

  if (parsed.guildId !== guildId) {
    console.error(`warden: desired guildId mismatch (file="${parsed.guildId}", argv="${guildId}")`);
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
    const botUserId = client.user?.id;
    if (botUserId === undefined) {
      throw new Error('warden: bot user id unavailable');
    }

    const live = snapshotToGuild(await fetchGuildSnapshot(client, guildId));
    const diff = computeDiff(live, parsed);
    const desired = applyDiff(live, diff);
    const report = evaluateSafety(live, desired, diff, { botUserId });

    console.log('\n========== warden plan プレビュー（ドライラン） ==========');
    console.log('※ この出力は確認専用です。Discord には何も書き込まれていません。\n');
    printPreview(diff, report);

    if (report.requiresTwoStepConfirm) {
      console.log(
        '\n⚠ 強い権限の変更が含まれています。apply 時は二段階確認（--confirm-dangerous）が必要です。',
      );
    }

    console.log('\n========================================================\n');

    return report.infeasible.length > 0 ? 2 : 0;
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
