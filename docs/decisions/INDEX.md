# Decision records (ADR) index

| ADR                                                    | 日付       | 状態                                        | 決定                                                                                                                                                        |
| ------------------------------------------------------ | ---------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [ADR-001](ADR-001-m5-slice-b-structure-write-apply.md) | 2026-06-11 | Accepted                                    | M5 Slice B — 構造変更の実書き込み（bot token・plan→apply 2 コマンド・停止+再 plan・stub+live smoke・メイン統括）                                            |
| [ADR-002](ADR-002-m6-ai-audit-layer.md)                | 2026-06-11 | Superseded by ADR-003                       | M6 AI 監査層（旧案）— 仮名化グラフ+M4 findings を Anthropic API(Opus 4.8・ZDR)へ単一呼び出し。鍵必要のため ADR-003 で差し替え                               |
| [ADR-003](ADR-003-m6-ai-audit-skill.md)                | 2026-06-11 | Accepted（仮名化のみ ADR-004 で supersede） | M6 AI 監査層 — Claude Code 用リポジトリ Skill（鍵不要）・apply 人間ゲート・read-only（仮名化は ADR-004 で撤去）                                             |
| [ADR-004](ADR-004-m6-drop-pseudonymization.md)         | 2026-06-11 | Accepted                                    | M6 から仮名化を撤去 — 実名で監査（ハンドル名は PII でなく、仮名化が監査品質と運用を損なうため）。鍵不要 Skill・read-only・apply 人間ゲートは継続            |
| [ADR-005](ADR-005-member-role-assignment.md)           | 2026-06-11 | Accepted                                    | 第3段階: メンバーのロール付与/剥奪 — M5 操作層に相乗り（desired に members 追加・差分 add/remove・Role.managed 追加・危険ロール付与は --confirm-dangerous） |
