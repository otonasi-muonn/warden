# 実効権限計算エンジン 確定仕様 (Effective Permissions — Frozen Spec)

> 設計書 `docs/sekkei.md` §5.2 を **Discord 公式現行ドキュメント（一次情報）と突き合わせて確定**した仕様。
> 本書を凍結仕様とし、実装はこれに従う。各規則に一意 ID と出典・接地ラベルを付す。
>
> **接地ラベル**:
>
> - `[OFFICIAL]` Discord 公式ドキュメントに明記（一次情報・Tier 1）。
> - `[SEKKEI]` 設計書由来。妥当だが公式テキスト未確認 → **実挙動ゴールデンで真値確認が必要**。
> - `[DERIVED]` 上記から論理的に導出（例: 二出力の分離方針）。

## 出典 (Sources)

- **Tier 1 / 公式**: Discord Developer Docs — Permissions
  <https://docs.discord.com/developers/topics/permissions>
  （取得日 2026-06-04。`compute_base_permissions` / `compute_overwrites` / `compute_permissions`
  の擬似コード、暗黙の拒否、timeout、thread の記述を本書 §2–§3 に引用）
- 権限ビット定数は本書では値を転記しない。実装は `discord-api-types` の `PermissionFlagsBits`
  （純粋定数）を唯一の出所とする（手書き転記による誤りを排除）。

## 0. スコープ

- 本仕様は **チャンネル/ギルドの権限ビット**の実効計算に限定する。
- **アプリケーションコマンド権限 (Permissions v2)** は独立サブシステム（command × channel ×
  role/user の allow/deny ＋ `default_member_permissions` ＋ @everyone 無効化の相互作用）であり、
  **本仕様の対象外（マイルストーン M-cmd で別途仕様化）**。エンジン出力を「チャンネル/ギルド権限のみ」と銘打つ。

---

## 1. 二出力モデル（`raw` と `effective`） `[DERIVED]`

エンジンは 1 つの値ではなく **2 つの出力**を返す。混同は誤りの温床なので分離を仕様で固定する。

| 出力            | 定義                                                                           | 用途・性質                                                     |
| --------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| **`raw`**       | 公式擬似コード `compute_permissions` の出力そのもの（ビット計算のみ）          | Discord API / `discord.js.permissionsIn` と一致 ⇒ 差分オラクル |
| **`effective`** | `raw` に暗黙の拒否・timeout・thread の送信ゲートを適用した「実際にできること」 | ダッシュボード表示・異常解析の入力                             |

- `raw` は暗黙の拒否を**焼き込まない**（公式擬似コードに無いため）。
- **不変条件**: `effective ⊆ raw`（暗黙の拒否・timeout は権限を**減らすのみ**で増やさない）。

> **設計判断（最難所）**: スレッドの扱いを 2 層に分解する。
> _継承_（どのチャンネルの上書きを使うか）は **`raw` 層**、*`SEND_MESSAGES_IN_THREADS` による送信ゲート*は
> **`effective` 層**。これにより `raw` が公式オラクルと一致したまま、スレッド固有の送信規則を表現できる。

---

## 2. `raw` の計算（公式擬似コードの逐語引用）

出典の公式擬似コードを**逐語**で引用する（これが `raw` の確定定義であり、独立参照実装の元）。

```python
def compute_base_permissions(member, guild):
    if guild.is_owner(member):
        return ALL

    role_everyone = guild.get_role(guild.id)  # get @everyone role
    permissions = role_everyone.permissions

    for role in member.roles:
        permissions |= role.permissions

    if permissions & ADMINISTRATOR == ADMINISTRATOR:
        return ALL

    return permissions

def compute_overwrites(base_permissions, member, channel):
    # ADMINISTRATOR overrides any potential permission overwrites, so there is nothing to do here.
    if base_permissions & ADMINISTRATOR == ADMINISTRATOR:
        return ALL

    permissions = base_permissions
    overwrite_everyone = overwrites.get(channel.guild_id)  # Find (@everyone) role overwrite and apply it.
    if overwrite_everyone:
        permissions &= ~overwrite_everyone.deny
        permissions |= overwrite_everyone.allow

    # Apply role specific overwrites.
    overwrites = channel.permission_overwrites
    allow = NONE
    deny = NONE
    for role_id in member.roles:
        overwrite_role = overwrites.get(role_id)
        if overwrite_role:
            allow |= overwrite_role.allow
            deny |= overwrite_role.deny

    permissions &= ~deny
    permissions |= allow

    # Apply member specific overwrite if it exist.
    overwrite_member = overwrites.get(member.user_id)
    if overwrite_member:
        permissions &= ~overwrite_member.deny
        permissions |= overwrite_member.allow

    return permissions

def compute_permissions(member, channel):
    base_permissions = compute_base_permissions(member, channel.guild)
    return compute_overwrites(base_permissions, member, channel)
```

> 公式擬似コードは `overwrites` を `@everyone` 取得後に再代入しており記述順が前後するが、**意図は明確**
> （`@everyone` 上書きはギルド ID == `@everyone` ロール ID で引く）。実装は意図に従う。

### `raw` 規則 ID（すべて `[OFFICIAL]`）

各上書きの適用は「拒否ビットを除去してから許可ビットを付与」（`AND NOT deny` の後に `OR allow`）。

| ID                  | 規則                                                                        | 層  |
| ------------------- | --------------------------------------------------------------------------- | --- |
| `EP-OWNER`          | サーバーオーナーは無条件で全権限（`ALL`）。以降の評価を短絡。               | raw |
| `EP-BASE`           | `@everyone` の基本権限を起点に、保有全ロールの権限を OR 合成。              | raw |
| `EP-ADMIN`          | 合成結果に `ADMINISTRATOR` を含めば全権限（`ALL`）。上書き評価を短絡。      | raw |
| `EP-CH-EVERYONE`    | チャンネルの `@everyone` 上書きを適用（拒否を除去 → 許可を付与）。          | raw |
| `EP-CH-ROLE`        | 保有全ロールの上書きを集約（全拒否を OR・全許可を OR）し適用（拒否→許可）。 | raw |
| `EP-CH-MEMBER`      | メンバー個人の上書きを適用（拒否→許可）。                                   | raw |
| `EP-THREAD-INHERIT` | スレッドは自前の上書きを持たず、親チャンネルの上書きで `raw` を計算。       | raw |

---

## 3. `effective` への変換（暗黙の拒否・timeout・thread）

`raw` を入力に、以下を順に適用して `effective` を得る。`isOwnerOrAdmin` は `EP-OWNER`/`EP-ADMIN`
が成立した状態を指す。

### 適用順序（確定）

1. **`EP-EXEMPT`** `[OFFICIAL]`: `isOwnerOrAdmin` なら **`effective = raw`（= ALL）**。以降の縮小を一切適用しない。
2. **`EP-DENY-VIEW`** `[OFFICIAL]`: `raw` に `VIEW_CHANNEL` が無ければ、そのチャンネルでは何もできない
   → **`effective = NONE`**（以降スキップ）。
   _根拠_: 「Denying VIEW_CHANNEL implicitly denies other permissions on that channel」。
3. **`EP-TIMEOUT`** `[OFFICIAL]`: メンバーが timeout 中（`communicationDisabledUntil` が未来）なら、
   **`effective = raw ∩ {VIEW_CHANNEL, READ_MESSAGE_HISTORY}`**。
   _根拠_: 「Timed out members will temporarily lose all permissions except VIEW_CHANNEL and
   READ_MESSAGE_HISTORY. Owners and admin users … are exempt.」（exempt は手順 1 で処理済み）
4. **`EP-DENY-SEND` / `EP-THREAD-SEND`** `[OFFICIAL+OBS]`: 送信支配ビットが `raw` に無ければ、
   **`{MENTION_EVERYONE, SEND_TTS_MESSAGES, ATTACH_FILES, EMBED_LINKS}` を `effective` から除去**。
   - 送信支配ビット = 通常テキスト系チャンネル: `SEND_MESSAGES` /
     **スレッド: `SEND_MESSAGES_IN_THREADS`**。
   - **スレッドで送信支配ビット(SMIT)が無い場合は `SEND_MESSAGES` 自体も `effective` から除去する**
     （スレッドの送信を支配しないため。**実観測 2026-06-04: SMIT 拒否のスレッドには投稿できない**）。
     _根拠_: 「Denying SEND_MESSAGES implicitly denies MENTION_EVERYONE, SEND_TTS_MESSAGES,
     ATTACH_FILES, and EMBED_LINKS」／スレッドは「SEND_MESSAGES is not inherited … require
     SEND_MESSAGES_IN_THREADS」＋実挙動観測。
5. **`EP-DENY-CONNECT`** `[OBS]`: 音声/ステージで `raw` に `CONNECT` が無ければ、**参加が不可能になり**、
   接続を要する音声系権限 `{SPEAK, STREAM, PRIORITY_SPEAKER, USE_VAD, REQUEST_TO_SPEAK,
USE_EMBEDDED_ACTIVITIES, USE_SOUNDBOARD, USE_EXTERNAL_SOUNDS}` を `effective` から除去する。
   _根拠_: **実観測 2026-06-04: CONNECT 拒否の音声チャンネルには参加できない**（=これらの行為が成立しない）。
   **MUTE/DEAFEN/MOVE_MEMBERS は自分の接続を要しない（未観測）ため除去対象に含めない**。

### `effective` 規則 ID 一覧

| ID                | 層        | 接地             | 要点                                                             |
| ----------------- | --------- | ---------------- | ---------------------------------------------------------------- |
| `EP-EXEMPT`       | effective | `[OFFICIAL]`     | owner/admin は縮小免除（`effective = ALL`）                      |
| `EP-DENY-VIEW`    | effective | `[OFFICIAL]`     | `VIEW_CHANNEL` 無し → `effective = NONE`                         |
| `EP-TIMEOUT`      | effective | `[OFFICIAL]`     | timeout 中 → `VIEW_CHANNEL`/`READ_MESSAGE_HISTORY` のみ残す      |
| `EP-DENY-SEND`    | effective | `[OFFICIAL]`     | 送信支配ビット無し → 付随 4 権限を除去                           |
| `EP-THREAD-SEND`  | effective | `[OFFICIAL+OBS]` | スレッド送信支配は `SMIT`。SMIT 無しなら `SEND_MESSAGES` も除去  |
| `EP-DENY-CONNECT` | effective | `[OBS]`          | 音声 `CONNECT` 無し → 参加不可、接続要の音声系を除去（実観測済） |

---

## 4. テスト方針（本仕様と検証の対応）

- **差分テスト（網羅）**: ランダム fixture で `engine.raw` と **独立参照実装**（§2 擬似コードの逐語移植）を照合。
  → `raw` 規則（`EP-OWNER`〜`EP-THREAD-INHERIT`）の*実装*共通誤りを潰す。
- **実挙動ゴールデン（接地）**: `tests/golden/observed-discord-behavior.json`。**実 Discord クライアントの観測**を
  真値とし、`effective` の厄介ケース（`EP-DENY-VIEW`／多層集約／`EP-THREAD-SEND`／`EP-EXEMPT`／
  `EP-DENY-CONNECT`）を確認。**期待値は本ドキュメント読みから埋めない**（同じ誤読の再生産を防ぐ）。
  未観測ケースは `it.todo`/skip で pending（空のまま緑にしない）。
- **性質テスト**: `raw` は OR 合成が可換/結合/冪等、ロール追加で単調非減少、上書き無しなら
  `raw == ロール OR 合成`。`effective ⊆ raw` を常に検証。

---

## 5. 凍結ステータス

- `[OFFICIAL]` 規則は本書をもって**凍結**。変更は出典の更新確認を伴う場合のみ。
- `[OBS]` / `[OFFICIAL+OBS]` 規則（`EP-DENY-CONNECT`・`EP-THREAD-SEND` の `SEND_MESSAGES` 除去）は
  **実 Discord クライアントの観測（2026-06-04, サブ垢）で確定済み**。`tests/golden/real-server-raw.test.ts` が接地。
- 本書を変更したら、対応するテスト ID と `tasks/todo.md` を同期すること。
