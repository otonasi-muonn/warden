import { readFileSync } from 'node:fs';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { toFlagNames } from '../domain/permissions.js';
import type { PermissionName } from '../domain/permissions.js';
import { fetchGuildSnapshot } from '../fetch/discord-source.js';
import { snapshotToGuild } from '../fetch/snapshot.js';
import { parseDesired } from '../operate/desired.js';
import { computeDiff } from '../operate/diff.js';
import { applyDiff } from '../operate/apply-in-memory.js';
import { evaluateSafety } from '../operate/guard.js';
import type { Finding } from '../analysis/findings.js';

/**
 * Read-only dry-run CLI: reads a live guild, computes a diff against a desired-state
 * file, evaluates safety, and prints a Japanese-labelled preview (§5.5 Slice A).
 * Nothing is written to Discord — this is preview-only.
 *
 *   npm run plan -- <guildId> <desiredFile.json>
 */

function printFinding(f: Finding): void {
  const perms = f.permissions.length > 0 ? ` [${f.permissions.join(', ')}]` : '';
  console.log(`    [${f.severity.toUpperCase()}] ${f.ruleId}  ${f.targetIds.join(' / ')}${perms}`);
  console.log(`          ${f.message}`);
}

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

    // ── 変更一覧 ──────────────────────────────────────────────────────────────
    console.log('\n========== warden plan プレビュー（ドライラン） ==========');
    console.log('※ この出力は確認専用です。Discord には何も書き込まれていません。\n');

    const actionableChanges = diff.changes.filter((c) => c.kind !== 'missing-target');
    if (actionableChanges.length === 0) {
      console.log('変更なし（desired と live が一致しています）');
    } else {
      console.log(`── 変更一覧 (${String(actionableChanges.length)} 件) ──`);
      for (const change of diff.changes) {
        if (change.kind === 'role-permissions') {
          const added: readonly PermissionName[] =
            change.added !== 0n ? toFlagNames(change.added) : [];
          const removed: readonly PermissionName[] =
            change.removed !== 0n ? toFlagNames(change.removed) : [];
          console.log(`  [ロール権限] id=${change.roleId}`);
          if (added.length > 0) console.log(`    + 追加: ${added.join(', ')}`);
          if (removed.length > 0) console.log(`    - 削除: ${removed.join(', ')}`);
        } else if (change.kind === 'channel-overwrite') {
          const allowAdded: readonly PermissionName[] =
            change.allowAdded !== 0n ? toFlagNames(change.allowAdded) : [];
          const allowRemoved: readonly PermissionName[] =
            change.allowRemoved !== 0n ? toFlagNames(change.allowRemoved) : [];
          const denyAdded: readonly PermissionName[] =
            change.denyAdded !== 0n ? toFlagNames(change.denyAdded) : [];
          const denyRemoved: readonly PermissionName[] =
            change.denyRemoved !== 0n ? toFlagNames(change.denyRemoved) : [];
          console.log(
            `  [上書き ${change.op}] チャンネル=${change.channelId} 対象=${change.targetId}(${change.targetType})`,
          );
          if (allowAdded.length > 0) console.log(`    + allow 追加: ${allowAdded.join(', ')}`);
          if (allowRemoved.length > 0) console.log(`    - allow 削除: ${allowRemoved.join(', ')}`);
          if (denyAdded.length > 0) console.log(`    + deny 追加: ${denyAdded.join(', ')}`);
          if (denyRemoved.length > 0) console.log(`    - deny 削除: ${denyRemoved.join(', ')}`);
        }
        // missing-target は下の実行不可セクションで表示するためここではスキップ
      }
    }

    // ── 強い権限の警告 ────────────────────────────────────────────────────────
    if (report.dangerWarnings.length > 0) {
      console.log(`\n── ⚠ 強い権限の警告 (${String(report.dangerWarnings.length)} 件) ──`);
      for (const w of report.dangerWarnings) {
        const loc =
          w.channelId !== undefined
            ? `チャンネル ${w.channelId} / 対象 ${w.targetId}`
            : `ロール ${w.targetId}`;
        console.log(`  ⚠ ${loc}: ${w.permissions.join(', ')}`);
      }
    }

    // ── 新規異常 ─────────────────────────────────────────────────────────────
    if (report.newAnomalies.length > 0) {
      console.log(`\n── 新規検出される異常 (${String(report.newAnomalies.length)} 件) ──`);
      for (const f of report.newAnomalies) {
        printFinding(f);
      }
    }

    // ── 実行不可 ──────────────────────────────────────────────────────────────
    if (report.infeasible.length > 0) {
      console.log(`\n── 実行不可 (${String(report.infeasible.length)} 件) ──`);
      for (const inf of report.infeasible) {
        console.log(`  [${inf.reason}] 対象=${inf.targetId}`);
        console.log(`    ${inf.detail}`);
      }
    }

    // ── 二段階確認 ────────────────────────────────────────────────────────────
    if (report.requiresTwoStepConfirm) {
      console.log(
        '\n⚠ 強い権限の変更が含まれています。apply 時は二段階確認（two-step confirmation）が必要です（Slice B）。',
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
