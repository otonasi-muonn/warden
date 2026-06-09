# todo — warden 第1段階（基盤 + 中核エンジン）

> **この多層ゲート（差分テスト・ミューテーション・カバレッジ100%）は純粋で誤りやすいコア限定。**
> M2(I/O アダプタ)・M3(UI) には原則適用せず契約テスト＋smoke に留める（過剰防止＝KISS）。
> 較正は「ディレクトリ」でなく「性質」で引く — M3 でも純粋かつクリティカルな `src/web/escape.ts`(XSS) のみ重装の例外。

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

---

# M3 — 可視化ダッシュボード（§5.3・閲覧専用・ローカル）

> **較正を「性質」で再設定**: 重装（mutation・100%cov）は engine + analysis + **`src/web/escape.ts`** のみ。
> web の描画/ルーティングは契約テスト、サーバー/IO は smoke + Playwright E2E。仕様 `docs/spec/dashboard.md`。

- [x] Gate A: `escape.ts`（property + mutation + 100%cov）/ `render.ts`・`routes.ts`（契約テスト: 危険ハイライト・
      findings・完全性 2 状態バナー・エスケープ・Host 403・404・フィルタ）。vitest/stryker に escape を追加
- [x] Gate B: `server.ts`（**127.0.0.1 固定** + Host 適用 + 短 TTL キャッシュ + データ源 DI）/ `discord-source.ts`
      （**intent off は degrade**・500 にしない）/ `fixture-source.ts`（`WEB_FIXTURE`）/ `main.ts`。live smoke
- [x] Gate C: Playwright E2E（fixture データ源＝決定論）。概要/ロール/メンバー/フィルタ/可視 ch/degrade/404。CI に E2E ジョブ
- [x] Gate D: `docs/spec/dashboard.md` / CLAUDE.md / README / 本レビュー
- [x] Gate E（レビュー指摘・可読性）: ID 表示では §2 を達成できない → **表示名（ロール/メンバー/チャンネル）を
      domain/snapshot に display-only で追加**（エンジンは読まない）。map/snapshot 写像を CI 契約テストで接地、UI は
      「名前 + id」表示・未取得は id フォールバック。live で実名（日本語含む）表示＋エスケープを確認

## レビュー (M3)

- **成果**: ロール中心・閲覧専用ダッシュボード（`npm run web` → `http://127.0.0.1:8787`）。異常レポート＋ロール
  中心ビュー（危険度フィルタ）＋メンバー実効権限ドリルダウン。145 passed / E2E 7 passed / mutation 96.79%。
- **較正の再設定を貫いた**: UI に重装ゲートを敷かず、**純粋かつクリティカルな `escape.ts` だけ engine 級**
  （mutation 6/6 = 100%・property round-trip）。render/routes は契約、server/IO は smoke + E2E。「ディレクトリでなく
  性質で引く」を実装に落とした。
- **レビューの 3 つの穴を計画段階で潰した**（粗探しの価値）:
  - **DNS rebinding**: 127.0.0.1 バインドだけでは no-auth を守れない → **Host allowlist**（loopback 以外 403）。
    さらに **CSP `script-src 'none'`** で多層化。
  - **intent off で 500**: 概要の全メンバー列挙が fail-safe throw で落ちる → web データ源で**捕捉し degrade**
    （roles/@everyone のみ＋「メンバー未取得」バナー、500 も 0 人表示も避ける）。起動も intent 付き→失敗時に外して再 login。
  - **完全性の表示継承**: 2 状態（intent off / partial）を区別し「**空欄は異常なしではない**」を明示。ロール詳細の
    保持メンバーも未取得時は「（未取得）」（空を「誰もいない」に見せない）。
- **fail-safe を表示層まで貫通**: M2/M4 の「黙って空を返さない」を UI の degrade バナーで継承。
- **live smoke 実証**: 実テストサーバーで概要/ドリルダウン表示、実 anomalies 発火、**127.0.0.1 単独 listen 確認**、
  不正 Host → 403。E2E は fixture（仮名化）でブラウザ検証（token 不要・CI 可）。
- **CI 未検証点**: GitHub Actions はローカル実行不可。追加した e2e ジョブが回す `playwright install` + `npm run e2e`
  はローカルで緑を確認済み（fixture モードのため CI でも token 不要）。
- **レビュー指摘で受け入れ条件を是正（可読性）**: 当初 ID 表示で「配線は通ったが §2 可読性は未達」と正直にステータス
  → ただし名前表示は安く純粋性も壊さない（snapshot に表示専用フィールド、engine 不変）ため **M3.5 送りにせず即閉じ**。
  「やってないことを完成と言わない」を UI に適用しつつ、安く閉じられる中核要件を先送りにしない判断。これで M3 は
  **§2 の価値が人に届く状態**として完了（151 passed / E2E 8 / mutation 96.79%・escape 100%）。

---

# M-cmd — アプリケーションコマンド権限 v2（閲覧）

> **M1 と最大の違い**: 公式に**解決順位の擬似コードが無い**＝差分オラクルを持てない → **観測ゴールデンが唯一の真値**。
> 仕様 `docs/spec/command-permissions.md`（O1–O8 を実サーバー観測・bot 読みで裏取り）。

- [x] Gate 1: グラウンディング（**衝突の最小ペア** O1–O8＋O1.5 を観測）。bot token 読み取りを 401 無しで実地確認。
      テストサーバーに 11 コマンド登録＋ロール/ch 自動生成、UI overwrite 設定→サブ垢実行→ bot 読みで各 overwrite を裏取り。
      順位確定: USER>ROLE / 同レベル allow 勝ち / メンバー軸 AND チャンネル軸 / 特定 ch>All Channels / "0" は overwrite で開く /
      admin バイパス / スレッド継承 / 可視性＝実行可否 / **app 既定は (P) per-target**（O2.5 で確定・後述）
- [x] Gate 2: `domain/command.ts` + `engine/command-permissions.ts`（`computeCommandUsable`）。`it.todo`＝O1–O8。
      100%cov / mutation 96.3%（生存 4 はすべて等価変異・コメント明記）。reason 文字列を**観測可能な軸ブール 2 つに置換**して mutation 強化
- [x] Gate 3: `command-map.ts`（type 1/2/3 exhaustive 契約）/ `command-snapshot.ts` / `command-source.ts`（bot token・stub テスト）。
      **live smoke: 全コマンドでエンジン出力がサブ垢の実観測と完全一致**（fetch→snapshot→domain→engine vs 現実）
- [x] Gate 4: `report-commands` CLI + ダッシュボードのメンバードリルダウンに「コマンド実行可否」（可/一部/不可＋overwrite vs 既定注記）。
      fixture に commands 追加・Playwright E2E。live で実コマンドの可否表示を確認
- [x] Gate 5: stryker（engine に含まれる）/ docs（`command-permissions.md`・CLAUDE.md・README・本レビュー）/ 最終チェック

## レビュー (M-cmd)

- **成果**: コマンド使用可否の純粋リゾルバ + 取得（bot token）+ ダッシュボード可視化。「誰が・どのコマンドを・どこで」を計算。
  **196 passed（todo 0）** / E2E 9 / mutation ≈96%。**read-only**（書き込みは M5+OAuth2）。
- **計画の芯を守った**: 「公式擬似コードが無い＝差分オラクルを持てない」を M1 との決定的差として名指しし、**観測ゴールデンを
  唯一の真値**に据えた。M1 の差分機構を流用して「オラクルと実装が同じ推測順位を共有→緑のまま両方間違える」最悪を回避。
- **レビューが観測設計の穴を 2 度是正**（粗探しの価値・観測こそ生命線）:
  - 「**順位は衝突の最小ペアで分離しないと確定しない**」（機能確認では決まらない）→ O1 を (a)USER許可ROLE拒否 / (b)逆 の対で
    `USER>ROLE`/allow勝ち/deny勝ちに割る。M1 の真空 property 回避のコマンド版。
  - 「**レベル間 ≠ レベル内**」→ **O1.5（ROLE vs ROLE）** を追加（300 人で常態の複数ロール衝突）。さらに O3 を最強シグナル
    USER×channel で組む / スレッド継承を [OFFICIAL] と先貼りせず O7 で接地 / 裏口検証をコンテキストメニューに寄せる。
- **観測は bot 読みで二重裏取り**: サブ垢の通/弾だけを鵜呑みにせず、`permissions.fetch` で**実際に入った overwrite を読んで**
  挙動と対応づけ。UI 保存漏れ（2 回）も bot 読みで即特定（「設定した気で未保存」を潰す）。
- **mutation の学び**: 自由文 `reason` は**ブロック側しか観測されない＝allow 分岐が不可killの等価変異**を量産していた →
  **観測可能な軸ブール（memberAllows/channelAllows）に再設計**して 84%→98%。残存はすべて等価（冗長ガード等・明記）。
- **honest scoping → 出荷前に閉じた**: O2 は「同一対象は固有勝ち」しか接地できず **W/P を判別していない**（両解釈で同結果）と
  自己訂正し、公式 Tier1 が矛盾（API ref=wholesale 示唆／UI ヘルプ=per-permission 示唆）する中で (W) を仮実装＋`it.todo`。
  **その後 O2.5 を観測**（app 既定 @everyone=拒否＋自前 channel-only の `/o4` → **弾**）→ **(P) per-target で確定**し
  エンジンを訂正、`it.todo` を実テストに昇格、live で `/o4` 弾を再現。**推測で出荷せず、出荷前に観測で閉じた**。
- **次**: M3.5 認証 / M5 操作層（書き込み・ManageRoles 自己昇格ガード）/ M6 AI 監査。
