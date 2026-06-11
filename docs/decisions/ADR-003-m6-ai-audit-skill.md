# ADR-003 — M6 AI 監査層（Claude Code 用リポジトリ Skill・鍵不要・仮名化・read-only）

- **ID / Date:** ADR-003 / 2026-06-11
- **Supersedes:** ADR-002（自前 Anthropic API 呼び出し案。仮名化・read-only・助言扱い・M4 findings を既知文脈に渡す方針は本 ADR が継承し、通信経路だけを差し替える）
- **Status:** Accepted（**仮名化の決定のみ ADR-004 で supersede** — 鍵不要 Skill・read-only・助言扱い・apply 人間ゲート・M4 を既知文脈に渡す、は引き続き有効。仮名化／対応表／復号 CLI／read-deny は ADR-004 で撤去）
- **Axis:** ルール（M4 の AN-\*）で落とせない**曖昧な権限リスク**の発見力を、**プライバシー（実名を LLM に出さない）**・**信頼性（ハルシネーションで誤誘導しない・read-only）**・**運用コスト（別課金枠の API 鍵を要さない）**を壊さず足す。For: warden を Claude Code で運用するサーバー管理者（最終判断は人間）。
- **Decision:** M6 を **warden 自前の LLM 呼び出し（ADR-002）から、Claude Code 用のリポジトリ依存 Skill へ転換**する。LLM は **Claude Code 本体**が務め、warden は鍵もネットワーク送信も持たない。フローは純粋コア + 2 つのローカル CLI + Skill で構成する:
  1. `npm run ai-audit -- <guildId>` … 実 guild を読み（既存 fetch 層）→ `analyzeGuild(guild,{complete:true})` で M4 findings を得る → **仮名化**（ユーザー id・表示名・ロール/チャンネル名を安定仮名 `Member_1`/`Role_1`/`Channel_1`（kind 別連番）に置換、権限ビット名は実物のまま）→ **実名↔仮名の対応表をローカルの gitignore 済みファイル（`reports/ai-audit-mapping.json`）に書き出す**（LLM コンテキストには載せない）→ **仮名化済みの監査プロンプト**（仮名構造グラフ + M4 既知 findings）を標準出力に出す。
  2. **Claude Code（Skill 経由）がその仮名プロンプトを読んで監査**し、`{title, severity, 根拠の仮名 id[], rationale, 確認手順}` の構造化所見を**仮名のまま**出す。LLM は仮名しか見ない。
  3. `npm run ai-audit-restore -- <aiFindingsFile> [mappingFile]`（`mappingFile` 既定 `reports/ai-audit-mapping.json`）… ローカル対応表で LLM の仮名所見を**実名に復号**して stdout へ（人間が読む最終ビュー。復号は LLM の外＝ローカルステップ）。
  - **apply は常に人間ゲート**。Skill は監査と所見提示までで止まり、**`apply --confirm` を自動実行しない**（不可逆な Discord 書き込みは ADR-001 の plan→apply 人間ゲートを必ず通す）。
- **Context / problem:** sekkei §5.6 / §10 判断3 / 第4段階（**任意**）。M4 の網羅外の曖昧リスク（複数ロールの権限蓄積・組織構造に合わない例外ロール等）。ユーザーが「鍵を張る必要すらない／このリポジトリ依存の Skill を作れば Discord サーバー管理を AI が担える」と転換 → 別課金枠の API 鍵が不要になり、運用が Claude Code の中で完結する。**ZDR の議論（ADR-002）は不要化**（warden 自身が外部送信しないため）。仮名化の不変条件は据え置き。
- **Options considered（決定別）:**
  1. 通信経路 / LLM 主体: A) warden が `@anthropic-ai/sdk` で自前呼び出し（ADR-002・鍵必要）/ **B) Claude Code 用リポジトリ Skill・鍵不要**（採用）/ C) 両対応 DI
  2. 仮名対応表の置き場: A) メモリのみ（揮発）/ **B) ローカルの gitignore 済みファイル**（採用・restore を別プロセスにでき、対応表を LLM ペイロードから構造的に分離できる）
  3. 復号（実名化）の主体: **A) ローカル CLI（LLM の外）**（採用）/ B) LLM に対応表を渡して復号させる（却下＝実名が LLM に漏れる）
  4. apply 連携: **A) 監査までで停止・apply は人間ゲート**（採用）/ B) Skill が apply まで自動実行（却下＝不可逆書き込みの無人実行は禁止）
- **Why this one:** 鍵不要で別課金枠を作らずに済み、運用が Claude Code 内で閉じる（ユーザーの転換意図に一致）。**仮名化済みペイロード（serialize 出力）に実 id/実名を含めない**ことは純粋コアの property + mutation で**機械的に保証**する（=「LLM に渡すデータには実名が無い」は構造的に真）。一方で**「LLM が対応表ファイルを読まない／apply を自動実行しない」はコードでは強制されず、Skill 文面の規律 + read-only 設計の可逆性に依存する**（多層レビューで指摘・§Known-limitations 参照）。復号を別 CLI（LLM 外）に置くのは privacy-critical の核心。apply 人間ゲートは ADR-001 の安全モデル（不可逆書き込みは plan→apply + `--confirm`）を継承。
- **Trade-offs:** Claude Code 前提（headless/cron では Skill 起動経路が要確認）。LLM は非決定的 → 品質は人手 eval。**仮名化の正しさが依然 privacy-critical**（漏れると実名露出）→ 純粋コアに property + mutation を課す。**仮名化は LLM へ渡すペイロードを守るだけで、構造（誰がどのロール・権限・階層を持つか）による再識別は防げない**（少人数・特徴的権限分布の guild では、サーバーを知る人間が構造から個人を推定しうる）→ 対象は**低機微・有人ローカル運用**を想定。仮名は **1 回の run 内で安定**（番号は fetch の roles/members 順に依存するため run 間の不変は非保証）。仮名対応表ファイルの保持・後始末は運用責任。
- **Reversibility:** easy（read-only・Discord へ書き込み無し。Skill / CLI とも削除で原状回復）。
- **Touch-files:**
  - `src/ai-audit/pseudonymize.ts`・`serialize.ts`（**純粋・engine 級**: 100%cov + mutation。**privacy 不変条件: 仮名化後ペイロード（serialize 出力）に実 id / 実名を一切含めない**を property + mutation で保証。仮名は安定・衝突なし・全単射）
  - `src/cli/ai-audit.ts`（IO: guild 読み → M4 → 仮名化 → 対応表をローカル gitignore 済みファイルへ → 仮名プロンプトを stdout。coverage 除外 + smoke）
  - `src/cli/ai-audit-restore.ts`（IO: 対応表 + 仮名 findings → 実名 findings をローカルへ。coverage 除外 + smoke）
  - `.claude/skills/<name>/SKILL.md`（**layer-3・英語**。ai-audit → 監査 → restore を統括。**apply 自動実行禁止**を明記）
  - `package.json`（`ai-audit` / `ai-audit-restore` scripts）/ `.gitignore`（対応表ファイル）/ `vitest.config.ts`・`stryker.config.json`・eslint `no-restricted-imports`（`src/ai-audit/**` を engine 級ゲートに追加）
- **Coupled-with:** M4（`analyzeGuild` の findings を既知文脈に使う）/ ADR-001（apply の人間ゲートを継承）。
- **Revisit when:** ハルシネーションが実用上問題になれば敵対的検証パスを追加 / headless・cron で Skill を回す要望時（起動経路）/ 仮名対応表の暗号化・自動失効が要るとき / 自前 API 呼び出し（ADR-002）に戻す要望が出たとき。

## Known limitations（多層レビューで接地・2026-06-11）

- **「LLM が対応表を読まない」は deny ルールで code-enforced**（多層レビュー指摘 → ユーザー選択で採用）: `.claude/settings.json`（**tracked・repo に同梱**）に `Read(reports/ai-audit-mapping.json)` の `deny` を置き、Claude の Read ツールで対応表を開けないようにした。restore CLI は子プロセス（`fs.readFileSync`）で読むため影響なし。注: deny の完全な実機検証は新規セッションで要確認（設定はセッション開始時ロード）。SKILL.md の禁止文 + read-only の可逆性は引き続き多層防御。
- **「Skill が apply を自動実行しない」はコード強制でない**: ただし不可逆書き込みは M5 の**コードゲート**（dry 既定・`--confirm`・危険は `--confirm-dangerous`）を必ず通る＝Skill が無断で破壊変更を完了することはコード側で防がれる。プロジェクト全体で `Bash(npm run apply*)` を deny する案は M5 の正規運用（Claude 駆動の apply）と衝突するため**ユーザー判断で不採用**。
- **構造による再識別**: 仮名化は LLM ペイロードのみを守る（Trade-offs 参照）。
- **`resolve()` fail-loud**: finding が graph 外の id を引くと監査全体が停止する（現 M4 detector では到達しない。privacy 安全側＝実 id を漏らさず停止）。将来 detector が外部 id を載せるなら「nameless 仮名へ intern して所見は残す」案を検討。
- **stdout/stderr の取り扱い**: 仮名ペイロード（stdout）も構造を含む＝CI ログ等への残留に注意。restore 出力（実名）は `reports/` 配下に保存し gitignore 範囲に留める運用ガイドを README/SKILL に記載。

## Judge verdicts (append-only)

- [2026-06-11] **multi-perspective-reviewer**: 総合 B+（合格・軽微修正）。純粋コアの責務分割・privacy 不変条件テスト・M4/M5 一貫性は高水準。Must: ADR の仮名形式/引数順の誤記（→ 修正済）・`MAPPING_PATH` を cwd 基準へ統一（→ 修正済）。Should: `AiFinding.severity` の型・テスト重複・`disable-model-invocation`。
- [2026-06-11] **devils-advocate**: コアの全単射・決定論・longest-first 置換は堅牢（攻撃失敗）。最大の指摘＝「機械的に保証/二重で担保」は誇大（mapping 読取・apply 自動実行を止めるコードが無い）→ ADR 文言を是正（本 ADR で対応）+ deny ルール案を提示。restore の realName 内仮名トークン二重置換（→ 単一パス置換に修正済）。
- [2026-06-11] **compliance-judge**（合否は出さない・人間判断用フラグ）: `reports/` の gitignore 実効を `git check-ignore` で確認（→ 確認済・mapping は ignore・reports/ に追跡ファイル無し）。対応表の保持/削除手順を要文書化（→ README/SKILL に追記）。GUILD_MEMBERS 特権インテントでのメンバーリスト・ローカル永続化と Discord Developer Policy の整合は**人間が現行版で要確認**（escalate）。discord.js 例外にトークン混入の可能性は要確認（低）。

## Status history (append-only)

- [2026-06-11] Proposed by Claude（ai-dlc 壁打ち・ADR-002 を supersede する再設計）
- [2026-06-11] Accepted — ユーザーが「鍵不要・リポジトリ依存 Skill」「仮名化してから見せる（対応表は LLM 外）」「apply は人間ゲート」を選択
