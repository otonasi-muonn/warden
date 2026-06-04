# todo — warden 第1段階（基盤 + 中核エンジン）

> **この多層ゲート（差分テスト・ミューテーション・カバレッジ100%）はエンジン限定。**
> M2(I/O アダプタ)・M3(UI) には適用せず契約テスト＋smoke に留める（過剰防止＝KISS）。

## Gate 0 — 開発基盤

- [x] git init / .gitignore / .gitattributes(LF)
- [x] package.json（scripts）
- [x] tsconfig 最大 strict
- [x] ESLint flat（strictTypeChecked）+ Prettier + eslint-config-prettier
- [x] Vitest（coverage 閾値: engine 100%）
- [x] Stryker（src/engine 限定）
- [x] Husky + lint-staged / CI
- [x] `npm run check` がサンプルテストで緑

## Gate 1 — 仕様凍結（一次情報接地・二出力）

- [x] `docs/spec/effective-permissions.md`（規則ID + 出典、raw/effective 境界）
- [x] スレッド `SEND_MESSAGES_IN_THREADS` の層割り当てを慎重確定（継承=raw / 送信ゲート=effective）
- [x] コマンド権限 v2 を M-cmd へ明示延期と宣言

## Gate 2 — ドメインモデル

- [x] `domain/permissions.ts`（discord-api-types + PermissionSet bigint ヘルパ）
- [x] `domain/types.ts`（Role[position] / Channel[thread] / Overwrite / Member[timeout] / Guild）

## Gate 3 — テスト先行（RED）

- [x] raw/effective 別ゴールデン（規則IDごと）
- [x] 実挙動ゴールデン（**期待値はユーザー観測供給、未供給は it.todo で pending**）
- [x] 独立参照実装 + 差分テスト（fast-check 2000 runs）
- [x] 性質テスト（単調性 / effective ⊆ raw / EP-BASE）
- [x] 全テスト RED を確認（16 fail = stub throw、6 todo）

## Gate 4 — エンジン実装（GREEN）+ リファクタ

- [x] `computeChannelPermissions` 実装（RED→GREEN）
- [x] エレガンス見直し（base 二重計算を解消）

## Gate 5 — 結合 + ミューテーション + CI

- [x] fixtures/guild-sample.json + integration/scenario.test.ts
- [x] engine カバレッジ 100%（stmts/branch/func/line）
- [x] Stryker score 98.80%（≥ 90%。生存1=等価変異、要因明記）
- [x] `npm run check` 緑 / build 成功

## レビュー

- **成果**: 開発基盤 + 実効権限計算エンジン（チャンネル/ギルド権限）を、一次情報接地・
  二出力・TDD・差分テスト・ミューテーションで構築。35 passed / 6 todo（観測待ち）。
- **RED→GREEN を実証**: Gate 3 で stub throw により 16 fail を確認 → Gate 4 実装で全緑。
- **ミューテーション 98.80%**（81 killed + 1 timeout, 1 survived）。差分テスト単独で 40 変異を撃墜。
  唯一の生存は `isTimedOut` の `=== undefined` ガード（型ナローイングに必須・Date.parse(undefined)=NaN
  により挙動同一＝**等価変異**で撃墜不能）。コードにコメントで明記済み。
- **実サーバー接地 完了 (2026-06-04)**: Bot + サブ垢で 6 シナリオを実サーバーに構築し観測。
  - `raw`: 実サーバーの `permissionsFor` と全 6 ケース完全一致（`tests/golden/real-server.test.ts`）。
  - `effective`: 観測が**仕様の誤りを 2 件是正**。(1) SMIT 拒否スレッドは投稿不可 → `effective` は
    `SendMessages` も除去。(2) `EP-DENY-CONNECT` は実在（Connect 拒否 voice は参加不可）→ 実装。
  - 合成 `observed-discord-behavior.json` は実サーバーテストに置換し削除。
  - ヘルパー: `npm run observe` / `npm run setup-goldens`（トークンは gitignore の `.env`、要再発行）。
- **次マイルストーン**: M2 状態取得層（discord.js アダプタ）/ M3 可視化（+ Playwright E2E）/
  M-cmd コマンド権限 / M4 異常解析。
- **CI 未検証点**: GitHub Actions はローカルから実行不可。ジョブが回す全コマンド
  （lint/typecheck/test:cov/build/mutation）はローカルで緑であることを確認済み。

---

# M2 — 状態取得層（§5.1）+ 実サーバー CLI

- [x] Gate A: `src/fetch/snapshot.ts`（snapshot→domain 純粋写像）+ 契約テスト
- [x] Gate B: `src/fetch/map.ts`（discord.js→snapshot 写像、CI 抽出契約で全 ChannelType 網羅）/
      `src/fetch/discord-source.ts`（fetchActiveThreads マージ・fail-safe throw）/ ラウンドトリップ(仮名化 fixture)
- [x] Gate C: `src/cli/report.ts` + live smoke（text/voice/forum/thread + timeout）
- [x] Gate D: ドキュメント整合 + 最終チェック

## レビュー (M2)

- **成果**: discord.js → ドメイン Guild の状態取得層 + 読み取り CLI。`npm run report` で実サーバーの
  実効権限が出る。80 passed、engine カバレッジ 100% 維持、I/O は契約テスト＋smoke（較正通り）。
- **較正を守った**: 重装ゲート（mutation/100%-cov/差分）はエンジン限定のまま。fetch は契約テスト、
  CLI はカバレッジ対象外＋live smoke。`no-restricted-imports` で engine/domain の純粋性を維持。
- **レビューが 3 巡で穴を是正**（粗探しの価値）:
  - 抽出写像（最も誤りやすい層）を smoke 任せ → **スタブで CI 契約テスト**化（全 ChannelType）。
  - **事実誤り**: `channels.fetch()` は thread を除外 → `fetchActiveThreads()` を明示マージ（live smoke で
    スレッドが出ることを実地確認）。
  - インテント欠如は空返しでなく **fail-safe throw**。fixture は **roster 仮名化**。
- **live smoke 実証**: thread が snapshot に出現（マージ成功）、timeout が fetch→engine で効く、退出メンバーは
  404 整形。stage は Community 限定でスキップ（CI 契約テストで網羅）。

---

# M4 — 異常解析層（§5.4）

- [x] Gate A: グラウンディング先行（ManageRoles 二重スコープ・付与上限・危険権限分割を一次情報接地で凍結）
- [x] Gate B: 4 検出器 + analyzeGuild + engine `computeGuildPermissions`。TDD/property/100%cov/mutation 97%
- [x] Gate C: audit CLI + live smoke
- [x] Gate D: ドキュメント整合 + 最終チェック

## レビュー (M4)

- **成果**: 純粋な異常解析層（`analyzeGuild`）+ `npm run audit`。AN-OVERBROAD / AN-ESCALATION /
  AN-ORPHAN-OVERWRITE / AN-DEAD-ROLE。engine 級の厳格さ（カバレッジ 100%・mutation 97%・差分 property）。
- **レビュー2巡が偽陰性を 2 件是正**（安全ツールで最悪の誤りを未然に）:
  - AN-ESCALATION の上限は付与者の**最上位ロール position**（複数ロール保持）。proxy だと取りこぼし → member-aware。
  - **`ManageRoles` の二重スコープ**: ギルド付与 vs チャンネル「権限の管理」。昇格判定は上書き非適用の
    **ギルドレベル権限**で（`computeGuildPermissions` 追加）、分割基準は「上書きで打ち消せるか」。
- **mutation の学び**: `findings.ts`（データ）は module-load 起因で mutation 不可 → exact-set テストで担保し
  mutate から除外。等価変異は Set/早期 throw へのリファクタで除去。
- **live smoke + 実挙動接地**: escalation/overbroad/dead-role は実データで発火。**role 孤児上書きは Discord が
  ロール削除時に自動削除**するため発生せず（観測）→ 実用上の孤児は退出メンバー。escalation の付与可否は
  [DESIGN] のまま（検出器は安全側に過剰報告）。
- **次**: M3 可視化（+ Playwright E2E）/ M-cmd コマンド権限 / M5 操作層 / M6 AI 監査。
