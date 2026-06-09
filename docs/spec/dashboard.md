# 可視化ダッシュボード 確定仕様 (Dashboard — Frozen Spec)

> 設計書 `docs/sekkei.md` §5.3（ロール中心・閲覧専用ダッシュボード）の確定仕様。
> engine（§5.2）/ 状態取得（§5.1）/ 異常解析（§5.4）の結果を**ローカルに閉じて人が見る形**にする。
> 書き込み・操作は範囲外（M5）。認証ゲートは **M3.5 へ明示延期**（本書 §3）。

## 1. スコープ

**やる**: ローカル閲覧専用ダッシュボード。

- ロール中心ビュー（ロール × 主要権限、危険度ハイライト、`?danger=high|medium` フィルタ、position 順）
- 異常レポート（§5.4 の findings を severity 別に表示）
- メンバー実効権限ドリルダウン（チャンネル別 `effective` + ギルドレベル権限）
- **人間可読の名前表示**（ロール/メンバー/チャンネル名）— §2「ブラックボックス化の解消」の核心。本書 §6 参照。

**やらない（次以降）**: 書き込み・操作（M5）/ 認証（M3.5）/ コマンド権限（M-cmd）/ AI 監査（M6）/
全メンバーマトリクス（§5.3 既定で出さない — 300 人規模で俯瞰性を損なうため）。

## 2. ルーティング（`src/web/routes.ts`・純粋）

| パス                             | ページ               | データ要件                                    |
| -------------------------------- | -------------------- | --------------------------------------------- |
| `/`                              | ギルド一覧           | `listGuilds()`                                |
| `/guild/:id`                     | 概要（異常+ロール）  | `fetchGuild`（全メンバー・概要のみ）          |
| `/guild/:id?danger=high\|medium` | 概要（ロール絞込）   | 同上（フィルタは**ロール表のみ**適用）        |
| `/guild/:id/role/:roleId`        | ロール詳細           | `fetchGuild`                                  |
| `/guild/:id/member/:memberId`    | メンバードリルダウン | `fetchGuildForMember`（単体・インテント不要） |
| 上記以外                         | 404                  | —                                             |

- 危険度フィルタ・ドリルダウン切替は **URL クエリ + リンクでサーバー再描画**（クライアント JS ゼロ）。
- フィルタは**ロール中心ビューの表のみ**を絞り込む。**異常レポートは常に全件**（絞り込みで異常を隠さない）。

## 3. セキュリティモデル（§8）`[DESIGN]`

**2 重防御 + CSP。認証は無し（M3.5 へ延期）。**

1. **127.0.0.1 バインド固定**（`src/web/server.ts`、`0.0.0.0` 禁止）: LAN/外部から到達不能にする。
2. **Host ヘッダ allowlist**（`isAllowedHost`）: `127.0.0.1:PORT` / `localhost:PORT` / `[::1]:PORT` 以外は **403**。
   - 理由（**DNS rebinding**）: ①だけでは、ユーザーが踏んだ悪意ページが攻撃者ドメインを 127.0.0.1 に解決させ、
     same-origin で認証なしダッシュボード（誰が admin か・名簿）を読み取れる。Host を loopback に限定して塞ぐ。
   - Host チェックは**ルーティングより先**（不正 Host は未知パスでも 403。ルーティング状態を漏らさない）。
3. **CSP `default-src 'none'; style-src 'unsafe-inline'`**（本アプリは JS を一切出さない）: 仮に
   エスケープが破れても注入スクリプトは実行されない（多層防御）。`x-content-type-options: nosniff` /
   `referrer-policy: no-referrer` も付与。
4. **HTML エスケープ**（`src/web/escape.ts`）: ロール名等の動的値が XSS 攻撃面。**全動的値を `escapeHtml` 経由**。

> **認証延期の根拠**: ローカル限定（自分しか触らない）なら OS ユーザーがゲート。少しでもネットワークに
> 出す場合は M3.5 で認証を最初から入れる（ユーザー確定事項）。本実装は前者。

## 4. 完全性の UI 継承（fail-safe の表示）

M2/M4 の「黙って空を返さない」を**表示層でも保つ**。`fetchGuild` は `{ complete, membersUnavailable, notes }` を返し、
概要は 2 状態を区別してバナー表示する（`src/web/render.ts` `renderBanner`）。

- **complete**（インテント有効・全取得）: バナー無し。
- **membersUnavailable**（`GUILD_MEMBERS` インテント無効）: degrade バナー
  「メンバー未取得（GUILD_MEMBERS インテント無効）」＋それでも **roles / @everyone over-broad は表示**＋
  `skipped` 検出器（`AN-ESCALATION` 等）を列挙。**500 にしない・0 人表示しない**。
- **partial**（その他の部分データ）: 「一部のデータが未評価です」＋ notes。
- いずれの degrade も「**空欄は『異常なし』を意味しません**」を明示。ロール詳細の保持メンバーも、
  membersUnavailable 時は「（未取得）」と表示し **空を「誰もいない」に見せない**。

### intent off で 500 にしない仕組み（`src/web/discord-source.ts`）

概要は全メンバー列挙（`GUILD_MEMBERS` 要）を呼ぶ。無効だと M2 の fail-safe が `MemberEnumerationError` を throw。
web データ源はこれを**捕捉し degrade**（roles/channels のみ再取得＝空 `memberIds` でインテント不要）。
起動時は `GUILD_MEMBERS` 付き login を試行 → 拒否されたら**外して再 login**（degrade モードで起動・落とさない）。

## 5. 較正（検証の厳格さ — UI は軽量・純粋クリティカルは重装）

> **較正は「性質」で引く（「ディレクトリ」でなく）。**

| 対象                                       | 較正                                       | 根拠                                        |
| ------------------------------------------ | ------------------------------------------ | ------------------------------------------- |
| `src/web/escape.ts`                        | **重装**: property + mutation + 100%cov    | 純粋 **かつ** セキュリティクリティカル(XSS) |
| `src/web/render.ts` / `routes.ts`          | 契約テスト（CI、per-glob 100% は課さない） | 純粋だが装飾/ルーティング                   |
| `src/web/server.ts` / データ源 / `main.ts` | coverage 除外 + live smoke + E2E           | IO/エントリ                                 |

- `escapeHtml` は単一ゴールデンより **property（任意文字列で生 `< > & " '` 無害化・round-trip）** で守る。
- 契約テスト（`tests/web/`）: 危険ハイライト / findings / **完全性 2 状態バナー** / 全動的値エスケープ /
  フィルタ / **Host 不一致 403** / 不明パス 404。
- Playwright E2E（`tests/e2e/`、fixture データ源＝決定論・token 不要）: 概要 / ロール / メンバー /
  フィルタ / **可視 ch 既定と `?all=1`** / **intent-off degrade バナー** / 404 を実ブラウザで検証。
- 重装ミューテーションの対象は **engine + analysis + `src/web/escape.ts`**。

## 6. 名前表示（§2 可読性の核心）

ID 羅列では §2「権限のブラックボックス化の解消」を**人が見る形**で達成できない（`Role 1098…` を睨むのは
標準 UI の分散を別の不可読性に置き換えただけ）。可読性は装飾でなく**可視化ツールの中核要件**なので、表示用の
名前を全層に通す。

- **`Role.name` / `Channel.name` / `Member.displayName` を domain/snapshot に追加（表示専用・任意）**。
  エンジン/analysis は**一切読まない**（純粋性は不変。名前は権限計算に無関係）。`src/fetch/map.ts` が discord.js の
  `Role.name` / channel `name` / `GuildMember.displayName` を写し、**未取得なら省略 → UI は id にフォールバック**。
- UI は「**名前 + id チップ**」で表示（`labelWithId`）。名前で読みやすく、id で一意（曖昧さ無し）。
- 写像層は AI が静かに誤る箇所 → **CI 契約テストで接地**（`tests/fetch/map.test.ts`・`snapshot.test.ts` の name 経路、
  present/absent 両方）。live smoke で実名（日本語含む）が出てエスケープも効くことを確認済み。

## 7. 設計整合（留意）

- **永続化しない（§3.2）**: ライブ取得。サーバーの **短 TTL（既定 3 秒）in-memory キャッシュは可**
  （ディスク/DB 保存でない＝名簿を残さない。フィルタ/ドリルダウンの毎クリック全列挙を回避）。
- **ドリルダウンは既定で可視チャンネルのみ**（`effective` に `VIEW_CHANNEL` があるもの。M2 CLI の "可視" と整合）。
  全件は `?all=1`。
- **commit する fixture は仮名化**（`tests/fixtures/web/*.json`、flag-name 形式で査読容易・PII 無し）。

## 8. 凍結ステータス

- ルーティング・セキュリティモデル（127.0.0.1 + Host allowlist + CSP）・完全性 2 状態は凍結。
- 認証は **M3.5 へ延期**（本実装はローカル限定前提）。
- 全メンバーマトリクス・書き込みは範囲外（YAGNI）。
