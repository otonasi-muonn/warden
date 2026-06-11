import { readFileSync } from 'node:fs';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { applyChanges } from '../fetch/apply-source.js';
import { fetchGuildSnapshot } from '../fetch/discord-source.js';
import { snapshotToGuild } from '../fetch/snapshot.js';
import { applyDiff } from '../operate/apply-in-memory.js';
import { parseDesired } from '../operate/desired.js';
import { computeDiff } from '../operate/diff.js';
import { evaluateSafety } from '../operate/guard.js';
import { printPreview } from './preview.js';

/**
 * Structure-write CLI (M5 Slice B). DRY-RUN by default; writes only with `--confirm`.
 * Hard safety gate (ADR-001): refuses when guard reports `infeasible`; dangerous changes
 * (requiresTwoStepConfirm) additionally require `--confirm-dangerous`. On a write failure
 * it stops and reports — re-run `plan`/`apply` to see the remaining (idempotent) delta.
 *
 *   npm run apply -- <guildId> <desiredFile.json> [--confirm] [--confirm-dangerous]
 */

async function main(): Promise<number> {
  process.loadEnvFile();
  const token = process.env['DISCORD_TOKEN'];
  if (token === undefined || token === '') {
    console.error('DISCORD_TOKEN missing in .env');
    return 1;
  }

  const args = process.argv.slice(2);
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const positional = args.filter((a) => !a.startsWith('--'));
  const [guildId, desiredPath] = positional;
  if (guildId === undefined || desiredPath === undefined) {
    console.log(
      'usage: npm run apply -- <guildId> <desiredFile.json> [--confirm] [--confirm-dangerous]',
    );
    return 1;
  }
  const confirm = flags.has('--confirm');
  const confirmDangerous = flags.has('--confirm-dangerous');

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

    console.log('\n========== warden apply ==========');
    printPreview(diff, report);
    console.log(
      '\n※ 注意: guard の「異常なし」は既知ルールの範囲内（網羅保証ではない）。member.roles.add/remove・role 絶対値・overwrite null クリアは実観測で接地済みだが、@everyone への影響・部分失敗の中間状態は live smoke 未接地 — 本番ギルドで --confirm する前に使い捨てギルドで確認してください。',
    );

    // ── Hard gate (ADR-001) ──────────────────────────────────────────────────
    if (report.infeasible.length > 0) {
      console.error('\n実行不可な変更があるため中止しました（何も書き込んでいません）。');
      return 2;
    }
    const actionable = diff.changes.filter((c) => c.kind !== 'missing-target');
    if (actionable.length === 0) {
      console.log('\n変更はありません（desired と live が一致）。');
      return 0;
    }
    if (!confirm) {
      console.log(
        '\nプレビューのみ（何も書き込んでいません）。書き込むには --confirm を付けて再実行してください。',
      );
      return 0;
    }
    if (report.requiresTwoStepConfirm && !confirmDangerous) {
      console.error(
        '\n強い権限の変更が含まれます。--confirm-dangerous も付けない限り書き込みません。',
      );
      return 3;
    }

    // ── Write ────────────────────────────────────────────────────────────────
    console.log('\n書き込みを実行します…');
    const result = await applyChanges(client, guildId, diff.changes, desired);
    console.log(`適用済み: ${String(result.applied.length)} 件`);
    if (result.stoppedAt !== undefined) {
      console.error(`\n失敗で停止: ${result.stoppedAt.message}`);
      console.error(
        '成功分は適用済みです。再度 plan/apply で残りの差分を確認してください（冪等）。',
      );
      return 4;
    }
    console.log('完了。');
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
