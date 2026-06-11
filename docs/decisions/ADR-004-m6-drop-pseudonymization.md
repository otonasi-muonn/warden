# ADR-004 — M6 から仮名化を撤去（実名で監査・齟齬と監査劣化を解消）

- **ID / Date:** ADR-004 / 2026-06-11
- **Supersedes:** ADR-003 の「仮名化」決定のみ（鍵不要の Claude Code Skill・read-only・助言扱い・apply 人間ゲート・M4 findings を既知文脈に渡す、は**継承**。変えるのは「LLM へ渡す前に仮名化する」点だけ）
- **Status:** Accepted
- **Axis:** M6 の存在意義＝「ルール（M4）で落とせない**曖昧リスク**を AI に見つけさせる」を最大化する。仮名化がこの軸を**損なって**いたため除去する。For: 自分の Discord サーバーを Claude Code で監査する運用者。
- **Decision:** M6 の**仮名化を完全に撤去**し、guild の構造（ロール/メンバー/チャンネルの**実名 + id**、権限はフラグ名）+ M4 の確定 findings を**そのまま** Claude Code に渡して監査させる。対応表・復号 CLI・read-deny ルールは不要となり削除。
- **Context / problem（なぜ ADR-003 を覆すか）:** 実装・レビュー後に運用者（ユーザー）が再考し、2 点が決定的だった:
  1. **Discord 表示名は主にハンドルネームで、単体では識別子に乏しい**（ただし権限グラフと結合すれば personal data になりうる＝US の "PII" より EU の "personal data" は広く、法域で扱いが異なる）。**自分のサーバー・有人ローカル・対象が低機微**という運用では守る対象が薄い。しかも Claude Code は既にリポジトリ全体・ターミナル出力を Anthropic に送っており、Discord のハンドルだけ仮名化するのは一貫性に欠ける（≒セキュリティ演劇）。
  2. **仮名化が監査品質と運用を両方損なう**。仮名グラフ（`Member_3` が `Role_5` を持つ）は M4 のルールが既に見ているものに近く、AI の強みは**名前の意味**を読むこと（"Muted" ロールが `#general` で発言可、`announcements` で @everyone 投稿可 等）。名前を消すと M6 が M4 に劣化する。さらに「特定ユーザーの権限がおかしい」を調べたい時、運用者の頭（実名）と AI 出力（仮名）が**噛み合わない齟齬**が出る。
- **Options considered:**
  1. **A) 仮名化を完全撤去**（採用）/ B) opt-in 化（既定=実名・`--pseudonymize` で残す）/ C) ADR-003 のまま常時仮名化
  - B の利点は「他人のサーバー監査等で privacy 経路を残せる」点だが、運用者の用途は**自分のサーバー監査**に固定されており、未使用フラグと未使用コードを抱える KISS 違反になる。必要が生じたら ADR で再導入する（Deletion First）。
- **Why this one:** 軸（曖昧リスク発見力）を最大化し、齟齬を消し、コード/設定/ドキュメントを大幅に単純化できる。privacy を捨てるのではなく、**当該運用（自分のサーバー・ハンドル名・有人ローカル・Claude Code は元々全送信）では守る対象が薄い**という接地に基づく判断。
- **Trade-offs:** **他人のサーバー監査・実名運用サーバー・監査ログの外部共有**では実名がモデル/Anthropic に渡る。これらが必要になったら opt-in 仮名化（旧 ADR-003 経路）を ADR で再導入する。M4 findings は実 id・message をそのまま含む（既に `npm run audit` で人間が見ているものと同じ）。**実名化で機微度が上がるため、ADR-003 で compliance-judge が立てた「GUILD_MEMBERS 特権インテントでのメンバー名簿取得・ローカル運用と Discord Developer Policy の整合」の escalate を継承** — 人間が現行版ポリシーで再確認すること（合否判断ではなくフラグ）。
- **Reversibility:** easy（read-only・Discord 書き込み無し）。仮名化の再導入も別 ADR で可能（撤去するコードは git 履歴 `d26bc55` に残る）。
- **Touch-files（撤去/簡素化）:**
  - 削除: `src/ai-audit/pseudonymize.ts`・`src/ai-audit/restore.ts`・`src/cli/ai-audit-restore.ts`・`.claude/settings.json`（read-deny）・`tests/ai-audit/{pseudonymize.test,pseudonymize.prop.test,restore.test}.ts`
  - 簡素化: `src/ai-audit/serialize.ts`（`serializeAuditPayload(guild, findings)` = 実名 + フラグ名 + M4 findings の読みやすい JSON。**display 整形＝engine 級でなく通常テスト**へ降格）・`src/cli/ai-audit.ts`（fetch→M4→payload を stdout のみ。対応表書き込み無し）
  - 設定: vitest 100%閾値・stryker mutate から `src/ai-audit/**` を除外（純粋だが error-prone-critical でない＝較正「性質で引く」）。eslint の discord.js 非依存ガードは維持（依然純粋）。`ai-audit-restore` script 削除。
  - SKILL/README/CLAUDE: 仮名化・対応表・復号・apply 自動禁止以外の記述を実名フローに書き換え（apply 人間ゲートは維持）。
- **Coupled-with:** M4（findings を既知文脈に使う）/ ADR-001（apply 人間ゲートを継承）。
- **Revisit when:** 他人のサーバー/実名運用/ログ外部共有の要望が出たら opt-in 仮名化を再導入。

## Status history (append-only)

- [2026-06-11] Proposed & Accepted — 実装・多層レビュー後にユーザーが「Discord 名はハンドルで別段見えてよい・仮名化は特定ユーザー調査時に齟齬を生む」と再考し、仮名化の完全撤去を選択。ADR-003 の仮名化決定のみ supersede（鍵不要 Skill・read-only・apply 人間ゲートは継続）。
