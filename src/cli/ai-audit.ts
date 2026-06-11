import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { analyzeGuild } from '../analysis/analyze.js';
import { pseudonymize } from '../ai-audit/pseudonymize.js';
import { serializeAuditPayload, serializeMapping } from '../ai-audit/serialize.js';
import { fetchGuildSnapshot } from '../fetch/discord-source.js';
import { snapshotToGuild } from '../fetch/snapshot.js';

/**
 * 読み取り専用 CLI: ライブ guild を取得し、M4 異常検出 → 仮名化 → LLM 用ペイロードを stdout へ出力 (M6)。
 * プライバシー設計: 実 id・実名を含む対応表はローカルの `reports/ai-audit-mapping.json` へのみ書き、
 * stdout には仮名化済みペイロードだけを流す (LLM へ渡せる)。
 * 復号は `npm run ai-audit-restore` でローカルに行う。
 * Smoke-only — ユニットテスト対象外。
 *
 *   npm run ai-audit -- <guildId>
 */

// cwd-based (npm run sets cwd to the repo root), matching ai-audit-restore.ts and the other CLIs.
const MAPPING_PATH = resolve('reports/ai-audit-mapping.json');

async function main(): Promise<number> {
  process.loadEnvFile();
  const token = process.env['DISCORD_TOKEN'];
  if (token === undefined || token === '') {
    console.error('DISCORD_TOKEN missing in .env');
    return 1;
  }
  const [guildId] = process.argv.slice(2);
  if (guildId === undefined) {
    console.log('usage: npm run ai-audit -- <guildId>');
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
    const { findings } = analyzeGuild(guild, { complete: true });
    const result = pseudonymize(guild, findings);

    // 対応表をローカルに保存 (LLM へは渡さない)
    mkdirSync(dirname(MAPPING_PATH), { recursive: true });
    writeFileSync(MAPPING_PATH, serializeMapping(result.mapping), 'utf8');

    // 仮名化済みペイロードのみ stdout へ (パイプ / Claude Code へ渡す用)
    console.log(serializeAuditPayload({ graph: result.graph, findings: result.findings }));

    // 対応表の場所と取り扱い注意をオペレーターへ通知
    console.error(
      `[ai-audit] 対応表を書き込みました: ${MAPPING_PATH}\n` +
        '  この file には実名・実 id が含まれます。LLM (Claude Code) へは絶対に渡さないでください。\n' +
        '  実名の復元は: npm run ai-audit-restore -- <LLM出力ファイル>',
    );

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
