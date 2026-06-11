import type { Finding, RuleId, Severity } from '../analysis/findings.js';
import { toFlagNames, type PermissionName } from '../domain/permissions.js';
import type { ChannelType, Guild, OverwriteType, Snowflake } from '../domain/types.js';

/**
 * M6 AI 監査層の privacy 核 (ADR-003)。実 guild + M4 findings を **仮名化**して、
 * LLM (Claude Code) に渡せる構造だけを残す。**不変条件**: 仮名化後の出力 (graph +
 * findings) に実 id・実名 (Role.name / Channel.name / Member.displayName) を一切含めない。
 * 実 id↔仮名の対応表 ({@link PseudonymMapping}) は LLM コンテキストの外 (ローカル file) に置き、
 * 復号 (restore.ts) はローカルで行う。純粋・engine 級 (property + mutation でこの不変条件を担保)。
 *
 * 仮名は安定 (同じ入力 → 同じ仮名)・全単射 (実 id 1 つ ↔ 仮名 1 つ)・kind 別連番 (`Role_1` 等)。
 * 権限ビット名は Discord 共通語彙で機微でないため実物のまま残す (監査品質に必須)。
 */

/** 仮名の名前空間。overwrite 対象は type で role / member に振り分ける。 */
export type PseudoKind = 'role' | 'member' | 'channel';

export interface MappingEntry {
  /** e.g. `"Role_1"` — LLM が見る唯一の識別子。 */
  readonly pseudonym: string;
  readonly realId: Snowflake;
  readonly kind: PseudoKind;
  /** 実表示名。**ローカル対応表専用** — 仮名化ペイロードには出さない (復号時に人間へ提示)。 */
  readonly realName?: string;
}

/** 実 id↔仮名の対応表。ローカルの gitignore 済み file に保存し、LLM には渡さない。 */
export interface PseudonymMapping {
  readonly entries: readonly MappingEntry[];
}

export interface PseudoRole {
  readonly id: string;
  readonly permissions: readonly PermissionName[];
  readonly position: number;
}

export interface PseudoOverwrite {
  readonly id: string;
  readonly type: OverwriteType;
  readonly allow: readonly PermissionName[];
  readonly deny: readonly PermissionName[];
}

export interface PseudoChannel {
  readonly id: string;
  readonly type: ChannelType;
  readonly overwrites: readonly PseudoOverwrite[];
  readonly parentId?: string;
}

export interface PseudoMember {
  readonly id: string;
  readonly roleIds: readonly string[];
}

/**
 * 仮名化済みの構造グラフ。名前・実 id を持たない。`@everyone` ロールは
 * {@link everyoneRoleId} で構造的に示す (名前で示さない＝privacy)。
 */
export interface PseudoGuild {
  readonly ownerId: string;
  readonly everyoneRoleId: string;
  readonly roles: readonly PseudoRole[];
  readonly members: readonly PseudoMember[];
  readonly channels: readonly PseudoChannel[];
}

/**
 * 仮名化済みの M4 finding。元 `message` は実 id を埋め込むため**捨てる** (privacy)。
 * ruleId / severity / 仮名 targetIds / 権限名で LLM へ「既知」として伝わる。
 */
export interface PseudoFinding {
  readonly ruleId: RuleId;
  readonly severity: Severity;
  readonly targetIds: readonly string[];
  readonly permissions: readonly PermissionName[];
}

export interface PseudonymizeResult {
  readonly graph: PseudoGuild;
  readonly findings: readonly PseudoFinding[];
  readonly mapping: PseudonymMapping;
}

const KIND_PREFIX: Record<PseudoKind, string> = {
  role: 'Role',
  member: 'Member',
  channel: 'Channel',
};

/**
 * 実 id → 仮名の get-or-mint。**最初に mint した時の kind / name が勝つ**ので、
 * 名前空間の早い順 (roles → members → channels → overwrite 対象) で intern する。
 */
class Pseudonymizer {
  private readonly byId = new Map<Snowflake, MappingEntry>();
  private readonly counters: Record<PseudoKind, number> = { role: 0, member: 0, channel: 0 };

  intern(id: Snowflake, kind: PseudoKind, realName?: string): string {
    const existing = this.byId.get(id);
    if (existing !== undefined) return existing.pseudonym;
    this.counters[kind] += 1;
    const pseudonym = `${KIND_PREFIX[kind]}_${String(this.counters[kind])}`;
    // exactOptionalPropertyTypes: only attach realName when it is a non-empty string.
    const entry: MappingEntry =
      realName === undefined || realName === ''
        ? { pseudonym, realId: id, kind }
        : { pseudonym, realId: id, kind, realName };
    this.byId.set(id, entry);
    return pseudonym;
  }

  /** Resolve an id that MUST already be interned (findings derive from the graph). */
  resolve(id: Snowflake): string {
    const existing = this.byId.get(id);
    if (existing === undefined) {
      // Should be unreachable: every M4 finding target is a graph entity already interned.
      // Fail loud rather than risk leaking a real id or guessing a namespace.
      throw new Error(`warden: pseudonymize found an un-interned id in a finding: ${id}`);
    }
    return existing.pseudonym;
  }

  mapping(): PseudonymMapping {
    return { entries: [...this.byId.values()] };
  }
}

/**
 * 実 guild + M4 findings を仮名化して {@link PseudonymizeResult} を返す。graph と findings は
 * **同一の対応表**を共有する (LLM が graph 内の対象を findings と突き合わせられる)。
 *
 * 名前空間の intern 順序が安定仮名 (`Role_1` 等) を決める。`@everyone` (id === guild.id) は
 * roles パスで intern され、`everyoneRoleId` で再解決して構造的に印を付ける。
 */
export function pseudonymize(guild: Guild, findings: readonly Finding[]): PseudonymizeResult {
  const p = new Pseudonymizer();

  // 1. roles (incl. @everyone where role.id === guild.id)
  const roles: PseudoRole[] = guild.roles.map((role) => ({
    id: p.intern(role.id, 'role', role.name),
    permissions: toFlagNames(role.permissions),
    position: role.position,
  }));

  // 2. members — userId minted as `member`; roleIds resolve to the role pass (intern is safe
  //    for a stale role id, minting a nameless Role_N rather than leaking the real id).
  const members: PseudoMember[] = guild.members.map((member) => ({
    id: p.intern(member.userId, 'member', member.displayName),
    roleIds: member.roleIds.map((rid) => p.intern(rid, 'role')),
  }));

  // 3. owner — usually already interned in (2); else a nameless member pseudonym.
  const ownerId = p.intern(guild.ownerId, 'member');

  // 4. channels + overwrites — overwrite targets minted by `type` (orphans included, so the
  //    AN-ORPHAN-OVERWRITE finding ids are interned before the findings pass).
  const channels: PseudoChannel[] = guild.channels.map((channel) => {
    const overwrites: PseudoOverwrite[] = channel.overwrites.map((ow) => ({
      id: p.intern(ow.id, ow.type === 'role' ? 'role' : 'member'),
      type: ow.type,
      allow: toFlagNames(ow.allow),
      deny: toFlagNames(ow.deny),
    }));
    const base = {
      id: p.intern(channel.id, 'channel', channel.name),
      type: channel.type,
      overwrites,
    };
    return channel.parentId === undefined
      ? base
      : { ...base, parentId: p.intern(channel.parentId, 'channel') };
  });

  // 5. @everyone marker (structural, not by name).
  const everyoneRoleId = p.intern(guild.id, 'role');

  // 6. findings — every target id is a graph entity already interned (resolve fails loud otherwise).
  const pseudoFindings: PseudoFinding[] = findings.map((f) => ({
    ruleId: f.ruleId,
    severity: f.severity,
    targetIds: f.targetIds.map((id) => p.resolve(id)),
    permissions: f.permissions,
  }));

  return {
    graph: { ownerId, everyoneRoleId, roles, members, channels },
    findings: pseudoFindings,
    mapping: p.mapping(),
  };
}
