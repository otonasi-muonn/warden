import type {
  MappingEntry,
  PseudoFinding,
  PseudoGuild,
  PseudoKind,
  PseudonymMapping,
} from './pseudonymize.js';

/**
 * M6 のシリアライズ層 (ADR-003)。純粋・engine 級。2 つの責務:
 *  - {@link serializeAuditPayload}: 仮名化済み graph + 既知 findings を**決定論的 JSON** にして
 *    LLM (Claude Code) へ渡す。**実 id・実名は構造上ここに現れない** (pseudonymize が除去済み)。
 *  - {@link serializeMapping} / {@link parseMapping}: 実 id↔仮名の対応表をローカル file と往復する
 *    (LLM には渡さない)。`parseMapping` は復号 CLI 用に fail-loud 検証する。
 */

interface AuditPayload {
  /** 読み手 (LLM) への注記。仮名のみ・助言を出す・実名は人間がローカル復号する旨。 */
  readonly note: string;
  readonly graph: PseudoGuild;
  /** M4 が既に検出済みの異常 (再報告させないための「既知」文脈)。 */
  readonly knownFindings: readonly PseudoFinding[];
}

const PAYLOAD_NOTE =
  'All ids are pseudonyms (Role_N / Member_N / Channel_N); real names are withheld. ' +
  'Report only NEW, ambiguous risks not already in knownFindings, as advice (not verdicts), ' +
  'citing pseudonymous ids as evidence. A human restores real names locally.';

/**
 * 仮名化済みペイロードを決定論的 JSON 文字列にする。キー順は固定 (オブジェクトリテラル順)、
 * 配列順は pseudonymize の安定順を継承するため、同一入力 → 同一出力。
 */
export function serializeAuditPayload(input: {
  graph: PseudoGuild;
  findings: readonly PseudoFinding[];
}): string {
  const payload: AuditPayload = {
    note: PAYLOAD_NOTE,
    graph: input.graph,
    knownFindings: input.findings,
  };
  return JSON.stringify(payload, null, 2);
}

/** 対応表をローカル file 用の JSON にする。LLM には渡さない。 */
export function serializeMapping(mapping: PseudonymMapping): string {
  return JSON.stringify(mapping, null, 2);
}

// ---------------------------------------------------------------------------
// parseMapping — fail-loud validation for the restore CLI
// ---------------------------------------------------------------------------

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const KINDS: readonly PseudoKind[] = ['role', 'member', 'channel'];

function isPseudoKind(v: unknown): v is PseudoKind {
  return typeof v === 'string' && (KINDS as readonly string[]).includes(v);
}

function parseEntry(raw: unknown, index: number): MappingEntry {
  const ctx = `entries[${String(index)}]`;
  if (!isPlainObject(raw)) {
    throw new Error(`warden: ${ctx} must be a plain object`);
  }
  const { pseudonym, realId, kind, realName } = raw;
  if (typeof pseudonym !== 'string' || pseudonym === '') {
    throw new Error(`warden: ${ctx}.pseudonym must be a non-empty string`);
  }
  if (typeof realId !== 'string' || realId === '') {
    throw new Error(`warden: ${ctx}.realId must be a non-empty string`);
  }
  if (!isPseudoKind(kind)) {
    throw new Error(`warden: ${ctx}.kind must be one of ${KINDS.join(' / ')}, got ${String(kind)}`);
  }
  if (realName !== undefined && typeof realName !== 'string') {
    throw new Error(`warden: ${ctx}.realName must be a string when present`);
  }
  return realName === undefined
    ? { pseudonym, realId, kind }
    : { pseudonym, realId, kind, realName };
}

/**
 * ローカル対応表 file (`serializeMapping` の出力 → `JSON.parse`) を検証して
 * {@link PseudonymMapping} にする。形・型・kind・仮名重複・実 id 重複を fail-loud で弾く
 * (壊れた対応表での誤復号＝誤った実名提示を防ぐ)。
 */
export function parseMapping(raw: unknown): PseudonymMapping {
  if (!isPlainObject(raw)) {
    throw new Error(`warden: parseMapping expects a plain object, got ${typeof raw}`);
  }
  const { entries } = raw;
  if (!Array.isArray(entries)) {
    throw new Error('warden: mapping.entries must be an array');
  }
  const seenPseudonym = new Set<string>();
  const seenRealId = new Set<string>();
  const result: MappingEntry[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = parseEntry(entries[i], i);
    if (seenPseudonym.has(entry.pseudonym)) {
      throw new Error(`warden: duplicate pseudonym "${entry.pseudonym}" in mapping`);
    }
    if (seenRealId.has(entry.realId)) {
      throw new Error(`warden: duplicate realId in mapping (pseudonym "${entry.pseudonym}")`);
    }
    seenPseudonym.add(entry.pseudonym);
    seenRealId.add(entry.realId);
    result.push(entry);
  }
  return { entries: result };
}
