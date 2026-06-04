# warden — プロジェクト固有ルール

Discord 権限管理支援ツール。設計書は `docs/sekkei.md`、中核アルゴリズムの確定仕様は
`docs/spec/effective-permissions.md`。

## コマンド

| 目的              | コマンド                                                                                     |
| ----------------- | -------------------------------------------------------------------------------------------- |
| Lint              | `npm run lint` / 自動修正 `npm run lint:fix`                                                 |
| 整形              | `npm run format`（確認のみ `npm run format:check`）                                          |
| 型チェック        | `npm run typecheck`                                                                          |
| 単体・結合テスト  | `npm test`（監視 `npm run test:watch`）                                                      |
| カバレッジ        | `npm run test:cov`（`src/engine/**` は 100% 必須）                                           |
| ミューテーション  | `npm run mutation`（`src/engine` 限定、score ≥ 90%）                                         |
| ビルド            | `npm run build`                                                                              |
| 一括チェック      | `npm run check`（lint + typecheck + test）                                                   |
| 実サーバー実行    | `npm run report -- <guildId> <memberId> [channelId]`（実効権限を表示。要 `.env`）            |
| 観測/構築ヘルパー | `npm run observe` / `npm run setup-goldens`（実サーバー読み取り・ゴールデン構築。要 `.env`） |

## 設計上の不変条件（壊さないこと）

- **エンジンは純粋**: `src/engine` / `src/domain` は I/O も `discord.js` ランタイムも import しない。
  権限ビット定数は `discord-api-types` の `PermissionFlagsBits` のみを使う（手書き転記禁止）。
- **I/O 層の隔離**: `discord.js` ランタイムは `src/fetch` / `src/cli` のみ（`no-restricted-imports` で
  engine/domain を保護）。discord.js→snapshot の純粋写像（`src/fetch/map.ts`）は CI 契約テストで網羅、
  orchestration（`discord-source.ts`）/CLI は live smoke。`channels.fetch()` は thread を含まないため
  `fetchActiveThreads()` を明示マージする。
- **二出力**: 実効権限計算は `raw`（Discord API と一致＝差分テストのオラクル）と
  `effective`（暗黙の拒否を適用＝表示用）を分離する。不変条件 `effective ⊆ raw`。
- **多層ゲートはエンジン限定**: 差分テスト・ミューテーション・カバレッジ 100% は中核エンジンにのみ課す。
  M2(I/O アダプタ)・M3(UI) には適用せず契約テスト＋smoke に留める（過剰防止＝KISS）。
- **実挙動ゴールデンの真値は観測由来**: `tests/golden/observed-discord-behavior.json` の期待値は
  実 Discord クライアントの観測でのみ埋める。ドキュメント読みから埋めない（同じ誤読の再生産を防ぐ）。

## スコープ

現増分はチャンネル/ギルド権限ビットのみ。アプリコマンド権限 v2・可視化・操作・E2E は次マイルストーン。
