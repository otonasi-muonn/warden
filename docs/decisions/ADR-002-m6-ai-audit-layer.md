# ADR-002 — M6 AI 監査層（曖昧リスクの LLM 発見・read-only）

- **ID / Date:** ADR-002 / 2026-06-11
- **Status:** Superseded-by ADR-003（通信経路を「warden 自前の Anthropic API 呼び出し・鍵必要」→「Claude Code 用リポジトリ Skill・鍵不要」に変更。仮名化と read-only・助言扱いは ADR-003 が継承）
- **Axis:** ルール（M4 の AN-\*）で落とせない**曖昧な権限リスク**の発見力を、**プライバシー（仮名化・ZDR）**と**信頼性（ハルシネーションで誤誘導しない）**を壊さず足す。For: サーバー管理者（最終判断は人間）。
- **Decision:** M6 = **仮名化した構造グラフ全体**（全ロール・権限ビット・階層・全上書き・全メンバーのロール保有関係。ユーザー id・表示名・ロール/チャンネル名は安定仮名 `Member_A1`/`Role_X`/`Channel_Y` に置換、権限ビット名は実物のまま）+ **M4 の確定 findings を「既知」文脈**として、**Anthropic API（Opus 4.8・ZDR）**へ**単一呼び出し**（adaptive thinking）。**構造化出力**（`output_config.format`）で `{title, severity, 根拠の仮名 id[], rationale, 確認手順}` を強制し、ローカル対応表で**実名復号**して提示。LLM 出力は**助言**（確定でない）。
- **Context / problem:** sekkei §5.6 / §10 判断3 / 第4段階（**任意**）。M4 の網羅外の曖昧リスク（複数ロールの権限蓄積・組織構造に合わない例外ロール等）。read-only。warden は TS → `@anthropic-ai/sdk`。**ZDR は Opus 4.8 で可・Fable 5 は不可**（claude-api 接地）。
- **Options considered（決定別）:**
  1. 通信経路: **A) Anthropic API + ZDR（Opus 4.8）**（採用）/ B) ローカルモデル / C) 両対応 DI
  2. M4 連携: **A) 確定 findings を既知文脈として渡す**（採用）/ B) 渡さない（純粋発見）
  3. 出力/信頼: **A) 構造化 + 証拠引用 + 助言扱い**（採用）/ B) +敵対的検証パス / C) 自由文
- **Why this one:** ZDR API は sekkei「データを絞るのでなく経路を絞る+実名のみ仮名化」に一致し最高品質（Fable 5 は ZDR 不可ゆえ Opus 4.8）。M4 findings を既知として渡すと LLM が**補完（曖昧リスク）に集中**でき M6 の存在意義に直結（入力グラフ自体は絞らない＝判断3 と両立）。構造化+仮名 id 引用で**人が実名復号して検証**でき、助言扱いで誤誘導を防ぐ。敵対的検証は今回見送り（コスト/レイテンシ・助言扱いで十分・将来 ADR で追加可）。
- **Trade-offs:** API キー + 組織の **ZDR 設定**が前提（未設定なら本番送信保留）。**仮名化の正しさが privacy-critical**（漏れると実名露出）。LLM は非決定的 → 品質は人手 eval。
- **Reversibility:** easy（read-only・Discord へ書き込み無し）。
- **Touch-files:** `src/ai-audit/pseudonymize.ts`・`serialize.ts`・`parse.ts`（**純粋・engine 級**：100%cov + mutation。**privacy 不変条件: 送信ペイロードに実 id/実名を一切含めない**を property + mutation で保証。仮名対応表はメモリのみ・永続化しない）/ `src/ai-audit/client.ts`（IO・`@anthropic-ai/sdk`・stub + 人手 eval）/ `src/cli/ai-audit.ts` / `package.json`。
- **Coupled-with:** M4（`analyzeGuild` の findings を入力に使う）。
- **Revisit when:** ハルシネーションが実用上問題になれば敵対的検証パスを追加 / ローカルモデル要望時 / ZDR が組織で使えない場合の方針。

## Judge verdicts (append-only)

- （ビルド後にレビュー陣が追記）

## Status history (append-only)

- [2026-06-11] Proposed by Claude（ai-dlc 壁打ち）
- [2026-06-11] Accepted — ユーザーが 3 決定を選択（ZDR API(Opus 4.8) / M4 findings を渡す / 構造化+証拠+助言）
- [2026-06-11] Superseded by ADR-003 — ユーザーが「鍵を張る必要すらない／このリポジトリ依存の Skill を作れば AI がサーバー管理を担える」と方針転換。通信経路を warden 自前の API 呼び出し（別課金枠・鍵必要）から Claude Code 用リポジトリ Skill（鍵不要・LLM は Claude Code 本体）へ変更。仮名化（実名を LLM コンテキストに出さない）・read-only・助言扱い・M4 findings を既知文脈に渡す方針は ADR-003 が継承。
