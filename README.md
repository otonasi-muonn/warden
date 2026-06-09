# warden

Discord サーバーの権限状態を**正確に把握し、安全に変更する**ための管理者向け支援ツール。

権限は (a) サーバー全体のロール、(b) チャンネルごとの上書き、(c) アプリコマンド権限に分散し、
加算（論理和）方式で合成されるため、「誰がどのチャンネルで何をできるか」を標準 UI で把握できない。
warden はこの実効状態を計算・可視化し、変更を差分適用方式で安全に行う。

詳細設計は [`docs/sekkei.md`](docs/sekkei.md)、中核アルゴリズムの確定仕様は
[`docs/spec/effective-permissions.md`](docs/spec/effective-permissions.md)。

## 開発

```bash
npm install
npm run check   # lint + typecheck + test
```

開発の前提・方針は [`CLAUDE.md`](CLAUDE.md) を参照。**中核の実効権限計算エンジンは
「自動生成で最も誤りやすい箇所」**として、一次情報に接地した二出力仕様・差分テスト・
ミューテーションテストで守る。

## 状態

第1段階（中核・**閲覧**）が一通り完成。書き込み・認証は次段階。

- ✅ 開発基盤 + 実効権限計算エンジン（チャンネル/ギルド権限ビット。一次情報＋実サーバーで接地）
- ✅ 状態取得層（discord.js → ドメイン Guild）+ 読み取り CLI
- ✅ 異常解析層（決定論的検出: 広すぎる権限 / 権限昇格経路 / 孤児上書き / 死んだ危険ロール）
- ✅ 可視化ダッシュボード（M3・**ロール中心・閲覧専用・ローカル限定**。仕様 [`docs/spec/dashboard.md`](docs/spec/dashboard.md)）

- ✅ アプリコマンド権限 v2（M-cmd・**閲覧**。誰がどのコマンドをどこで実行できるか。仕様 [`docs/spec/command-permissions.md`](docs/spec/command-permissions.md)）

  ```bash
  npm run report -- <guildId> <memberId> [channelId]              # 実効権限を表示
  npm run report-commands -- <guildId> <memberId> <channelId>     # コマンド実行可否を表示
  npm run audit  -- <guildId>                                     # 権限異常を検出（要 GUILD_MEMBERS インテント）
  npm run web                                                     # ダッシュボード → http://127.0.0.1:8787
  ```

  ダッシュボードは **127.0.0.1 バインド固定 + Host allowlist + CSP** の 2 重防御でローカルに閉じる
  （認証は M3.5 へ延期）。`GUILD_MEMBERS` インテントが無い場合も 500 にせず degrade 表示する。
  コマンド権限は**公式に解決順位の規定が無い**ため、実サーバー観測（O1–O8）で順位を確定して実装した。

- ⬜ 認証ゲート（M3.5）/ 操作層（M5・書き込み）/ AI 監査（M6）
