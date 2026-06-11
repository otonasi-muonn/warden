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

第1段階（**閲覧**）+ 第2段階（構造変更の**操作層 M5**）+ 第3段階（**メンバーのロール付与/剥奪**）+ **AI 監査（M6・鍵不要 Skill）**が完成。認証ゲート（M3.5）・コマンド権限書込（OAuth2）は次段階。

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

- ✅ 操作層（M5・**構造変更の書き込み**。ロール権限ビット・チャンネル上書きを bot token で適用。ADR [`docs/decisions/ADR-001-m5-slice-b-structure-write-apply.md`](docs/decisions/ADR-001-m5-slice-b-structure-write-apply.md)）

  ```bash
  npm run plan  -- <guildId> <desired.json>                               # dry-run: 差分 + 3 層安全評価（書込無し）
  npm run apply -- <guildId> <desired.json> --confirm                     # 書込（infeasible は拒否）
  npm run apply -- <guildId> <desired.json> --confirm --confirm-dangerous # 強い権限変更も含めて書込
  ```

  既定は dry-run。`--confirm` で初めて書き込み、guard が実行不可（infeasible）を検出したら拒否、強い権限変更
  （requiresTwoStepConfirm）は `--confirm-dangerous` を要求。失敗時は停止し、再実行で残差分のみ適用（冪等）。
  書込の核心挙動（overwrite の null クリア / role の絶対値置換）は実サーバー観測で接地済み。

- ✅ メンバー操作（第3段階・**ロールの付与/剥奪**。M5 の plan→apply に相乗り。ADR [`docs/decisions/ADR-005-member-role-assignment.md`](docs/decisions/ADR-005-member-role-assignment.md)）

  同じ desired ファイルに `members` を足すだけ（同じ `plan`/`apply` コマンド）。各メンバーの `roleIds` は**目標の絶対集合**、
  差分（add/remove）を計算して `member.roles.add/remove` で適用（managed/booster ロールは触らない）。

  ```jsonc
  { "guildId": "123", "members": [{ "id": "456", "roleIds": ["789"] }] }
  ```

  guard 拡張: bot 最上位 position 未満のロールのみ付与/剥奪可・managed ロール不可・危険権限を持つロールの付与は
  `--confirm-dangerous` を要求。**コマンド権限の書き込み（OAuth2）は範囲外**。

- ✅ AI 監査（M6・**鍵不要のリポジトリ Skill・閲覧/助言**。guild の権限構造 + M4 findings を Claude Code に渡して
  曖昧リスクを助言させる。ADR [`docs/decisions/ADR-004-m6-drop-pseudonymization.md`](docs/decisions/ADR-004-m6-drop-pseudonymization.md)）

  ```bash
  npm run ai-audit -- <guildId>   # 権限構造(実名+権限)+M4 findings の監査ペイロードを stdout へ
  ```

  ルールベース（M4 の AN-\*）で落とせない**曖昧な権限リスク**（"Muted" ロールが発言可・名前と権限の不一致・
  複数ロールの権限蓄積など）を Claude Code（＝LLM 本体・別途 API 鍵不要）に発見させる補助層。**名前は意図を読む
  シグナルなのでそのまま渡す**（Discord 表示名はハンドルで PII でなく、自分のサーバー監査前提・ADR-004）。所見は
  **助言**で、構造変更は必ず人間ゲートの `plan`→`apply` を通す（Skill は apply を自動実行しない）。
  Skill: `.claude/skills/warden-permission-audit/`。

- ⬜ 認証ゲート（M3.5）/ コマンド権限書込（OAuth2）
