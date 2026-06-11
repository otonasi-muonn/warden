# Decision records (ADR) index

| ADR                                                    | 日付       | 状態                  | 決定                                                                                                                                            |
| ------------------------------------------------------ | ---------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| [ADR-001](ADR-001-m5-slice-b-structure-write-apply.md) | 2026-06-11 | Accepted              | M5 Slice B — 構造変更の実書き込み（bot token・plan→apply 2 コマンド・停止+再 plan・stub+live smoke・メイン統括）                                |
| [ADR-002](ADR-002-m6-ai-audit-layer.md)                | 2026-06-11 | Superseded by ADR-003 | M6 AI 監査層（旧案）— 仮名化グラフ+M4 findings を Anthropic API(Opus 4.8・ZDR)へ単一呼び出し。鍵必要のため ADR-003 で差し替え                   |
| [ADR-003](ADR-003-m6-ai-audit-skill.md)                | 2026-06-11 | Accepted              | M6 AI 監査層 — Claude Code 用リポジトリ Skill（鍵不要）・仮名化（対応表は LLM 外のローカルファイル）・復号は別 CLI・apply 人間ゲート・read-only |
