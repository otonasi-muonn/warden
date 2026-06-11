import type { Snowflake } from '../domain/types.js';
import type { MappingEntry, PseudonymMapping } from './pseudonymize.js';

/**
 * M6 の復号層 (ADR-003)。LLM (Claude Code) が**仮名のまま**出した監査所見を、ローカル対応表で
 * 実 id・実名へ戻して人間に提示する。**LLM の外で動く**ローカルステップ (対応表は LLM コンテキストに
 * 入れない)。純粋・engine 級 — 誤復号は誤った対象を人間に提示するため correctness が privacy 同等に重要。
 *
 * LLM が捏造した未知の仮名は**握り潰さず** `known: false` で人間に印を付ける (静かに落とさない)。
 */

/** LLM が出力する 1 件の所見 (Skill が指示する形)。仮名で書かれる。 */
export interface AiFinding {
  readonly title: string;
  readonly severity: string;
  /** 根拠として引用された仮名 id。 */
  readonly evidenceIds: readonly string[];
  readonly rationale: string;
  /** 人間が実サーバーで裏取りする確認手順。 */
  readonly steps: readonly string[];
}

/** 復号された根拠の 1 件。`known: false` は LLM が対応表に無い仮名を引いた (要注意)。 */
export interface RestoredEvidence {
  readonly pseudonym: string;
  readonly known: boolean;
  readonly realId?: Snowflake;
  readonly realName?: string;
}

export interface RestoredFinding {
  readonly title: string;
  readonly severity: string;
  readonly evidence: readonly RestoredEvidence[];
  readonly rationale: string;
  readonly steps: readonly string[];
}

// ---------------------------------------------------------------------------
// parseAiFindings — fail-loud validation of the LLM's structured output
// ---------------------------------------------------------------------------

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asStringArray(v: unknown, ctx: string): string[] {
  if (!Array.isArray(v)) {
    throw new Error(`warden: ${ctx} must be an array of strings`);
  }
  return v.map((item, i) => {
    if (typeof item !== 'string') {
      throw new Error(`warden: ${ctx}[${String(i)}] must be a string`);
    }
    return item;
  });
}

function parseAiFinding(raw: unknown, index: number): AiFinding {
  const ctx = `findings[${String(index)}]`;
  if (!isPlainObject(raw)) {
    throw new Error(`warden: ${ctx} must be a plain object`);
  }
  const { title, severity, evidenceIds, rationale, steps } = raw;
  if (typeof title !== 'string' || title === '') {
    throw new Error(`warden: ${ctx}.title must be a non-empty string`);
  }
  if (typeof severity !== 'string' || severity === '') {
    throw new Error(`warden: ${ctx}.severity must be a non-empty string`);
  }
  if (typeof rationale !== 'string') {
    throw new Error(`warden: ${ctx}.rationale must be a string`);
  }
  return {
    title,
    severity,
    evidenceIds: asStringArray(evidenceIds, `${ctx}.evidenceIds`),
    rationale,
    steps: asStringArray(steps, `${ctx}.steps`),
  };
}

/**
 * LLM の構造化出力 (JSON) を検証して {@link AiFinding}[] にする。トップレベルは
 * `{ findings: [...] }` か findings 配列そのものを許容する (LLM 出力の揺れに寛容)。
 */
export function parseAiFindings(raw: unknown): AiFinding[] {
  const list: unknown = isPlainObject(raw) ? raw['findings'] : raw;
  if (!Array.isArray(list)) {
    throw new Error('warden: AI findings must be an array (or { findings: [...] })');
  }
  return list.map((item, i) => parseAiFinding(item, i));
}

// ---------------------------------------------------------------------------
// restoreFindings — pseudonym → real id / name
// ---------------------------------------------------------------------------

/** Human-readable form of a real entity: `"name (id)"`, or just the id when nameless. */
function display(entry: MappingEntry): string {
  return entry.realName === undefined ? entry.realId : `${entry.realName} (${entry.realId})`;
}

/** Any pseudonym-shaped token, e.g. `Role_1`, `Member_12`. Greedy `\d+` matches the full number. */
const PSEUDONYM_TOKEN = /[A-Za-z]+_\d+/g;

/**
 * Replace each pseudonym token in free text with its real display form, in a SINGLE pass.
 * We match the pseudonym SHAPE (not a built-from-keys alternation), which gives us three things:
 *  - greedy `\d+` matches `Role_12` whole, so `Role_1` never clobbers it (no longest-first sort);
 *  - a substituted real name that happens to contain a pseudonym-like token is NOT re-scanned
 *    (`String.replace` advances past each match) — no double-replacement;
 *  - an LLM-hallucinated token (`Role_999` not in the mapping) is left literal instead of crashing.
 */
function restoreText(text: string, byPseudonym: ReadonlyMap<string, MappingEntry>): string {
  return text.replace(PSEUDONYM_TOKEN, (match) => {
    const entry = byPseudonym.get(match);
    return entry === undefined ? match : display(entry);
  });
}

/**
 * 仮名所見を実 id・実名へ復号する。`evidenceIds` は対応表で引き、未知の仮名は
 * `known: false` で残す。title / rationale / steps の本文中に現れる仮名トークンも置換する。
 */
export function restoreFindings(
  mapping: PseudonymMapping,
  findings: readonly AiFinding[],
): RestoredFinding[] {
  const byPseudonym = new Map<string, MappingEntry>();
  for (const entry of mapping.entries) byPseudonym.set(entry.pseudonym, entry);

  return findings.map((f) => ({
    title: restoreText(f.title, byPseudonym),
    severity: f.severity,
    evidence: f.evidenceIds.map((pseudonym): RestoredEvidence => {
      const entry = byPseudonym.get(pseudonym);
      if (entry === undefined) return { pseudonym, known: false };
      return entry.realName === undefined
        ? { pseudonym, known: true, realId: entry.realId }
        : { pseudonym, known: true, realId: entry.realId, realName: entry.realName };
    }),
    rationale: restoreText(f.rationale, byPseudonym),
    steps: f.steps.map((s) => restoreText(s, byPseudonym)),
  }));
}
