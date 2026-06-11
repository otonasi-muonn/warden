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

---

# M5 Slice A — 操作層（構造書き込みの dry-run プレビュー・書き込み無し）

> **書き込みは行わない。** 「望ましい状態（JSON・明示サブセット）」とライブの差分を計算し、3 層の安全評価を付けて
> CLI でドライラン表示するだけ。実書き込み（`role.setPermissions`/overwrite 編集）＋ OAuth2 ／冪等回復は Slice B（別ゲート）。

- [x] Gate A: `operate/desired.ts`（`parseDesired`・fail-loud 検証）— 100%cov / mutation 95.83%
- [x] Gate B: `operate/diff.ts`（明示サブセット差分・round-trip property）— 100%cov / **mutation 100%**
- [x] Gate C: `operate/apply-in-memory.ts`（live コピーへ overlay→desired Guild・純粋）— 100%cov / mutation 94.55%
- [x] Gate D: `operate/guard.ts`（3 層安全評価）— 100%cov / mutation 90.18%
- [x] Gate E: vitest(operate 100%)・stryker(operate mutate)・eslint(operate 純度ガード)・package.json(`plan`)
- [x] Gate F: `cli/plan.ts`（dry-run・書き込み API 非 import）+ scenario 結合（parse→diff→apply→guard で自己昇格を実証）
- [x] Gate G: `npm run check` 緑 / operate cov 100% / mutation 全体 95.55%・operate 94.90%（全ファイル ≥90）/ E2E 9

## レビュー (M5 Slice A)

- **成果**: 構造書き込み（ロール権限ビット・チャンネル上書き）の**ドライラン・プレビュー層**。`npm run plan -- <guildId> <file.json>`
  で「差分・強権限警告・新規異常・実行不可」を表示。**334 passed** / operate cov 100% / mutation 95.55%（operate 94.90%・diff 100%）
  / E2E 9。**書き込みゼロ**（実書き込みは Slice B + OAuth2）。
- **設計前に docs 整合監査を実施（壁打ち→監査の価値）**: 5 spec を `sekkei.md` と多エージェントで突き合わせ、**確定ドリフト 14 件は
  すべて「sekkei が陳腐化」方向**（specs/CLAUDE.md は忠実・真値）と判明。これで M5 スコープを鋭く確定 — **構造書き込みのみ・bot
  トークンで可**（OAuth2 はコマンド権限書き込み専用）・**メンバー付与は第3段階で別物**。sekkei §8 認証要求と M3.5 延期の乖離・第3段階の
  ロードマップ欠落は既知 doc 負債として記録（本 Slice では未修整）。
- **安全設計は M4 を全面再利用（DRY・真値の一元化）**: 自己昇格ガードを専用ロジックで書かず、差分をメモリ適用した desired を
  `analyzeGuild` で再解析し**新規 AN-\* finding を anomaly-delta** として出す。scenario テストが「x に Administrator 付与 → 新規
  AN-ESCALATION(mod,x)」を parse→diff→apply→guard の実経路で実証。
- **批判系 2 体が独立に偽陰性 2 件を発見 → 出荷前に修正（粗探しの本領）**:
  - **S-1**: Layer 1 が overwrite の `allowAdded` のみ検査 → **危険権限の `deny` 剥奪（denyRemoved）で能力が実効化**するのに無警告。
    AN-OVERBROAD はロール guild 権限基準ゆえ Layer 2 も拾えず二重の false-safe → `union(allowAdded, denyRemoved) ∩ DANGEROUS` に修正
    （fail-safe で過検出側に倒す）。
  - **S-2**: `requiresTwoStepConfirm` が dangerWarnings のみ参照 → 新規 HIGH 異常で二段階確認が立たない → `|| newAnomalies.some(high)`
    を追加（sekkei §5.5 整合）。
  - docstring の過剰な安全主張（「3 層で安全」「subsume」）を是正し、**完全スナップショット前提**を明記（partial では安全判定が無効）。
- **mutation の学び**: operate を engine 級（全ファイル ≥90）に。`diff.ts` は実ロジック（4 方向 OR 節を 1 次元ずつ）を撃墜し **100%**。
  guard の `findingKey` 内部ハッシュ形式（両側に同一適用＝観測不能）・`highestRolePosition` の空→0 フォールバック（position 非負ゆえ
  −∞ と不可分）は **等価変異としてコード明記**。`Math.max` は複数ロール検証テストで撃墜。
- **較正を守った**: `src/operate/**` は純粋・安全クリティカル＝engine 級（100%cov + mutation + eslint で discord.js 非依存を機械強制）。
  CLI `plan.ts` は IO ＝ coverage 除外 + smoke。書き込み API は import すらしない。
- **分業（トークン節約）**: メイン＝契約（型）+ 安全コア（`diff.ts`/`guard.ts`）の設計・実装・監査。Sonnet サブエージェント＝
  `desired.ts`/`apply-in-memory.ts`/`plan.ts`/テスト/設定。レビュー陣（devils-advocate + final-architect + multi-perspective）は
  互いの出力を見ずに並列起動。
- **CI 未検証点**: GitHub Actions はローカル実行不可。`check`/`test:cov`/`mutation`/`e2e` はローカルで緑を確認済み。
- **live 未実施**: `npm run plan` の実サーバー smoke（dry-run 表示）は token 必要のため未実施。純粋経路は scenario + unit で接地済み。

## 残課題（Slice B 以降・DoD 付き）

| 項目                             | 完了条件                                                                                                                                    | 優先度 | 依存         |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------------ |
| 実書き込みアダプタ               | `fetch/apply-source.ts` が `role.setPermissions`/`channel.permissionOverwrites.edit` を bot token で適用。live integration smoke で反映確認 | 高     | Slice A      |
| 冪等な部分失敗回復               | 一部失敗時に成功分を記録→ライブ再読込→diff 再計算→安全に再実行。失敗注入テストで検証                                                        | 高     | apply-source |
| 二段階確認 UX                    | `requiresTwoStepConfirm` 時に明示確認を要求するフロー（CLI）。確認なしでは書き込まないことをテスト                                          | 高     | apply-source |
| `evaluateSafety` の完全性引数化  | `complete` を引数で受け、partial 時は「安全判定不能」を report に明示（現状 `true` ハードコード＝plan.ts のみ保証）                         | 中     | Slice A      |
| channel-overwrite の feasibility | overwrite 編集の権限（当該 ch の Manage Roles・非対称制約）を Layer 3 に追加。feasible 判定→実行時失敗の乖離を解消                          | 中     | apply-source |
| ドリフト/ TOCTOU                 | 承認時 live と適用時 live の差を検知（apply 直前に再 diff し差があれば中断）                                                                | 中     | apply-source |
| owner/自己昇格の edge            | bot が guild owner の場合の `role-above-bot` 免除（偽陽性）／bot 自身ロールへの自己昇格チェック                                             | 低     | Slice A      |
| `plan` 終了コード                | 危険警告・新規異常がある場合に非ゼロ終了（CI 連携用）。現状は infeasible のみ非ゼロ                                                         | 低     | Slice A      |
| sekkei backport                  | §8 認証延期・§9 第3段階・M 番号体系を sekkei に反映（docs 負債）                                                                            | 低     | —            |

---

# M5 Slice B — 構造変更の実書き込み（apply）

> ADR: `docs/decisions/ADR-001-m5-slice-b-structure-write-apply.md`。bot トークンで構造変更（ロール権限ビット・
> チャンネル上書き）を実適用。書き込みの絶対値は Slice A の `apply-in-memory`（desired Guild）から取る。

- [x] Gate A: `fetch/apply-source.ts`（desired 絶対値を push・**停止+再 plan**）。stub client 契約テスト 9（exact 引数・順序・停止・防御分岐）。100% lines
- [x] Gate B: `cli/apply.ts`（**dry 既定・`--confirm` で書込・infeasible は hard 拒否・requiresTwoStepConfirm は `--confirm-dangerous` 必須**）。`cli/preview.ts` に plan/apply 共有描画を抽出（DRY）
- [x] Gate C: `package.json`(`apply`)・ADR-001（4 決定 + judge + 既知制約）
- [x] Gate D: レビュー（final-architect A / devils-advocate 条件付き）・`npm run check` 緑・apply-source cov 100%・mutation 不変（IO は対象外）
- [ ] **live smoke（人手・token + 使い捨てギルド要・未実施）**

## レビュー (M5 Slice B)

- **成果**: 構造変更の**実書き込み**（`npm run apply -- <guildId> <file> [--confirm] [--confirm-dangerous]`）。read-only の `plan` と対になる write 経路。**bot トークンで可**（OAuth2 不要）。340+ passed / apply-source 100% lines / 機械ゲート緑。
- **設計の芯**: 書き込みの絶対値を `apply-in-memory` の desired Guild から取り（change list は対象特定のみ）、`setPermissions`/`permissionOverwrites.edit` の絶対値性で**冪等**。副作用は `apply-source.ts`（IO）に隔離、`operate/**` は無改変・discord.js 非依存を eslint で機械強制。
- **hard gate（ADR-001）**: `infeasible` 非空→**書かずに中止**、`--confirm` 無し→dry、`requiresTwoStepConfirm`→`--confirm-dangerous` 必須。devils-advocate がゲート順序を精査し「`--confirm` 単独で危険変更は書けない」を確認。
- **較正**: `apply-source`（IO）は契約 stub + smoke、`apply`/`preview`（CLI/表示）は coverage 除外 + smoke。engine 級は純粋 `operate/**` のまま（IO は mutation 対象外）。
- **レビューが未接地の仮定を HIGH で指摘（粗探しの価値）**: `permissionOverwrites.edit` の `null` が実 Discord で「中立化」か「無変更」か未接地（Tier2/Tier3 矛盾）。stub では効果検証不能 → **本番 `--confirm` 前の live smoke を必須ゲート化**し、`apply` 出力にも caveat を表示。「ドキュメント読みだけで埋めない」を貫く。
- **honest scoping**: live smoke（token + 使い捨てギルド要）は実行環境的に不可のため**未実施**。決定論部分（change→API 呼び出し・停止・ゲート）は stub + ユニットで接地済み。実書き込みの接地は人手 live smoke に委ねる（M2/M3/M4 と同じ方針）。

## 残課題（Slice B・DoD 付き）

| 項目                             | 完了条件                                                                                                                                                           | 優先度 | 依存         |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ | ------------ |
| live smoke: null クリア接地      | 使い捨てギルドで「live で allow 済みビットを desired から外す→`apply --confirm`→再読込で消えている」を観測。消えなければ apply-source を修正（delete+recreate 等） | 高     | apply-source |
| live smoke: @everyone / 危険変更 | @everyone への変更・`--confirm-dangerous` 経路を使い捨てギルドで実適用し挙動確認                                                                                   | 中     | apply-source |
| live smoke: 部分失敗の中間状態   | 依存 2 変更の途中失敗を再現し、停止+再 plan で安全収束を確認。危険な中間状態の運用ガイド                                                                           | 中     | apply-source |
| 安全な適用順序                   | 依存変更（grant→revoke 等）の中間状態を最小化する順序、または順序非依存性の保証                                                                                    | 低     | apply-source |
| 第3段階 / コマンド書き込み       | メンバーのロール付与・剥奪（第3段階）/ コマンド権限書き込み（OAuth2）。本 Slice 範囲外                                                                             | 低     | —            |

### 接地ログ (Slice B)

- [2026-06-11] **null クリア接地 [OBSERVED]**: `permissionOverwrites.edit(target,{Perm:null})` が実 Discord で
  ビットを中立化（消す）ことを test サーバーで観測（`scripts/observe-overwrite-clear.ts`・一時チャンネルで検証→削除）。
  → 上表「live smoke: null クリア接地（高）」を**完了**。`apply` 絶対値書き込みの核心ゲートは接地済み。
  残 live smoke（中/低）: `role.setPermissions` 絶対値 / @everyone ギルドロール / 部分失敗の中間状態。
- [2026-06-11] **role.setPermissions 絶対値接地 [OBSERVED]**: `setPermissions([ViewChannel])` で既存 AddReactions が
  消えること（REPLACE）を test サーバーで観測（`scripts/observe-role-setperms.ts`・一時ロールで検証→削除）。
  → apply の 2 write 原始（overwrite null クリア / role 絶対値）が両方接地。@everyone も同機構。残: 部分失敗の中間状態（stub 済・人手保留可）。

---

# M6 — AI 監査層（鍵不要のリポジトリ Skill・仮名化・read-only / ADR-003）

ルールベース（M4 の AN-\*）で落とせない**曖昧な権限リスク**を LLM で発見する補助層。sekkei §5.6 第4段階（任意）。
**鍵不要**（LLM は Claude Code 本体）・**仮名化してから見せる**（実 id↔仮名↔実名の対応表は LLM コンテキスト外のローカル
gitignore file）・**apply は人間ゲート**（Skill は助言まで・自動書き込み禁止）・**read-only**。

## ゲート（着地状況）

- [x] **純粋コア（engine 級・メイン実装）**: `src/ai-audit/pseudonymize.ts`（実 guild + M4 findings → 仮名 graph + 仮名 findings + 対応表）/ `serialize.ts`（決定論 LLM ペイロード + 対応表 ser/de・fail-loud parse）/ `restore.ts`（仮名→実 id/名・未知仮名は `known:false`・fail-loud parse）。**100% lines/funcs/branches**（lcov 実測 28/28・38/38・35/35）。
- [x] **privacy 不変条件テスト（メイン・安全契約）**: property「LLM ペイロードに実 id・実名が一切現れない」+ 全単射 + 仮名被覆（restore 可逆）+ 決定論 + 対応表 round-trip。45 tests（pseudonymize/serialize/restore）緑。
- [ ] **IO 配線（Sonnet 委譲・進行中）**: `src/cli/ai-audit.ts`（read → M4 → 仮名化 → 対応表をローカル gitignore へ → ペイロードを stdout）/ `src/cli/ai-audit-restore.ts`（対応表 + 仮名 findings → 実名 findings を stdout）。CLI は coverage 除外 + smoke。
- [x] **Skill（メイン・layer-3 英語）**: `.claude/skills/warden-permission-audit/SKILL.md`。3 ステップ統括 + **対応表を読まない**・**apply 自動実行禁止**・**助言扱い**を hard rule で明記。
- [ ] **設定（Sonnet 委譲・進行中）**: vitest thresholds / stryker mutate / eslint no-restricted-imports に `src/ai-audit/**` 追加、package.json scripts。
- [ ] **機械ゲート（メイン・最終）**: `npm run check` + `test:cov`（ai-audit 100%）+ `mutation`（≥90%）緑で裏取り（全会一致は黄）。
- [ ] **レビュー**: `devils-advocate`（必須）+ `multi-perspective-reviewer`（privacy クリティカル）+ `compliance-judge`（個人データ＝表示名/ id を扱うため該当）+ `final-architect`（PR 前）。

## 残課題（DoD 付き）

| 項目               | 完了条件                                                                                                  | 優先度 | 依存      |
| ------------------ | --------------------------------------------------------------------------------------------------------- | ------ | --------- |
| 機械ゲート緑       | `npm run check` / `test:cov`（ai-audit 100%）/ `mutation`（≥90%）が緑                                     | 高     | CLI・設定 |
| live smoke（人手） | 使い捨てギルドで `npm run ai-audit -- <guildId>` → ペイロードに実 id/名が無いことを人手確認・restore 往復 | 中     | CLI       |
| 品質 eval（人手）  | 仮名ペイロードを実際に Claude Code で監査し、曖昧リスク発見の有用性・ハルシネーション率を人手評価         | 中     | Skill     |
| 敵対的検証パス     | ハルシネーションが実用上問題なら所見の敵対的検証パスを追加（ADR-003 Revisit）                             | 低     | 品質 eval |

## レビュー (M6) — 着地

- **成果**: M6 AI 監査層を**鍵不要のリポジトリ Skill**として着地。純粋コア `src/ai-audit/**`（pseudonymize/serialize/restore）= **100%cov + mutation 94.05%**、機械ゲート全緑（`npm run check` 393 passed / typecheck / lint）。privacy 不変条件「LLM ペイロードに実 id・実名を含めない」を property + mutation で機械保証。
- **設計の芯**: 仮名化（全単射・kind 別連番・@everyone は構造印・finding message 破棄）→ 決定論ペイロードを stdout → 対応表は LLM 外のローカル gitignore file → restore は別 CLI（LLM 外）で実名化。apply は M5 の人間ゲートを継承（Skill は自動実行しない）。
- **多層レビュー（独立 3 体）**:
  - `multi-perspective-reviewer`（総合 B+）: ADR 誤記（仮名形式/引数順）・`MAPPING_PATH` を cwd 基準へ統一 → **修正済**。
  - `devils-advocate`: コアの全単射/決定論/置換は堅牢（攻撃失敗）。最大指摘＝「機械的に保証/二重で担保」は誇大 → **ADR 文言を honest に是正**。restore の realName 内仮名トークン二重置換 → **単一パス置換（generic token regex）に修正**（未知トークンは literal 維持＝LLM ハルシネーション耐性も獲得）。
  - `compliance-judge`（合否なし・人間判断フラグ）: `reports/` gitignore 実効を確認（mapping は ignore・追跡ファイル無し）/ 保持・削除手順を README・SKILL に追記済 / **GUILD_MEMBERS 特権インテントと Discord Developer Policy の整合は人間が現行版で要確認（escalate）**。
- **ユーザー決定で接地**: privacy ゲートは「対応表の読取だけ deny」を採用 → `.claude/settings.json`（tracked）に `Read(reports/ai-audit-mapping.json)` deny を追加（repo 同梱の code-enforced backstop）。apply の project 全体 deny は M5 運用と衝突するため不採用。Skill は自動起動許可（read-only 助言で apply は別ゲート）。
- **全会一致は黄→機械検証で裏取り**: 3 レビューの合意は最後に `check`/`test:cov`（ai-audit 100%）/`mutation`（94.05%）で確認してから信頼。

### 残課題（M6・DoD 付き）

| 項目                          | 完了条件                                                                                                   | 優先度 | 依存      |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------- | ------ | --------- |
| deny ルールの実機検証         | 新規セッションで `reports/ai-audit-mapping.json` を Read しようとして拒否されることを確認                  | 中     | settings  |
| live smoke（人手）            | 使い捨てギルドで `npm run ai-audit` → ペイロードに実 id/名が無いことを確認・restore 往復                   | 中     | CLI       |
| 品質 eval（人手）             | 仮名ペイロードを実際に Claude Code で監査し、曖昧リスク発見の有用性・ハルシネーション率を評価              | 中     | Skill     |
| Discord Developer Policy 整合 | GUILD_MEMBERS 特権インテントでのメンバーリスト取得・ローカル永続化が申告目的と整合するか人間が現行版で確認 | 中     | —         |
| 敵対的検証パス                | ハルシネーションが実用上問題なら所見の敵対的検証パスを追加（ADR-003 Revisit）                              | 低     | 品質 eval |

## M6 改訂 — 仮名化を完全撤去（ADR-004）

実装・多層レビュー後にユーザーが再考し、**仮名化を撤去**して実名で監査する方針に転換。理由: (1) Discord 表示名はハンドル名で法的 PII でなく、自分のサーバー監査では AI に見せても実害が薄い（Claude Code は既に全コード/出力を送っている）。(2) 仮名化が**監査品質と運用を両方損なう** — 仮名グラフは M4 ルールが見ているものに近く、AI の強みは名前の意味を読むこと。さらに「特定ユーザーの権限がおかしい」調査時に実名↔仮名の齟齬が出る。

- **撤去**: `src/ai-audit/{pseudonymize,restore}.ts`・`src/cli/ai-audit-restore.ts`・`.claude/settings.json`(read-deny)・仮名化テスト 3 本。vitest 100%閾値・stryker mutate から `src/ai-audit/**` を除外。`ai-audit-restore` script 削除。
- **簡素化**: `src/ai-audit/serialize.ts` = `serializeAuditPayload(guild, findings)`（実名 + フラグ名 + M4 findings の読みやすい JSON・display 整形＝通常テスト）。`src/cli/ai-audit.ts` は fetch→M4→payload を stdout のみ。
- **維持**: 鍵不要 Skill・read-only・助言扱い・apply 人間ゲート（Skill は apply 自動実行しない）・M4 findings を既知文脈に渡す・eslint で discord.js 非依存。
- **実機確認済み**（撤去前）: `npm run ai-audit` がテストサーバーで動作・payload に本物 ID ゼロ・restore 往復成功を観測（その上で撤去判断）。
- **ゲート**: `npm run check` 緑（349 passed）・coverage 全閾値クリア。
- ADR-004 で ADR-003 の仮名化決定のみ supersede。
- **旧『残課題（M6・DoD 付き）』表の無効化**: 「deny ルールの実機検証」「live smoke（仮名化版）」「品質 eval（仮名前提）」「敵対的検証パス（仮名所見）」は仮名化撤去で**前提消滅＝無効**（deny ルール `.claude/settings.json` ごと削除）。撤去後の有効な残課題は: ①Discord Developer Policy×GUILD_MEMBERS の整合を人間が再確認（実名化で重要度↑・ADR-004 escalate 継承） ②`sekkei.md` §5.6/§10 判断3 が仮名化記述のまま（ユーザーの「sekkei は触らず」既定方針に従い未修正・ADR-004 が真値） ③実名 payload の品質 eval（人手）。
- **撤去後 live smoke 済み [OBSERVED 2026-06-11]**: `npm run ai-audit -- <testGuild>` がテストサーバーで valid JSON（roles6/members4/channels4・everyoneRoleId===guildId・perms は全てフラグ名文字列・bigint 無し・M4 findings3 件・実名あり）を出力。撤去後配線を実機接地。

---

# 第3段階 — メンバーのロール付与/剥奪（M5 操作層に相乗り・ADR-005）

ai-dlc 壁打ちで 4 決定（M5 相乗り / 差分 add/remove / `Role.managed` 追加 / 危険ロール付与は `--confirm-dangerous`）。新サブシステムを作らず M5 の `desired→diff→guard→apply` に 1 change-kind を追加。

## ゲート（着地状況）

- [x] **ドメイン**: `Role.managed: boolean` 追加（display 的・engine/analysis は読まない・guard feasibility のみ）。fetch/map で discord.js `.managed` から populate（Sonnet 委譲・ripple 完了）。
- [x] **純粋コア（engine 級・100%cov）**: `desired.ts`（`members:[{id,roleIds}]` 明示サブセット・@everyone 拒否・fail-loud）/ `diff.ts`（`MemberRolesChange` 差分 + member `MissingTarget`）/ `apply-in-memory.ts`（member overlay・**存在しないロールは加えない**＝engine 不変条件を守る）/ `guard.ts`（層3: 付与/剥奪は bot 最上位 position 未満 + managed 不可 + 付与先ロール存在、層1: 危険ロール付与 danger）。operate 4 ファイル 100% lines/funcs/branches。
- [x] **CLI 無改変**: `plan`/`apply` は Change union に対し汎用 → メンバーも hard gate（infeasible 拒否 / `--confirm` / 危険は `--confirm-dangerous`）を素通り。`preview.ts` のみ member 表示を追加。
- [ ] **IO（Sonnet 委譲・進行中）**: `apply-source.ts` の `member.roles.add/remove`（差分）契約 stub テスト + `observe-member-roles.ts`（bot 自身の membership で add/remove を実接地・bounded）。
- [ ] **機械ゲート**: `npm run check` 緑（374 passed）+ operate mutation ≥90%（実行中）。
- [ ] **レビュー**: devils-advocate（必須）+ final-architect（PR 前）+ multi-perspective（安全クリティカル）+ compliance（メンバーデータ）。
- [ ] **live smoke（人手）**: 使い捨て/テストギルドで `member.roles.add/remove` を実接地（observe スクリプト）。

## 残課題（DoD 付き）

| 項目                          | 完了条件                                                                                         | 優先度 | 依存    |
| ----------------------------- | ------------------------------------------------------------------------------------------------ | ------ | ------- |
| operate mutation ≥90%         | `npm run mutation`（operate）が break 90% 以上                                                   | 高     | —       |
| apply-source 契約 + 接地      | member 書込の stub テスト緑 + observe スクリプトを実ギルドで 1 回観測（add merge / remove 冪等） | 高     | Sonnet  |
| live smoke（危険/上位ロール） | managed/上位ロール付与が infeasible で弾かれることを実ギルドで確認                               | 中     | observe |

- **member 書込 live smoke 済み [OBSERVED 2026-06-11]**: `npm run observe-member-roles` で `roles.add` マージ / `roles.remove` 剥奪を test サーバー（bot 自身の membership・throwaway role）で確認。apply-source の delta 前提が接地。初回は stale cache で false negative → force-fetch で是正。機械ゲート: operate 100%cov / mutation 95.01% / check 緑（379 passed）。多層レビュー（devils/multi-perspective/compliance）反映済（Admin-infeasible は実観測で却下）。
