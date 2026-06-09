# warden — プロジェクト固有ルール

Discord 権限管理支援ツール。設計書は `docs/sekkei.md`、中核アルゴリズムの確定仕様は
`docs/spec/effective-permissions.md`、異常解析は `docs/spec/anomaly-analysis.md`、
ダッシュボードは `docs/spec/dashboard.md`、コマンド権限 v2 は `docs/spec/command-permissions.md`。

## コマンド

| 目的              | コマンド                                                                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Lint              | `npm run lint` / 自動修正 `npm run lint:fix`                                                                                                   |
| 整形              | `npm run format`（確認のみ `npm run format:check`）                                                                                            |
| 型チェック        | `npm run typecheck`                                                                                                                            |
| 単体・結合テスト  | `npm test`（監視 `npm run test:watch`）                                                                                                        |
| カバレッジ        | `npm run test:cov`（`src/engine/**`・`src/analysis/**` は 100% 必須）                                                                          |
| ミューテーション  | `npm run mutation`（`src/engine` + `src/analysis` + `src/web/escape.ts`、score ≥ 90%）                                                         |
| ビルド            | `npm run build`                                                                                                                                |
| 一括チェック      | `npm run check`（lint + typecheck + test）                                                                                                     |
| E2E（ブラウザ）   | `npm run e2e`（Playwright・fixture モード＝決定論・token 不要。要 `npx playwright install chromium`）                                          |
| 実サーバー実行    | `npm run report -- <guildId> <memberId> [channelId]`（実効権限を表示。要 `.env`）                                                              |
| コマンド実行可否  | `npm run report-commands -- <guildId> <memberId> <channelId> [threadId]`（コマンド使用可否。要 `.env`）                                        |
| 異常監査          | `npm run audit -- <guildId>`（権限異常を検出。要 GUILD_MEMBERS インテント・`.env`）                                                            |
| ダッシュボード    | `npm run web`（`http://127.0.0.1:8787`・閲覧専用・ローカル限定。要 `.env`。fixture: `WEB_FIXTURE=<dir>`）                                      |
| 観測/構築ヘルパー | `npm run observe` / `npm run setup-goldens` / `npm run observe-commands` / `npm run setup-commands`（実サーバー読み取り・観測構築。要 `.env`） |

## 設計上の不変条件（壊さないこと）

- **エンジンは純粋**: `src/engine` / `src/domain` は I/O も `discord.js` ランタイムも import しない。
  権限ビット定数は `discord-api-types` の `PermissionFlagsBits` のみを使う（手書き転記禁止）。
- **I/O 層の隔離**: `discord.js` ランタイムは `src/fetch` / `src/cli` / `src/web`（アダプタ）のみ
  （`no-restricted-imports` で engine/domain を保護）。discord.js→snapshot の純粋写像（`src/fetch/map.ts`）は
  CI 契約テストで網羅、orchestration（`discord-source.ts`）/CLI は live smoke。`channels.fetch()` は thread を
  含まないため `fetchActiveThreads()` を明示マージする。
- **Web 層（M3 ダッシュボード）**: 純粋描画（`src/web/render.ts`・`routes.ts`）は契約テスト、サーバー/データ源
  （`server.ts`・`discord-source.ts`・`fixture-source.ts`・`main.ts`）は coverage 除外＋smoke/E2E。**例外として
  `src/web/escape.ts` のみ engine 級重装**（純粋かつ XSS クリティカル＝較正は「性質」で引く）。閲覧専用・
  **127.0.0.1 バインド固定 + Host allowlist + CSP** の 2 重防御（認証は M3.5）。完全性（intent off）は表示層でも
  degrade バナーで継承し、**空を「異常なし」に見せない**。
- **表示名は display-only**: `Role.name`/`Channel.name`/`Member.displayName` を domain/snapshot に持つが
  **エンジン/analysis は読まない**（純粋性は不変・名前は権限計算に無関係）。UI は「名前 + id」表示で、未取得なら
  id にフォールバック。§2 の可読性は装飾でなく可視化ツールの中核要件として満たす（`docs/spec/dashboard.md` §6）。
- **二出力**: 実効権限計算は `raw`（Discord API と一致＝差分テストのオラクル）と
  `effective`（暗黙の拒否を適用＝表示用）を分離する。不変条件 `effective ⊆ raw`。
- **多層ゲートは純粋ロジック限定**: 差分テスト・ミューテーション・カバレッジ 100% は**純粋で誤りやすいコア
  （`src/engine` + `src/analysis`）**に課す。I/O アダプタ（`src/fetch` orchestration）・CLI・UI には適用せず
  契約テスト＋smoke に留める（過剰防止＝KISS）。`src/analysis/findings.ts` はデータのため exact-set テストで担保。
- **コマンド権限 v2（M-cmd）も engine 級**: `src/engine/command-permissions.ts`（`computeCommandUsable`）は純粋・
  100%cov・mutation。**公式に解決順位の擬似コードが無い**ため差分オラクルを持てず、**観測ゴールデンが唯一の真値**
  （O1–O8＋O2.5 を実サーバーで観測・bot 読みで裏取り、`docs/spec/command-permissions.md`）。USER>ROLE / 同レベル allow 勝ち /
  メンバー軸 AND チャンネル軸 / 特定 ch>All Channels / スレッド継承 / overwrite が "0" を開く / **app 既定は (P) per-target**
  （別対象の自前 overwrite は app 既定 @everyone を遮蔽しない＝O2.5 観測で確定）を実装。読み取りは bot token 可（書き込みは M5+OAuth2）。
- **真値は実 Discord 観測で接地**: 仕様の曖昧点・思い込みは実サーバー観測で確定する
  （`tests/golden/real-server.test.ts`、`docs/spec/*` の接地ラベル）。ドキュメント読みだけで埋めない。

## スコープ

実装済: 実効権限エンジン（§5.2）/ 状態取得（§5.1）/ 異常解析（§5.4）/ 可視化ダッシュボード（§5.3・閲覧専用）+ E2E /
**アプリコマンド権限 v2（M-cmd・閲覧）**。次マイルストーン: 認証ゲート（M3.5）/ 操作層（M5）/ AI 監査（M6）。
権限ビットはチャンネル/ギルド + コマンド。**コマンドの書き込み（overwrite 編集）は範囲外**（M5+OAuth2）。
