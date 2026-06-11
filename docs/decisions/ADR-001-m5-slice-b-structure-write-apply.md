# ADR-001 — M5 Slice B: 構造変更の実書き込み（apply）

- **ID / Date:** ADR-001 / 2026-06-11
- **Status:** Accepted
- **Axis:** 権限を「プレビュー」から**安全に実行**へ。For: 手元のローカル環境で操作する Discord サーバー管理者。
- **Decision:** M5 Slice B は、構造変更（ロール権限ビット・チャンネル上書き）を **bot トークン**で実 Discord に適用する。書き込みの絶対値は Slice A の `apply-in-memory` が出す **desired Guild** から取り（change list は対象特定のみ）、新規 IO アダプタ `src/fetch/apply-source.ts` が discord.js の `role.setPermissions` / `channel.permissionOverwrites.edit` を呼ぶ。下記 4 点を確定。
- **Context / problem:** read-only アドバイザから実際に権限を**変更**するツールへの一線。書き込みは不可逆で全メンバーのアクセスに即影響（depth: **full**）。OAuth2 は不要（構造書き込みは bot token で可。OAuth2 はコマンド権限書き込み専用で別途延期）。
- **Options considered（決定別）:**
  1. 確認 UX: **A) plan→apply 2 コマンド + `--confirm`**（採用）/ B) 対話プロンプト / C) dry 既定 + `--apply`
  2. 失敗回復: **A) 停止 + 再 plan**（採用・diff/desired が冪等）/ B) ロールバック試行
  3. 検証: **A) stub client 契約テスト + 使い捨てギルド live smoke**（採用）/ B) live 中心 / C) stub のみ
  4. 実装体制: **A) メイン統括（Slice A 流・採用）**/ B) auto-dev-pipeline 自走
- **Why this one:** 安全側・冪等・接地・制御を最優先。`apply` は **hard gate**＝guard の `infeasible` 非空なら書かずに拒否、`requiresTwoStepConfirm` の危険変更は明示の追加 ack なしには書かない。停止+再 plan は Discord にトランザクションが無く巻き戻し自体が失敗しうるため最も安全。stub+live smoke は既存 IO 較正（契約 + smoke）に一致。full 深度の不可逆コアは主導権を握れるメイン統括が適する（ユーザー明示選択＝ai-dlc 標準ハンドオフを上書き）。
- **Trade-offs:** 2 コマンドは一手間。自動ロールバック無し（手動 or 再 plan）。live smoke は token + 使い捨てギルドが要り CI 不可（決定論部分は stub で担保）。
- **Reversibility:** hard（実 Discord 書き込み）。→ dry-run 既定・hard gate・二段階確認で多層防御。
- **Touch-files:** `src/fetch/apply-source.ts`（新・IO）/ `src/cli/apply.ts`（新・dry-run 既定 + `--confirm`）/ `src/operate/**`（再利用・無改変）/ `package.json`（`apply` script）。純粋層は engine 級維持、IO は契約/stub + live smoke。
- **Coupled-with:** Slice A（apply-in-memory / diff / guard）の上に乗る。none（独立に着地可）。
- **Revisit when:** コマンド権限の書き込み（OAuth2）着手時 / メンバーのロール付与・剥奪（sekkei 第3段階）着手時。

## Judge verdicts (append-only)

- [2026-06-11] final-architect: **A（PR 可）** — 境界・書き込み安全・ADR 整合に必須修正なし。ゲート順序 / 副作用隔離（discord.js は apply-source のみ・operate 無改変）/ plan.ts リファクタの挙動保存を確認。
- [2026-06-11] devils-advocate: **条件付き採用** — コアロジック（ゲート順序・同一 snapshot 由来・絶対値書き込み）は健全。下記 Known limitations を live-smoke 前提とする条件付き。

## Known limitations — live-smoke ゲート（本番 `--confirm` 前に要接地）

- **(1a) overwrite の `null` クリア挙動 [OBSERVED 2026-06-11 — 解決]**: `permissionOverwrites.edit(target, { Perm: null })` が実 Discord で**ビットを中立化（消す）**ことを使い捨てチャンネルで観測確認（`scripts/observe-overwrite-clear.ts`: `edit({ViewChannel:true})`→allow=true → `edit({ViewChannel:null})`→allow=**false**）。Tier2 discordjs.guide が正・Tier3 異説は誤り。`apply-source` の絶対値書き込みの前提どおり＝**本番 `--confirm` の核心ゲートは接地済み**。残: `role.setPermissions` 絶対値 / @everyone ギルドロール / 部分失敗の中間状態（下記）。
- **(1b) @everyone への書き込み**: position 0 で feasibility（role-above-bot）を素通り＝最大 blast。危険ビット追加は dangerWarning（→`--confirm-dangerous`）で gate されるが、@everyone 変更は影響範囲を人手確認。
- **(2) 部分失敗の中間状態**: stop+再 plan はロールバックしないため、依存する複数変更の途中失敗で危険な中間状態が残りうる。再 plan で残差分は見えるが、中間状態に置かれる時間は救済しない（no-rollback の宣言済みトレードオフの実コスト）。
- **(TOCTOU)** guard 評価〜実書き込みの間、および applyChanges の再 fetch と古い desired 絶対値の間に競合窓がある（Discord に楽観ロック無し）。同時編集環境では `apply` を単独運用。

## Status history (append-only)

- [2026-06-11] Proposed by Claude（ai-dlc 壁打ち）
- [2026-06-11] Accepted — ユーザーが 4 決定を選択（plan→apply 2 コマンド / 停止+再 plan / stub+live smoke / メイン統括）
- [2026-06-11] live smoke (1) — null クリア挙動を test サーバーで実観測し接地（中立化を確認）。HIGH ゲート解消。
- [2026-06-11] live smoke (2) — `role.setPermissions` の REPLACE（絶対値）を観測接地（setPermissions([ViewChannel])→AddReactions 消失）。@everyone も同機構。apply の 2 write 原始が両方接地。残: 部分失敗の中間状態のみ。
