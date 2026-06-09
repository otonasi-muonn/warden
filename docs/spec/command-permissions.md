# コマンド権限 v2 確定仕様（Application Command Permissions — Frozen Spec）

> 設計書 §2 の「何ができるか」を**スラッシュ/コンテキストメニューコマンドの実行可否**まで広げる層の確定仕様。
> read-only（M3 ダッシュボードに接続）。書き込み（overwrite 編集）は範囲外（M5＋OAuth2）。
>
> **凍結ステータス: ✅ FROZEN（Gate 1 観測完了 2026-06-05）** — 解決の優先順位は公式未規定だったため、O1–O8 の
> 実サーバー観測（各 overwrite を bot 読みで裏取り）で確定した。
>
> **接地ラベル**: `[OFFICIAL]` 公式明記 / `[OFFICIAL*]` 公式だが類推/要約由来 / `[OBSERVED]` 実サーバー観測で確定。

## 出典 (Sources)

- **Tier 1**: Discord Developer Docs — Application Commands <https://docs.discord.com/developers/interactions/application-commands>
- **Tier 2**: discord.js `ApplicationCommandPermissionsManager`（`fetch()` は bot token・`set/add/remove` は OAuth2）
- **取得 / 観測 2026-06-05**（テストサーバーで O1–O8 を観測）

## 1. モデル（確定）

- `default_member_permissions`（文字列ビットフィールド）= 使用の**既定ゲート** `[OFFICIAL]`。`"0"`＝管理者か明示 overwrite 以外不可／
  ビットあり＝そのギルド権限保持者のみ／`null`＝全員。**Administrator は常にバイパス** `[OFFICIAL]`。
- v2 overwrite = `{ id, type(ROLE=1 / USER=2 / CHANNEL=3), permission(bool 許可/不許可) }`。**1 コマンド最大 100 件** `[OFFICIAL]`。
- 特殊定数: `@everyone = guild_id`（type=ROLE）/ `All Channels = guild_id - 1`（type=CHANNEL）`[OFFICIAL]`（観測でも確認）。
- **アプリ既定**: overwrite の `id == application_id` は、明示 overwrite を持たない全コマンドの既定 `[OFFICIAL]`。
- 使用権が無ければ**コマンドピッカー／右クリックに出ない**（可視性＝実行可否）`[OFFICIAL]`＋`[OBSERVED O8]`。
- スレッド継承（親 ch のコマンド権限がスレッドに継承）`[OBSERVED O7]`（公式は類推記述のみ → 観測でラベル確定）。

## 2. 読み取りの実装可否（接地済み）

- **`guild.commands.permissions.fetch({})` は bot token で 401 無しに成功** `[OBSERVED 2026-06-05]`（`npm run observe-commands`）。
  → M-cmd の read-only 取得は現アーキテクチャ（bot token）で可能。書き込みは OAuth2＝M5。

## 3. 解決の優先順位 `[OBSERVED 2026-06-05]`

公式は user/role/channel/app-default/default の優先順位を**規定していない**（M1 のような公式擬似コードが無い＝差分オラクル無し）。
→ 各仮説を**勝者が一意に決まる最小衝突ペア**で観測し、各 overwrite を **bot 読みで裏取り**して確定した。

### 観測結果（O1–O8・各 overwrite は `permissions.fetch` で実値確認）

| #    | 観測した実 overwrite と結果                                                  | 確定                                                                          |
| ---- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| O1   | o1a USER(M)=許可・role=拒否→**通** ／ o1b USER(M)=拒否・role=許可→**弾**     | **USER > ROLE**（USER が両方向で勝つ。allow/deny 不問・特異性勝ち）           |
| O1.5 | o15 roleA=許可・roleB=拒否（M は両保持）→**通**                              | **同レベル(role 同士)は allow 勝ち**                                          |
| O2   | app 既定 @everyone=拒否 ＋ o2 固有 @everyone=許可 →**通**                    | **同一対象は command 固有が app 既定に勝つ**                                  |
| O2.5 | app 既定 @everyone=拒否 ＋ o4 固有=channel のみ（@everyone 指定なし）→**弾** | **(P) per-target**: 別対象の自前 overwrite は app 既定 @everyone を遮蔽しない |
| O3   | o3a USER=許可・ch=拒否→**弾** ／ o3b ch=許可・USER=拒否→**弾**               | **メンバー軸 AND チャンネル軸**（二軸独立ゲート。両方 allow で初めて可）      |
| O4   | o4 AllChannels=拒否 ＋ #cmd-test=許可、#cmd-test で実行→**通**               | **特定 ch > All Channels**                                                    |
| O5   | o5 dmp="0" ＋ @everyone=許可（非 admin M）→**通**（overwrite 無しでは弾）    | **"0" は絶対でない。allow overwrite が "0" を開ける**                         |
| O6   | o6 @everyone=拒否 → M 弾・owner 通                                           | **Administrator/owner バイパス。@everyone 拒否は非 admin を弾く**             |
| O7   | o7 ch(#cmd-test)=拒否 → **スレッド内**で実行→**弾**                          | **スレッドは親 ch のコマンド権限を継承**                                      |
| O8   | dmp="0" の右クリック cmd → M に出ない（呼べない）                            | **可視性＝実行可否**（見えない＝不可。裏口接地）                              |

### 確定リゾルバ（Gate 2 の実装契約）

```
usableByMember(member, command, channel):
  if member is owner OR member has Administrator:          return true            # O6
  resolve(type,id) = command 自前 overwrite[type,id] ?? app 既定 overwrite[type,id]  # (P) per-target O2/O2.5
  return memberAxis(member) AND channelAxis(channel)                              # O3 二軸 AND（各 lookup は resolve）

memberAxis(member):
  if resolve(USER, member.id) exists:     return its bool                          # O1: USER > ROLE
  roleOWs = resolve(ROLE, r) for r in member's roles + @everyone(=guild_id)
  if roleOWs nonempty:                    return (any allow ? true : false)        # O1.5: 同レベル allow 勝ち
  # overwrite 無し → 既定ゲート
  return memberHasDefaultPerms(member, command.default_member_permissions)         # null=全員 / "0"=admin のみ(=false)
        # 注: @everyone allow overwrite は roleOWs に含まれ "0" を開ける（O5）

channelAxis(channel):                                       # thread は親 ch を使う（O7）
  ch = channel.isThread ? channel.parent : channel
  if resolve(CHANNEL, ch) exists:               return its bool                    # O4: 特定 > All
  if resolve(CHANNEL, guild_id-1) exists:       return its bool
  return true                                                                       # ch 制約なし
```

- **command固有 vs app既定 = (P) per-target `[OBSERVED 2026-06-05]`**: app 既定 overwrite は**対象ごと**に効く。
  各対象を「command 自前 overwrite ＞ app 既定（`id==application_id`）」で解決し、command が指定しない対象は app 既定が埋める。
  **wholesale ではない**: command が自前 overwrite を1つ持っていても、別対象の app 既定（例 @everyone）は依然効く。
  → O2.5 観測: `/o4`（自前は channel overwrite のみ・@everyone 指定なし）に app 既定 @everyone=拒否 を被せると**弾**
  （W なら通・P なら弾＝**弾＝(P) 確定**）。公式 Tier1 が矛盾（API ref=wholesale 示唆／UI ヘルプ=per-permission 示唆）した中で、
  **観測が UI ヘルプ側を支持**。当初 (W) を仮実装して `it.todo` で残し、O2.5 で (P) に訂正した（推測で出荷しない）。
- **二出力**: `byDefault`（default_member_permissions のみ・overwrite 非適用）と `effective`（上記フル解決）を分離し、
  「既定で誰が使えるか」と「overwrite 適用後に誰が使えるか」を別に出す（M1 の raw/effective と同型）。

## 4. 凍結ステータス

- §1 モデル・§2 読み取り可否・**§3 順位（O1–O8 ＋ O2.5）すべて観測で確定**。当初 app 既定を (W) 仮実装＋`it.todo` で残し、
  O2.5 観測で **(P) per-target に訂正**して `it.todo` を実テストに昇格。live で `/o4` 弾を再現済み。
- 範囲外（YAGNI / 次増分）: 書き込み（overwrite 編集・M5＋OAuth2）/ コマンド異常検出 / サブコマンド粒度 / グローバル作り込み。
