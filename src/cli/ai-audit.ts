import { Client, Events, GatewayIntentBits } from 'discord.js';
import { analyzeGuild } from '../analysis/analyze.js';
import { serializeAuditPayload } from '../ai-audit/serialize.js';
import { fetchGuildSnapshot } from '../fetch/discord-source.js';
import { snapshotToGuild } from '../fetch/snapshot.js';

/**
 * 読み取り専用 CLI: ライブ guild を取得し、M4 異常検出を済ませた上で、
 * **実名を含む**権限構造 + 既知 findings の監査ペイロードを stdout へ出力する (M6・ADR-004)。
 * Claude Code (LLM 本体・API 鍵不要) がこの payload を読んで曖昧リスクを助言する。
 * Discord へは一切書き込まない。構造変更は別途 plan→apply の人間ゲートを通す。
 * Smoke-only — ユニットテスト対象外。
 *
 *   npm run ai-audit -- <guildId>
 */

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
    console.log(serializeAuditPayload(guild, findings));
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
