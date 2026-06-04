# todo — warden 第1段階（基盤 + 中核エンジン）

> **この多層ゲート（差分テスト・ミューテーション・カバレッジ100%）はエンジン限定。**
> M2(I/O アダプタ)・M3(UI) には適用せず契約テスト＋smoke に留める（過剰防止＝KISS）。

## Gate 0 — 開発基盤

- [ ] git init / .gitignore
- [ ] package.json（scripts）
- [ ] tsconfig 最大 strict
- [ ] ESLint flat（strictTypeChecked）+ Prettier + eslint-config-prettier
- [ ] Vitest（coverage 閾値: engine 100%）
- [ ] Stryker（src/engine 限定）
- [ ] Husky + lint-staged / CI
- [ ] `npm run check` がサンプルテストで緑

## Gate 1 — 仕様凍結（一次情報接地・二出力）

- [ ] `docs/spec/effective-permissions.md`（規則ID + 出典、raw/effective 境界）
- [ ] スレッド `SEND_MESSAGES_IN_THREADS` の層割り当てを慎重確定
- [ ] コマンド権限 v2 を M-cmd へ明示延期と宣言

## Gate 2 — ドメインモデル

- [ ] `domain/permissions.ts`（discord-api-types + PermissionSet bigint ヘルパ）
- [ ] `domain/types.ts`（Role[position] / Channel / Overwrite / Member[timeout] / Guild）

## Gate 3 — テスト先行（RED）

- [ ] raw/effective 別ゴールデン
- [ ] 実挙動ゴールデン（**期待値はユーザー観測供給、未供給は pending/skip**）
- [ ] 独立参照実装 + 差分テスト（fast-check）
- [ ] 性質テスト（単調性 / effective ⊆ raw）
- [ ] 全テスト RED を確認

## Gate 4 — エンジン実装（GREEN）+ リファクタ

- [ ] `computeChannelPermissions` 実装
- [ ] 緑維持でエレガンスを問い直す

## Gate 5 — 結合 + ミューテーション + CI

- [ ] fixtures/guild-sample.json + integration/scenario.test.ts
- [ ] Stryker score ≥ 90%
- [ ] `npm run check` + CI 全緑、engine 100%
