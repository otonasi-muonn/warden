import { describe, expect, it } from 'vitest';
import { analyzeGuild } from '../../src/analysis/analyze.js';
import type { Finding } from '../../src/analysis/findings.js';
import { pseudonymize } from '../../src/ai-audit/pseudonymize.js';
import type { Guild } from '../../src/domain/types.js';
import { channel, guild, member, overwrite, perms, role } from '../support/builders.js';

describe('pseudonymize — structure', () => {
  it('marks @everyone (id === guild.id) structurally via everyoneRoleId', () => {
    const g = guild({
      ownerId: 'u1',
      everyone: perms('ViewChannel'),
      members: [member('u1')],
      channels: [],
    });
    const { graph, mapping } = pseudonymize(g, []);
    const everyone = mapping.entries.find((e) => e.realId === 'g');
    expect(everyone?.pseudonym).toBe(graph.everyoneRoleId);
    expect(everyone?.kind).toBe('role');
  });

  it('preserves real permission flag names and role positions in the graph', () => {
    const g = guild({
      ownerId: 'u1',
      everyone: 0n,
      roles: [role('r1', perms('ManageRoles', 'BanMembers'), 5)],
      members: [member('u1', ['r1'])],
      channels: [],
    });
    const { graph } = pseudonymize(g, []);
    const r1 = graph.roles.find((r) => r.position === 5);
    expect(r1?.permissions).toEqual(expect.arrayContaining(['ManageRoles', 'BanMembers']));
  });

  it('a member sharing a role reuses that role’s pseudonym (stable within a run)', () => {
    const g = guild({
      ownerId: 'u1',
      everyone: 0n,
      roles: [role('r1', 0n, 1)],
      members: [member('u1', ['r1'])],
      channels: [],
    });
    const { graph, mapping } = pseudonymize(g, []);
    const r1Pseudo = mapping.entries.find((e) => e.realId === 'r1')?.pseudonym;
    expect(graph.members[0]?.roleIds).toContain(r1Pseudo);
  });

  it('pseudonymizes thread parentId to the parent channel’s pseudonym', () => {
    const g = guild({
      ownerId: 'u1',
      everyone: 0n,
      members: [member('u1')],
      channels: [channel('c1', 'text'), channel('t1', 'thread', [], 'c1')],
    });
    const { graph, mapping } = pseudonymize(g, []);
    const c1Pseudo = mapping.entries.find((e) => e.realId === 'c1')?.pseudonym;
    const thread = graph.channels.find((c) => c.type === 'thread');
    expect(thread?.parentId).toBe(c1Pseudo);
  });

  it('mints a member pseudonym for an owner who is not in the member list', () => {
    const g = guild({ ownerId: 'ghost', everyone: 0n, members: [member('u1')], channels: [] });
    const { graph, mapping } = pseudonymize(g, []);
    const owner = mapping.entries.find((e) => e.realId === 'ghost');
    expect(owner?.kind).toBe('member');
    expect(graph.ownerId).toBe(owner?.pseudonym);
  });

  it('records realName only when present (nameless entities omit it)', () => {
    const named: Guild = {
      id: 'g',
      ownerId: 'u1',
      roles: [{ id: 'g', permissions: 0n, position: 0 }],
      members: [{ userId: 'u1', roleIds: [], displayName: 'Alice' }],
      channels: [{ id: 'c1', type: 'text', overwrites: [], name: 'general' }],
    };
    const { mapping } = pseudonymize(named, []);
    expect(mapping.entries.find((e) => e.realId === 'u1')?.realName).toBe('Alice');
    expect(mapping.entries.find((e) => e.realId === 'c1')?.realName).toBe('general');
    // @everyone has no custom name → realName omitted.
    expect(mapping.entries.find((e) => e.realId === 'g')?.realName).toBeUndefined();
  });

  it('treats an empty-string name as nameless (realName omitted, not stored as "")', () => {
    const g: Guild = {
      id: 'g',
      ownerId: 'u1',
      roles: [{ id: 'g', permissions: 0n, position: 0 }],
      members: [{ userId: 'u1', roleIds: [], displayName: '' }],
      channels: [{ id: 'c1', type: 'text', overwrites: [], name: '' }],
    };
    const { mapping } = pseudonymize(g, []);
    expect(mapping.entries.find((e) => e.realId === 'u1')?.realName).toBeUndefined();
    expect(mapping.entries.find((e) => e.realId === 'c1')?.realName).toBeUndefined();
  });
});

describe('pseudonymize — orphans and findings', () => {
  it('interns orphan overwrite targets (no real id leaks) and resolves the AN-ORPHAN-OVERWRITE finding', () => {
    const g = guild({
      ownerId: 'u1',
      everyone: 0n,
      members: [member('u1')],
      channels: [
        channel('c1', 'text', [
          overwrite('ghostRole', 'role', perms('ViewChannel'), 0n),
          overwrite('ghostMember', 'member', 0n, perms('SendMessages')),
        ]),
      ],
    });
    const { findings } = analyzeGuild(g, { complete: true });
    // sanity: the analyzer flagged both orphans
    expect(findings.filter((f) => f.ruleId === 'AN-ORPHAN-OVERWRITE')).toHaveLength(2);

    const result = pseudonymize(g, findings);
    const ghostRole = result.mapping.entries.find((e) => e.realId === 'ghostRole');
    const ghostMember = result.mapping.entries.find((e) => e.realId === 'ghostMember');
    expect(ghostRole?.kind).toBe('role');
    expect(ghostMember?.kind).toBe('member');
    // the finding's pseudo target ids are all real pseudonyms (resolve did not throw)
    for (const f of result.findings)
      for (const t of f.targetIds) expect(t).toMatch(/^(Role|Member|Channel)_\d+$/);
  });

  it('drops the original finding message (it embeds real ids)', () => {
    const g = guild({
      ownerId: 'u1',
      everyone: perms('Administrator'),
      members: [member('u1')],
      channels: [],
    });
    const { findings } = analyzeGuild(g, { complete: true });
    expect(findings.length).toBeGreaterThan(0);
    const { findings: pf } = pseudonymize(g, findings);
    for (const f of pf) expect(f).not.toHaveProperty('message');
  });

  it('fails loud when a finding references an id absent from the guild (un-interned)', () => {
    const g = guild({ ownerId: 'u1', everyone: 0n, members: [member('u1')], channels: [] });
    const bogus: Finding = {
      ruleId: 'AN-OVERBROAD',
      severity: 'high',
      targetIds: ['NOT_IN_GUILD'],
      permissions: [],
      message: 'bogus finding referencing an id absent from the guild',
    };
    expect(() => pseudonymize(g, [bogus])).toThrow(/un-interned/);
  });
});
