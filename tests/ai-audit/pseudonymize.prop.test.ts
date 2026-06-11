import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { analyzeGuild } from '../../src/analysis/analyze.js';
import { arbPerms } from '../support/arbitrary.js';
import {
  pseudonymize,
  type PseudoGuild,
  type PseudoFinding,
} from '../../src/ai-audit/pseudonymize.js';
import {
  parseMapping,
  serializeAuditPayload,
  serializeMapping,
} from '../../src/ai-audit/serialize.js';
import type {
  Channel,
  ChannelOverwrite,
  Guild,
  Member,
  Role,
  Snowflake,
} from '../../src/domain/types.js';

/**
 * The privacy contract for M6 (ADR-003): the LLM-facing payload must contain NO real id and
 * NO real name. We generate guilds with DISTINCTIVELY-PREFIXED ids/names so a leak is detectable
 * by substring search, and so a real name can never coincide with a permission flag name (which
 * legitimately appears in the payload) — that would be a test artifact, not a real leak.
 */

// Distinctive prefixes — never substrings of pseudonyms (`Role_N`) or permission flag names.
const GUILD_ID: Snowflake = 'GID_0';
const roleId = (i: number): Snowflake => `RID_${String(i)}`;
const memberId = (i: number): Snowflake => `UID_${String(i)}`;
const channelId = (i: number): Snowflake => `CID_${String(i)}`;
const ORPHAN_ROLE_ID: Snowflake = 'OID_ROLE_404';
const ORPHAN_MEMBER_ID: Snowflake = 'OID_MEMBER_404';
const NON_MEMBER_OWNER: Snowflake = 'OID_OWNER_404';

const arbName = (label: string): fc.Arbitrary<string | undefined> =>
  fc.option(fc.constant(label), { nil: undefined });

/** A realistic guild with names, threads, and (optionally) orphan overwrite targets. */
const arbRealisticGuild: fc.Arbitrary<Guild> = fc
  .record({
    everyonePerms: arbPerms,
    everyoneName: fc.constant<string | undefined>(undefined), // @everyone has no custom name
    extraRoles: fc.array(fc.record({ perms: arbPerms, name: arbName('RNAME') }), { maxLength: 4 }),
    members: fc.array(
      fc.record({
        name: arbName('UNAME'),
        roleSubset: fc.array(fc.nat({ max: 4 }), { maxLength: 4 }),
      }),
      { maxLength: 4 },
    ),
    baseChannels: fc.array(fc.record({ name: arbName('CNAME') }), { minLength: 1, maxLength: 3 }),
    threadCount: fc.nat({ max: 2 }),
    includeOrphanRole: fc.boolean(),
    includeOrphanMember: fc.boolean(),
    ownerIsMember: fc.boolean(),
    owMatrix: arbPerms,
  })
  .map((spec): Guild => {
    const roles: Role[] = [
      spec.everyoneName === undefined
        ? { id: GUILD_ID, permissions: spec.everyonePerms, position: 0 }
        : { id: GUILD_ID, permissions: spec.everyonePerms, position: 0, name: spec.everyoneName },
      ...spec.extraRoles.map((r, i): Role => {
        const base = { id: roleId(i + 1), permissions: r.perms, position: i + 1 };
        return r.name === undefined ? base : { ...base, name: r.name };
      }),
    ];
    const realRoleIds = roles.map((r) => r.id);

    const members: Member[] = spec.members.map((m, i): Member => {
      const roleIds = [...new Set(m.roleSubset.map((n) => realRoleIds[n % realRoleIds.length]!))];
      const base = { userId: memberId(i + 1), roleIds };
      return m.name === undefined ? base : { ...base, displayName: m.name };
    });
    const realMemberIds = members.map((m) => m.userId);

    const overwrites: ChannelOverwrite[] = [
      { id: GUILD_ID, type: 'role', allow: spec.owMatrix, deny: 0n },
      ...(realRoleIds[1] !== undefined
        ? [{ id: realRoleIds[1], type: 'role' as const, allow: 0n, deny: spec.owMatrix }]
        : []),
      ...(spec.includeOrphanRole
        ? [{ id: ORPHAN_ROLE_ID, type: 'role' as const, allow: spec.owMatrix, deny: 0n }]
        : []),
      ...(spec.includeOrphanMember
        ? [{ id: ORPHAN_MEMBER_ID, type: 'member' as const, allow: 0n, deny: spec.owMatrix }]
        : []),
      ...(realMemberIds[0] !== undefined
        ? [{ id: realMemberIds[0], type: 'member' as const, allow: spec.owMatrix, deny: 0n }]
        : []),
    ];

    const baseChannels: Channel[] = spec.baseChannels.map((c, i): Channel => {
      const base = {
        id: channelId(i + 1),
        type: 'text' as const,
        overwrites: i === 0 ? overwrites : [],
      };
      return c.name === undefined ? base : { ...base, name: c.name };
    });
    const threads: Channel[] = Array.from(
      { length: spec.threadCount },
      (_, i): Channel => ({
        id: channelId(100 + i),
        type: 'thread',
        overwrites: [],
        parentId: channelId(1),
      }),
    );

    return {
      id: GUILD_ID,
      ownerId:
        spec.ownerIsMember && realMemberIds[0] !== undefined ? realMemberIds[0] : NON_MEMBER_OWNER,
      roles,
      members,
      channels: [...baseChannels, ...threads],
    };
  });

/** Every real id present anywhere in the guild. */
function realIds(g: Guild): Set<string> {
  const ids = new Set<string>([g.id, g.ownerId]);
  for (const r of g.roles) ids.add(r.id);
  for (const m of g.members) {
    ids.add(m.userId);
    for (const rid of m.roleIds) ids.add(rid);
  }
  for (const c of g.channels) {
    ids.add(c.id);
    if (c.parentId !== undefined) ids.add(c.parentId);
    for (const ow of c.overwrites) ids.add(ow.id);
  }
  return ids;
}

/** Every real (custom) name present anywhere in the guild. */
function realNames(g: Guild): string[] {
  const names: string[] = [];
  for (const r of g.roles) if (r.name !== undefined) names.push(r.name);
  for (const m of g.members) if (m.displayName !== undefined) names.push(m.displayName);
  for (const c of g.channels) if (c.name !== undefined) names.push(c.name);
  return names;
}

/** Every pseudonym referenced anywhere in the graph + pseudo findings (must be reversible). */
function pseudonymsUsed(graph: PseudoGuild, findings: readonly PseudoFinding[]): Set<string> {
  const used = new Set<string>([graph.ownerId, graph.everyoneRoleId]);
  for (const r of graph.roles) used.add(r.id);
  for (const m of graph.members) {
    used.add(m.id);
    for (const rid of m.roleIds) used.add(rid);
  }
  for (const c of graph.channels) {
    used.add(c.id);
    if (c.parentId !== undefined) used.add(c.parentId);
    for (const ow of c.overwrites) used.add(ow.id);
  }
  for (const f of findings) for (const t of f.targetIds) used.add(t);
  return used;
}

describe('pseudonymize — privacy invariant (the M6 safety contract)', () => {
  it('the LLM payload contains NO real id and NO real name', () => {
    fc.assert(
      fc.property(arbRealisticGuild, (guild) => {
        const { findings } = analyzeGuild(guild, { complete: true });
        const result = pseudonymize(guild, findings);
        const payload = serializeAuditPayload({ graph: result.graph, findings: result.findings });

        for (const id of realIds(guild)) expect(payload.includes(id)).toBe(false);
        for (const name of realNames(guild)) expect(payload.includes(name)).toBe(false);
      }),
    );
  });

  it('mapping is bijective: distinct real ids ↔ distinct pseudonyms', () => {
    fc.assert(
      fc.property(arbRealisticGuild, (guild) => {
        const { findings } = analyzeGuild(guild, { complete: true });
        const { mapping } = pseudonymize(guild, findings);
        const reals = new Set(mapping.entries.map((e) => e.realId));
        const pseudos = new Set(mapping.entries.map((e) => e.pseudonym));
        expect(reals.size).toBe(mapping.entries.length);
        expect(pseudos.size).toBe(mapping.entries.length);
      }),
    );
  });

  it('every pseudonym used in graph + findings is in the mapping (restore can reverse all)', () => {
    fc.assert(
      fc.property(arbRealisticGuild, (guild) => {
        const { findings } = analyzeGuild(guild, { complete: true });
        const result = pseudonymize(guild, findings);
        const known = new Set(result.mapping.entries.map((e) => e.pseudonym));
        for (const p of pseudonymsUsed(result.graph, result.findings)) {
          expect(known.has(p)).toBe(true);
        }
      }),
    );
  });

  it('@everyone (id === guild.id) maps to the structural everyoneRoleId, kind role', () => {
    fc.assert(
      fc.property(arbRealisticGuild, (guild) => {
        const { findings } = analyzeGuild(guild, { complete: true });
        const { graph, mapping } = pseudonymize(guild, findings);
        const everyone = mapping.entries.find((e) => e.realId === guild.id);
        expect(everyone?.kind).toBe('role');
        expect(everyone?.pseudonym).toBe(graph.everyoneRoleId);
      }),
    );
  });

  it('is deterministic: same input → identical payload and mapping', () => {
    fc.assert(
      fc.property(arbRealisticGuild, (guild) => {
        const { findings } = analyzeGuild(guild, { complete: true });
        const a = pseudonymize(guild, findings);
        const b = pseudonymize(guild, findings);
        expect(serializeAuditPayload({ graph: a.graph, findings: a.findings })).toBe(
          serializeAuditPayload({ graph: b.graph, findings: b.findings }),
        );
        expect(serializeMapping(a.mapping)).toBe(serializeMapping(b.mapping));
      }),
    );
  });

  it('mapping round-trips through serialize → parse', () => {
    fc.assert(
      fc.property(arbRealisticGuild, (guild) => {
        const { findings } = analyzeGuild(guild, { complete: true });
        const { mapping } = pseudonymize(guild, findings);
        expect(parseMapping(JSON.parse(serializeMapping(mapping)))).toEqual(mapping);
      }),
    );
  });
});
