# 異常解析層 確定仕様 (Anomaly Analysis — Frozen Spec)

> 設計書 `docs/sekkei.md` §5.4（決定論的ローカル異常検出）の確定仕様。ドメイン `Guild` を入力に、
> 権限の異常を**ローカル・確定的・外部送信なし**で検出する。各規則に ID・severity・接地ラベルを付す。
>
> **接地ラベル**: `[OFFICIAL]` 公式ドキュメント明記 / `[OFFICIAL*]` 公式だが要約ソースの誤りを排して確定 /
> `[DESIGN]` 設計書由来・実挙動で要確認（保守側に倒す）。

## 出典 (Sources)

- **Tier 1**: Discord Developer Docs — Permissions <https://docs.discord.com/developers/topics/permissions>
- **Tier 2**: Discord Support — Roles and Permissions
  <https://support.discord.com/hc/en-us/articles/214836687-Discord-Roles-and-Permissions>
  （取得 2026-06-04）

## 0. `ManageRoles` の二重スコープ（最初に凍結）`[OFFICIAL*]`

`ManageRoles`（bit `1<<28`）は **2 つの別スコープ**で現れる:

- **ギルドレベル「ロールの管理」**: ロールの作成/編集/**メンバーへの付与**。
- **チャンネル上書き「権限の管理 (Manage Permissions)」**: _その Ch の上書きを編集する権利_。

チャンネルで「権限の管理」を deny しても **ギルドの付与能力は消えない**（封じるには全 Ch で個別 deny が必要）。
→ この二重性が下の **分割基準**と **昇格の入力計算**の両方を規定する（混同すると偽陰性）。
※ 要約ソースは「ManageRoles は上書きに現れない」と誤記したが、実際は「Manage Permissions」として現れる（＝同一 bit）。

## 1. 危険権限の分割（AN-OVERBROAD 用）`[OFFICIAL*]`

**分割基準**: 「上書きに現れるか」ではなく「**ギルド付与の危険効果をチャンネル上書きで打ち消せるか**」。

- **`GUILD_SCOPED_DANGEROUS`（打ち消せない＝常時アクティブ・高 severity）**:
  `Administrator`, `ManageGuild`, `ManageRoles`(※二重スコープ・付与能力は打ち消せない), `BanMembers`, `KickMembers`,
  `ModerateMembers`, `ManageNicknames`, `ManageGuildExpressions`, `ManageEvents`, `ViewAuditLog`。
- **`CHANNEL_OVERRIDABLE_DANGEROUS`（個別 deny されうる＝潜在・中 severity）**:
  `ManageChannels`, `ManageWebhooks`, `ManageMessages`, `ManageThreads`, `MentionEveryone`。

> 注: 要約ソースは `MentionEveryone` を guild-only と誤記したが、実際はチャンネル上書きで deny 可 → CHANNEL_OVERRIDABLE。

## 2. ロール付与の規則（AN-ESCALATION 用）

- **付与上限＝付与者の最上位ロール position** `[OFFICIAL]`: メンバーは複数ロールを持てるため、
  **最上位ロールの position より下のロールを全て付与できる**（ManageRoles を与えたロールの position ではない）。
  → `AN-ESCALATION` は **member-aware**（各メンバーの最上位 position 基準）。proxy で判定すると偽陰性。
- **昇格の入力はギルドレベル権限** `[OFFICIAL*]`: 「ManageRoles を保有するか」は**上書き非適用のギルドレベル**で判定する
  （channel deny は別スコープで付与能力を消さない＝§0）。→ エンジン `computeGuildPermissions` を使う。
- **付与可能なロールの権限に制約なし — 実観測で確定 `[OBSERVED 2026-06-04]`**: **ManageRoles のみのメンバーは、
  自分の最上位 position より下のロールを、そのロールの権限に関係なく付与できる**（Administrator 入りロールを含む）。
  → 到達する危険ロールは Administrator も含め**すべて実在の昇格経路＝HIGH**。
  - **編集 vs 付与の非対称（混同するな）**: ロール**編集**は「自分が持たない権限は足せない」が、ロール**付与**は
    その制約が効かない（既存ロールはその権限ごと付与できる）。当初「持たない権限は渡せない＝Admin 付与も不可」と
    推測したが、**観測が逆を示した**（＝出た結果が真値）。
  - 含意: **ManageRoles は実質 Administrator 相当の危険度**。将来 M5（操作層）で「権限付与」を実装する際、
    warden 自身が同じ自己昇格を起こさない設計が要る。

## 3. 検出規則（規則 ID）

| ID                    | 検出                                                                                                                                   | severity                         | 必要データ                     | 接地                              |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------ | --------------------------------- |
| `AN-OVERBROAD`        | `@everyone`（完全時は全員保持ロールも）が危険権限を付与                                                                                | guild-scoped=高 / overridable=中 | @everyone は常時               | `[OFFICIAL*]`                     |
| `AN-ESCALATION`       | ギルドレベルで `ManageRoles`(or Admin) を持つメンバーが、最上位 position 未満の危険ロール（本人未保有）を付与し昇格できる _capability_ | 高（Admin 到達も実経路）         | 完全必須・member-aware         | `[OFFICIAL]`位置/`[OBSERVED]`付与 |
| `AN-ORPHAN-OVERWRITE` | 上書き対象 id が存在しないロール/退出メンバー                                                                                          | 低(hygiene)                      | role は任意・member は完全必須 | `[OFFICIAL]`                      |
| `AN-DEAD-ROLE`        | メンバー 0 人なのに危険権限を持つロール（潜在ハザード＋ドリフト兆候）                                                                  | 低(latent)                       | 完全必須                       | `[DESIGN]`                        |

### 実挙動の接地（live smoke 2026-06-04）

実テストサーバーで `npm run audit` を実行し検出を確認:

- `AN-ESCALATION`（member-aware）/ `AN-OVERBROAD`（実 @everyone の `MentionEveryone`）/ `AN-DEAD-ROLE` は**実データで正しく発火**。
- **`AN-ORPHAN-OVERWRITE`(role) は実際には発生しない**: **Discord はロール削除時にそのロールのチャンネル上書きを自動削除する**
  （観測で確認）。→ 実用上の孤児は**退出メンバーの上書き**（こちらは残存する）。検出器は両対応のままだが、role 孤児は防御的扱い。
- `AN-ESCALATION` の付与可否は **実観測で確定 `[OBSERVED 2026-06-04]`**: ManageRoles のみのメンバーが、
  自分の最上位より下の **Administrator 入りロールを付与できた**（サブ垢経路で確認）。→ Administrator 到達も含め **HIGH** に確定。
- **bot 単独接地は不可**（別事実・記録のみ）: bot は自分の**最上位＝managed ロール**を Administrator 持ちでも**編集できない**
  （`Missing Permissions`。admin はロール階層を bypass しない）。これは**ロール編集**の話で、上の**ロール付与**とは別挙動。

## 4. 完全性コントラクト

`analyzeGuild(guild, { complete })`。`complete=false`（部分スナップショット）時は**メンバー依存検出器**
（`AN-ESCALATION` / `AN-ORPHAN`の member 対象 / `AN-DEAD-ROLE` / `AN-OVERBROAD`の全員保持ロール部分）を
**実行せず明示スキップ**（結果に `skipped` を残す。黙って空にしない＝fail-safe）。
@everyone 部分と role 対象 orphan は部分でも安全。

## 5. 凍結ステータス

- `[OFFICIAL]`/`[OFFICIAL*]`（二重スコープ・分割・位置上限）は凍結。
- **付与可能性は `[OBSERVED 2026-06-04]` で確定**: ManageRoles のみで下位の Admin ロールを付与可 → Administrator 到達も HIGH。
  「編集と付与で権限ガードが非対称」を確定知見として並記。
- `[DESIGN]`（dead-role の価値付け）は暫定（実用上は退出メンバー孤児が主、§3 注参照）。
