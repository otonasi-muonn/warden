# ADR-003 — M6 AI 監査層（Claude Code 用リポジトリ Skill・鍵不要・仮名化・read-only）

- **ID / Date:** ADR-003 / 2026-06-11
- **Supersedes:** ADR-002（自前 Anthropic API 呼び出し案。仮名化・read-only・助言扱い・M4 findings を既知文脈に渡す方針は本 ADR が継承し、通信経路だけを差し替える）
- **Status:** Accepted
- **Axis:** ルール（M4 の AN-\*）で落とせない**曖昧な権限リスク**の発見力を、**プライバシー（実名を LLM に出さない）**・**信頼性（ハルシネーションで誤誘導しない・read-only）**・**運用コスト（別課金枠の API 鍵を要さない）**を壊さず足す。For: warden を Claude Code で運用するサーバー管理者（最終判断は人間）。
- **Decision:** M6 を **warden 自前の LLM 呼び出し（ADR-002）から、Claude Code 用のリポジトリ依存 Skill へ転換**する。LLM は **Claude Code 本体**が務め、warden は鍵もネットワーク送信も持たない。フローは純粋コア + 2 つのローカル CLI + Skill で構成する:
  1. `npm run ai-audit -- <guildId>` … 実 guild を読み（既存 fetch 層）→ `analyzeGuild(guild,{complete:true})` で M4 findings を得る → **仮名化**（ユーザー id・表示名・ロール/チャンネル名を安定仮名 `Member_A1`/`Role_X`/`Channel_Y` に置換、権限ビット名は実物のまま）→ **実名↔仮名の対応表をローカルの gitignore 済みファイルに書き出す**（LLM コンテキストには載せない）→ **仮名化済みの監査プロンプト**（仮名構造グラフ + M4 既知 findings）を標準出力に出す。
  2. **Claude Code（Skill 経由）がその仮名プロンプトを読んで監査**し、`{title, severity, 根拠の仮名 id[], rationale, 確認手順}` の構造化所見を**仮名のまま**出す。LLM は仮名しか見ない。
  3. `npm run ai-audit-restore -- <mapping> <findings>` … ローカル対応表で**実名に復号**してローカルへ書き出す（人間が読む最終ビュー。復号は LLM の外＝ローカルステップ）。
  - **apply は常に人間ゲート**。Skill は監査と所見提示までで止まり、**`apply --confirm` を自動実行しない**（不可逆な Discord 書き込みは ADR-001 の plan→apply 人間ゲートを必ず通す）。
- **Context / problem:** sekkei §5.6 / §10 判断3 / 第4段階（**任意**）。M4 の網羅外の曖昧リスク（複数ロールの権限蓄積・組織構造に合わない例外ロール等）。ユーザーが「鍵を張る必要すらない／このリポジトリ依存の Skill を作れば Discord サーバー管理を AI が担える」と転換 → 別課金枠の API 鍵が不要になり、運用が Claude Code の中で完結する。**ZDR の議論（ADR-002）は不要化**（warden 自身が外部送信しないため）。仮名化の不変条件は据え置き。
- **Options considered（決定別）:**
  1. 通信経路 / LLM 主体: A) warden が `@anthropic-ai/sdk` で自前呼び出し（ADR-002・鍵必要）/ **B) Claude Code 用リポジトリ Skill・鍵不要**（採用）/ C) 両対応 DI
  2. 仮名対応表の置き場: A) メモリのみ（揮発）/ **B) ローカルの gitignore 済みファイル**（採用・restore を別プロセスにでき、LLM コンテキスト外を機械的に担保）
  3. 復号（実名化）の主体: **A) ローカル CLI（LLM の外）**（採用）/ B) LLM に対応表を渡して復号させる（却下＝実名が LLM に漏れる）
  4. apply 連携: **A) 監査までで停止・apply は人間ゲート**（採用）/ B) Skill が apply まで自動実行（却下＝不可逆書き込みの無人実行は禁止）
- **Why this one:** 鍵不要で別課金枠を作らずに済み、運用が Claude Code 内で閉じる（ユーザーの転換意図に一致）。**仮名対応表をローカルファイルに分離**し復号を別 CLI にすることで、「LLM は仮名しか見ない／実名↔仮名は LLM コンテキスト外」を**プロセス境界で機械的に保証**できる（メモリ揮発案より検証可能）。復号を LLM 外に置くのは privacy-critical の核心。apply 人間ゲートは ADR-001 の安全モデル（不可逆書き込みは plan→apply + `--confirm`）を Skill 運用でも崩さないため必須。
- **Trade-offs:** Claude Code 前提（headless/cron では Skill 起動経路が要確認）。LLM は非決定的 → 品質は人手 eval。**仮名化の正しさが依然 privacy-critical**（漏れると実名露出）→ 純粋コアに property + mutation を課す。Skill が apply を自動実行しない規律は **Skill の文面（layer-3 英語）と CLI の人間ゲートの二重**で担保（Skill だけに頼らない）。仮名対応表ファイルの管理（gitignore・後始末）は運用責任。
- **Reversibility:** easy（read-only・Discord へ書き込み無し。Skill / CLI とも削除で原状回復）。
- **Touch-files:**
  - `src/ai-audit/pseudonymize.ts`・`serialize.ts`（**純粋・engine 級**: 100%cov + mutation。**privacy 不変条件: 仮名化後ペイロード（serialize 出力）に実 id / 実名を一切含めない**を property + mutation で保証。仮名は安定・衝突なし・全単射）
  - `src/cli/ai-audit.ts`（IO: guild 読み → M4 → 仮名化 → 対応表をローカル gitignore 済みファイルへ → 仮名プロンプトを stdout。coverage 除外 + smoke）
  - `src/cli/ai-audit-restore.ts`（IO: 対応表 + 仮名 findings → 実名 findings をローカルへ。coverage 除外 + smoke）
  - `.claude/skills/<name>/SKILL.md`（**layer-3・英語**。ai-audit → 監査 → restore を統括。**apply 自動実行禁止**を明記）
  - `package.json`（`ai-audit` / `ai-audit-restore` scripts）/ `.gitignore`（対応表ファイル）/ `vitest.config.ts`・`stryker.config.json`・eslint `no-restricted-imports`（`src/ai-audit/**` を engine 級ゲートに追加）
- **Coupled-with:** M4（`analyzeGuild` の findings を既知文脈に使う）/ ADR-001（apply の人間ゲートを継承）。
- **Revisit when:** ハルシネーションが実用上問題になれば敵対的検証パスを追加 / headless・cron で Skill を回す要望時（起動経路）/ 仮名対応表の暗号化・自動失効が要るとき / 自前 API 呼び出し（ADR-002）に戻す要望が出たとき。

## Judge verdicts (append-only)

- （ビルド後にレビュー陣が追記）

## Status history (append-only)

- [2026-06-11] Proposed by Claude（ai-dlc 壁打ち・ADR-002 を supersede する再設計）
- [2026-06-11] Accepted — ユーザーが「鍵不要・リポジトリ依存 Skill」「仮名化してから見せる（対応表は LLM 外）」「apply は人間ゲート」を選択
