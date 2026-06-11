# ADR-005 — 第3段階: メンバーのロール付与/剥奪（M5 操作層に相乗り）

- **ID / Date:** ADR-005 / 2026-06-11
- **Status:** Accepted
- **Axis:** メンバーのロール所属を、**危険な昇格を事前に弾きつつ差分プレビュー付きで安全に**変更できるようにする。For: 自分の Discord サーバーを warden で管理する運用者。
- **Decision:** 第3段階（動的操作のうち**ロール付与/剥奪**）を、**M5 操作層（ADR-001）に相乗り**で実装する。新サブシステムは作らず、既存の `desired → diff → guard → apply` に 1 つの change-kind を足す:
  1. **desired 表現（M5 に相乗り）**: 既存 desired ファイルに `members: [{ id, roleIds: [...] }]` を追加。**明示サブセット**（列挙したメンバーのみ管理）・各メンバーの `roleIds` は**desired な絶対集合**（`@everyone` は含めない）。同じ `plan`→`apply` で構造 + メンバーを一括記述。
  2. **書込セマンティクス＝差分 add/remove**: `member.roles.add()/remove()` で desired との**差分だけ**書く（冪等・managed/booster ロールに触れない）。role/overwrite の絶対値書込（`setPermissions`/`edit`）とは異なるが、メンバーは managed 制約があるため delta が正。
  3. **`Role.managed` をドメインに追加**: `Role` に `managed: boolean` を足し `fetch/map.ts` で populate。bot/integration/booster ロールの付与/剥奪を feasibility で事前に infeasible にできる。**display 的追加＝engine/analysis は読まない**（純粋性不変）。
  4. **危険ロール付与は `--confirm-dangerous` 必須**: 危険権限（`DANGEROUS`）を持つロールの付与＝guard 層1 の danger warning + `requiresTwoStepConfirm`（M5 と一貫）。層2 anomaly-delta（AN-ESCALATION 等）も併用。Administrator ロール付与は特に厳格。
  - **gate は M5 と同じ**: dry 既定・`--confirm` で書込・`infeasible` 非空は拒否・危険は `--confirm-dangerous`・停止 + 再 plan（ロールバック無し）。
- **Options considered（決定別・いずれも推奨を採用）:**
  1. 構造: **A) M5 に相乗り**（採用）/ B) 別コマンド `plan-members`/`apply-members`（二重メンテ・M5 と乖離）
  2. 書込: **A) 差分 add/remove**（採用・冪等・managed 回避）/ B) 絶対値 `roles.set`（managed を含めないと Discord 拒否＝footgun）
  3. ドメイン: **A) `Role.managed` 追加**（採用・feasibility 正確化）/ B) 足さず apply エラー停止任せ（事前に弾けない）
  4. 危険ゲート: **A) `--confirm-dangerous` 必須**（採用・M5 一貫）/ B) 警告のみ
- **Why this one:** M5 の純粋コア + 3 層 guard + gate をそのまま再利用でき DRY。差分 add/remove は冪等かつ managed footgun を回避。`managed` フラグで「付与できないロール」を事前 infeasible にでき、stop-on-failure 任せより安全。危険ゲートは M5 との一貫性。
- **Trade-offs:** desired ファイルが構造 + メンバーで肥大化しうる（許容・1 ファイルで全体像の利点が上回る）。member 書込は絶対値でない（delta）が、上記理由で member には delta が正。`@everyone`（id===guild.id）は roleIds に含めず diff で無視。booster/managed ロールの付与/剥奪は infeasible。member 依存のため `GUILD_MEMBERS` インテント必須（guard の既存 precondition）。**ロール剥奪は再付与で戻せるが、間に対象者がアクセスを失う＝実害**（depth full 扱いの理由）。
- **Reversibility:** medium（read-only ではない・Discord へ書く。剥奪→再付与で論理的には戻せるが対象者に一時的影響）。
- **Touch-files:**
  - `src/domain/types.ts`（`Role.managed: boolean`）/ `src/fetch/map.ts`（populate・契約テスト更新）
  - `src/operate/desired.ts`（`members` パース・fail-loud）/ `diff.ts`（`MemberRolesChange` + member `MissingTarget`）/ `apply-in-memory.ts`（member overlay）/ `guard.ts`（層3: 付与は role.position < bot 最上位 / managed 付与剥奪不可、層1: 危険ロール付与）— **engine 級（100%cov + mutation）**
  - `src/fetch/apply-source.ts`（`member.roles.add/remove` 書込）— 契約 stub + live smoke
  - `src/cli/preview.ts`（member 変更の表示）/ `apply.ts`・`plan.ts`（相乗りのため最小変更）
  - 観測スクリプト（`member.roles.add/remove` の挙動を実サーバーで接地＝M5 と同方針）
- **Coupled-with:** M5（ADR-001 の desired/diff/guard/apply・gate を拡張）/ M4（anomaly-delta で昇格検出）。
- **Revisit when:** メンバーの nickname / timeout 等ロール以外の動的操作要望時 / コマンド権限書込（OAuth2・別途範囲外）。

## Known limitations（多層レビューで接地・2026-06-11）

- **Admin ロール付与を infeasible にしない（意図的）**: レビュー 2 体が「bot が Administrator を持たないなら Admin ロール付与を infeasible にせよ」と指摘したが**不採用**。warden の実観測接地（`analyze.ts:93-97`「ロール _付与_ は『自分が持たない権限は渡せない』ルールを適用しない＝ManageRoles bot は自分の最上位未満なら Admin ロールでも付与できる」）と矛盾し、**実行可能な操作を infeasible にしてしまう**ため。Admin/危険ロール付与は層1 danger → `--confirm-dangerous` 必須で正しく扱う（事前停止でなく二段階確認）。＝全会一致の相関盲点を実観測で却下。
- **bot の `ManageRoles` 保持を事前チェックしない**: bot が ManageRoles を欠くと member 書込が実行時に失敗 → stop-on-failure。M5 の role/overwrite 編集も同様に bot 能力不足は事前チェックせず stop-on-failure に委ねる設計なので**一貫**（pre-flight 全チェックは将来の M5+ 横断改善）。
- **owner のロール剥奪**: Discord owner はロール階層から免除され bot が剥奪できない可能性。現状 feasibility 特例なし → 実行時失敗で stop。**未観測のため infeasible ルールを足さず**（思い込みを encode しない＝接地原則）、live smoke で確認すべき既知事項。
- **組み合わせ昇格**: 層1 は付与ロール単体の危険ビット、層2 anomaly-delta は member 全体を見るが M4 検出器（AN-\*）の形に乗る昇格のみ。両者に乗らない「複数中権限の累積」は未カバー（guard 自身が「total safety net でない」と明記）。
- **変更ログ**: warden 側に who/when/what の永続ログは無い。記録は Discord サーバー監査ログの `reason`（member は `warden: member role apply (ADR-005)` に分離済み）のみで、bot token 単位・保持上限 ~90 日。組織的説明責任が要るなら別途ログ機構（将来）。
- **GUILD_MEMBERS 特権インテント（escalate 継承）**: ADR-003/004 の compliance escalate（特権インテントでのメンバー名簿取得・利用と Discord Developer Policy の整合）を継承し、**書込で機微度が上がるため重要度↑**。人間が現行版ポリシーで要確認（合否でなくフラグ）。
- **managed ロールは剥奪対象から除外（diff 段階で実装）**: member が持つ managed/booster ロールを desired が省略しても削除しない（@everyone と同様の暗黙・管理外扱い）。明示的な managed 付与のみ guard が infeasible で弾く。
- **member 書込は add→remove の逐次 PATCH**: 同一 member に add+remove が同時に要る場合 2 回 PATCH（低頻度・レート上は許容）。add 成功・remove 失敗は stop-on-failure → 再 plan で収束（冪等）。

## Judge verdicts (append-only)

- [2026-06-11] **devils-advocate**: 条件付き採用（差し戻し無し）。delta 採用・存在フィルタ・自己昇格1ステップ制限・`>=botHighest` 境界は堅い（攻撃失敗）。指摘のうち managed 剥奪除外（→ diff で対応済）・REASON 分離（→ 対応済）・footer 未接地明記（→ 対応済）を採用。Admin-infeasible は実観測と矛盾のため不採用（上記）。bot-ManageRoles / owner-immunity は known limitation として記録。
- [2026-06-11] **multi-perspective-reviewer**（総合 B+）: 構造/命名/意図整合は A。Must の「Admin-infeasible」は devils と同じ相関盲点で不採用（実観測接地）。Should の REASON コメント・add/remove 逐次の注記は対応済。preview の name 表示は M5 と同じく id 表示で一貫（display は将来）。
- [2026-06-11] **compliance-judge**（合否なし・人間判断フラグ）: desired ファイルの member id は personal data → `.gitignore` に `*.desired.json` 追加済 + ADR 記載。変更ログ不在・GUILD_MEMBERS escalate・REASON 可読性を known limitation に記録。新規依存なし・トークン漏洩なしを確認。

## Status history (append-only)

- [2026-06-11] Proposed & Accepted — ユーザーが ai-dlc 壁打ちで 4 決定（M5 相乗り / 差分 add/remove / `Role.managed` 追加 / 危険は `--confirm-dangerous`）を選択。実装は M5 同様メインセッション統括 + Sonnet 委譲（auto-dev でなく main-orchestrate＝ユーザーの作業スタイル）。
- [2026-06-11] 多層レビュー（devils-advocate / multi-perspective / compliance）反映 — managed 剥奪除外・REASON 分離・footer 未接地・`.gitignore` を着地。Admin-infeasible は実観測接地で却下。
- [2026-06-11] **member 書込を実観測で接地 [OBSERVED]** — `scripts/observe-member-roles.ts`（bot 自身の membership で `roles.add` がマージ・`roles.remove` が剥奪することを test サーバーで確認）。apply-source の delta 前提が接地。初回観測は stale cache で false negative → `members.fetch({force:true})` で再観測し確定（観測スクリプトのキャッシュ罠を是正）。機械ゲート: operate 100%cov / mutation 95.01% / check 緑。
