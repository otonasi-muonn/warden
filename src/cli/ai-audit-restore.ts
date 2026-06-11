import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseAiFindings, restoreFindings } from '../ai-audit/restore.js';
import { parseMapping } from '../ai-audit/serialize.js';

/**
 * ローカル専用 CLI: LLM (Claude Code) が仮名のまま出力した監査所見を、ローカルの対応表で
 * 実 id・実名へ復号して stdout へ出力する (M6 復号ステップ)。ネットワーク・discord.js 不要。
 * `npm run ai-audit` が書いた対応表と LLM の JSON 出力を組み合わせる。
 * Smoke-only — ユニットテスト対象外。
 *
 *   npm run ai-audit-restore -- <aiFindingsFile> [mappingFile]
 *   mappingFile の既定値: reports/ai-audit-mapping.json
 */

const DEFAULT_MAPPING = resolve('reports/ai-audit-mapping.json');

function main(): Promise<number> {
  const [aiFindingsFile, mappingFile] = process.argv.slice(2);
  if (aiFindingsFile === undefined) {
    console.log(
      'usage: npm run ai-audit-restore -- <aiFindingsFile> [mappingFile]\n' +
        '  aiFindingsFile : LLM が出力した JSON ファイルのパス (必須)\n' +
        `  mappingFile    : 対応表ファイルのパス (省略時: ${DEFAULT_MAPPING})`,
    );
    return Promise.resolve(1);
  }

  const mappingPath = mappingFile !== undefined ? resolve(mappingFile) : DEFAULT_MAPPING;

  const findingsRaw = readFileSync(resolve(aiFindingsFile), 'utf8');
  const mappingRaw = readFileSync(mappingPath, 'utf8');

  const mapping = parseMapping(JSON.parse(mappingRaw) as unknown);
  const findings = parseAiFindings(JSON.parse(findingsRaw) as unknown);
  const restored = restoreFindings(mapping, findings);

  console.log(JSON.stringify(restored, null, 2));
  return Promise.resolve(0);
}

main()
  .then((code) => {
    process.exit(code);
  })
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
