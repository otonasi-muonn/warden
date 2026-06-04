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

第1段階（中核・閲覧）を構築中。

- ✅ 開発基盤 + 実効権限計算エンジン（チャンネル/ギルド権限ビット。一次情報＋実サーバーで接地）
- ✅ 状態取得層（discord.js → ドメイン Guild）+ 読み取り CLI
- ✅ 異常解析層（決定論的検出: 広すぎる権限 / 権限昇格経路 / 孤児上書き / 死んだ危険ロール）

  ```bash
  npm run report -- <guildId> <memberId> [channelId]   # 実効権限を表示
  npm run audit  -- <guildId>                           # 権限異常を検出（要 GUILD_MEMBERS インテント）
  ```

- ⬜ 可視化ダッシュボード（M3）/ アプリコマンド権限（M-cmd）/ 操作層（M5）/ AI 監査（M6）
