import { describe, expect, it } from 'vitest';
import { analyzeGuild } from '../../src/analysis/analyze.js';
import type { AnalysisResult, Finding, RuleId } from '../../src/analysis/findings.js';
import type { Guild } from '../../src/domain/types.js';
import { channel, guild, member, overwrite, perms, role } from '../support/builders.js';

const NONE = 0n;
const ruled = (r: AnalysisResult, id: RuleId): Finding[] =>
  r.findings.filter((f) => f.ruleId === id);

describe('AN-OVERBROAD', () => {
  it('flags @everyone guild-scoped danger as high and channel-overridable as medium', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel', 'Administrator', 'MentionEveryone'),
      members: [member('u1', [])],
      channels: [],
    });
    const findings = ruled(analyzeGuild(g, { complete: true }), 'AN-OVERBROAD');
    const high = findings.find((f) => f.severity === 'high');
    const medium = findings.find((f) => f.severity === 'medium');
    expect(high?.permissions).toEqual(['Administrator']);
    expect(high?.targetIds).toEqual(['g']);
    expect(high?.message).toContain('@everyone');
    expect(medium?.permissions).toEqual(['MentionEveryone']);
    expect(medium?.targetIds).toEqual(['g']);
    expect(medium?.message).toContain('@everyone');
    // @everyone is never reported as a dead role even with no members listing it.
    expect(ruled(analyzeGuild(g, { complete: true }), 'AN-DEAD-ROLE')).toHaveLength(0);
  });

  it('detects @everyone over-broad even when @everyone is not the first role', () => {
    const g: Guild = {
      id: 'g',
      ownerId: 'nobody',
      roles: [role('other', perms('ViewChannel'), 1), role('g', perms('Administrator'), 0)],
      members: [member('u1', [])],
      channels: [],
    };
    const high = ruled(analyzeGuild(g, { complete: true }), 'AN-OVERBROAD').find(
      (f) => f.severity === 'high',
    );
    expect(high?.targetIds).toEqual(['g']);
  });

  it('no @everyone finding when @everyone holds nothing dangerous', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel', 'SendMessages'),
      members: [member('u1', [])],
      channels: [],
    });
    expect(ruled(analyzeGuild(g, { complete: true }), 'AN-OVERBROAD')).toHaveLength(0);
  });

  it('flags a dangerous role held by ALL members; not one held by some', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      roles: [role('common', perms('BanMembers')), role('partial', perms('KickMembers'))],
      members: [member('u1', ['common', 'partial']), member('u2', ['common'])],
      channels: [],
    });
    const findings = ruled(analyzeGuild(g, { complete: true }), 'AN-OVERBROAD');
    expect(findings).toHaveLength(1);
    expect(findings[0]?.targetIds).toEqual(['common']);
    expect(findings[0]?.severity).toBe('high');
    expect(findings[0]?.permissions).toEqual(['BanMembers']);
    expect(findings[0]?.message).toContain('common');
  });

  it('does not treat any role as held-by-all when there are zero members', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      roles: [role('danger', perms('BanMembers'))],
      members: [],
      channels: [],
    });
    expect(ruled(analyzeGuild(g, { complete: true }), 'AN-OVERBROAD')).toHaveLength(0);
  });
});

describe('AN-ESCALATION (member-aware)', () => {
  it('uses the HIGHEST role position as the ceiling, not the ManageRoles role position', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      roles: [
        role('lowmod', perms('ManageRoles'), 1),
        role('danger', perms('BanMembers'), 5),
        role('decor', NONE, 10),
      ],
      members: [member('u1', ['lowmod', 'decor']), member('u2', ['danger'])],
      channels: [],
    });
    const esc = ruled(analyzeGuild(g, { complete: true }), 'AN-ESCALATION');
    expect(esc).toHaveLength(1);
    expect(esc[0]?.targetIds).toEqual(['u1', 'danger']);
    expect(esc[0]?.permissions).toEqual(['BanMembers']);
    expect(esc[0]?.severity).toBe('high');
    expect(esc[0]?.message).toContain('u1');
    expect(esc[0]?.message).toContain('danger');
  });

  it('boundary: a role AT the ceiling is not assignable; one just below is', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      roles: [
        role('mod', perms('ManageRoles'), 5),
        role('atceiling', perms('BanMembers'), 5),
        role('below', perms('KickMembers'), 4),
      ],
      members: [member('u1', ['mod']), member('u2', ['atceiling']), member('u3', ['below'])],
      channels: [],
    });
    const esc = ruled(analyzeGuild(g, { complete: true }), 'AN-ESCALATION');
    expect(esc).toHaveLength(1);
    expect(esc[0]?.targetIds).toEqual(['u1', 'below']);
  });

  it('ceiling = highest HELD role, independent of iteration order and unheld roles', () => {
    const g: Guild = {
      id: 'g',
      ownerId: 'nobody',
      roles: [
        role('g', perms('ViewChannel'), 0),
        role('big', perms('ManageRoles'), 10), // held, high, grants ManageRoles
        role('small', perms(), 3), // held, low (iterated after big)
        role('unheldHigh', perms('BanMembers'), 50), // not held by u1, above the real ceiling
        role('midhigh', perms('ManageGuild'), 30), // not held, above ceiling (10) — must NOT be flagged
        role('target', perms('KickMembers'), 5), // below ceiling — must be flagged
      ],
      members: [member('u1', ['big', 'small']), member('u2', ['unheldHigh', 'midhigh', 'target'])],
      channels: [],
    };
    const targets = ruled(analyzeGuild(g, { complete: true }), 'AN-ESCALATION').map(
      (f) => f.targetIds[1],
    );
    expect(targets).toEqual(['target']); // ceiling is 10 (big); only 'target'(5) is below it
  });

  it('does not flag a role the member already holds, nor members without ManageRoles', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      roles: [
        role('mod', perms('ManageRoles', 'BanMembers'), 5),
        role('low', perms('KickMembers'), 1),
      ],
      members: [member('u1', ['mod', 'low']), member('u2', ['low'])],
      channels: [],
    });
    expect(ruled(analyzeGuild(g, { complete: true }), 'AN-ESCALATION')).toHaveLength(0);
  });

  it('owner produces no escalation (already has everything)', () => {
    const g = guild({
      ownerId: 'u1',
      everyone: perms('ViewChannel'),
      roles: [role('danger', perms('BanMembers'), 1)],
      members: [member('u1', []), member('u2', ['danger'])],
      channels: [],
    });
    expect(ruled(analyzeGuild(g, { complete: true }), 'AN-ESCALATION')).toHaveLength(0);
  });

  it('Administrator reachability is MEDIUM/[未接地], never HIGH (admin-role assignment ungrounded)', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      roles: [role('mod', perms('ManageRoles'), 5), role('adminRole', perms('Administrator'), 1)],
      members: [member('u1', ['mod']), member('u2', ['adminRole'])],
      channels: [],
    });
    const esc = ruled(analyzeGuild(g, { complete: true }), 'AN-ESCALATION');
    expect(esc).toHaveLength(1);
    expect(esc[0]?.severity).toBe('medium');
    expect(esc[0]?.permissions).toEqual(['Administrator']);
    expect(esc[0]?.message).toContain('未接地');
    expect(esc.some((f) => f.severity === 'high')).toBe(false);
  });

  it('a role granting both non-admin danger and Administrator → HIGH (non-admin) + MEDIUM (admin)', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      roles: [
        role('mod', perms('ManageRoles'), 5),
        role('both', perms('BanMembers', 'Administrator'), 1),
      ],
      members: [member('u1', ['mod']), member('u2', ['both'])],
      channels: [],
    });
    const esc = ruled(analyzeGuild(g, { complete: true }), 'AN-ESCALATION').filter(
      (f) => f.targetIds[1] === 'both',
    );
    expect(esc.map((f) => f.severity).sort()).toEqual(['high', 'medium']);
    expect(esc.find((f) => f.severity === 'high')?.permissions).toEqual(['BanMembers']);
    expect(esc.find((f) => f.severity === 'medium')?.permissions).toEqual(['Administrator']);
  });
});

describe('AN-ORPHAN-OVERWRITE', () => {
  it('flags overwrites targeting a non-existent role or departed member', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      roles: [role('real', NONE, 1)],
      members: [member('u1', [])],
      channels: [
        channel('c1', 'text', [
          overwrite('ghost-role', 'role', NONE, perms('SendMessages')),
          overwrite('leaver', 'member', perms('ManageMessages'), NONE),
          overwrite('real', 'role', NONE, NONE),
          overwrite('u1', 'member', NONE, NONE),
        ]),
      ],
    });
    const orphans = ruled(analyzeGuild(g, { complete: true }), 'AN-ORPHAN-OVERWRITE');
    expect(orphans.map((f) => f.targetIds[1]).sort()).toEqual(['ghost-role', 'leaver']);
    const ghost = orphans.find((f) => f.targetIds[1] === 'ghost-role');
    expect(ghost?.severity).toBe('low');
    expect(ghost?.targetIds[0]).toBe('c1');
    expect(ghost?.message).toContain('ghost-role');
  });

  it('skips member-target orphans when the snapshot is incomplete', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      members: [member('u1', [])],
      channels: [
        channel('c1', 'text', [
          overwrite('ghost-role', 'role', NONE, NONE),
          overwrite('leaver', 'member', NONE, NONE),
        ]),
      ],
    });
    const orphans = ruled(analyzeGuild(g, { complete: false }), 'AN-ORPHAN-OVERWRITE');
    expect(orphans.map((f) => f.targetIds[1])).toEqual(['ghost-role']);
  });
});

describe('AN-DEAD-ROLE', () => {
  it('flags a dangerous role with zero members; not one with members or a safe role', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      roles: [
        role('dead', perms('BanMembers'), 3),
        role('alive', perms('KickMembers'), 2),
        role('harmless', perms('ViewChannel'), 1),
      ],
      members: [member('u1', ['alive'])],
      channels: [],
    });
    const dead = ruled(analyzeGuild(g, { complete: true }), 'AN-DEAD-ROLE');
    expect(dead).toHaveLength(1);
    expect(dead[0]?.targetIds).toEqual(['dead']);
    expect(dead[0]?.severity).toBe('low');
    expect(dead[0]?.permissions).toEqual(['BanMembers']);
    expect(dead[0]?.message).toContain('dead');
  });

  it('does not flag a dangerous role once it has even one member', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      roles: [role('held', perms('BanMembers'), 1)],
      members: [member('u1', ['held'])],
      channels: [],
    });
    expect(ruled(analyzeGuild(g, { complete: true }), 'AN-DEAD-ROLE')).toHaveLength(0);
  });
});

describe('completeness contract', () => {
  it('skips member-dependent detectors (listing them) when incomplete; @everyone over-broad still runs', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel', 'Administrator'),
      roles: [role('mod', perms('ManageRoles'), 5), role('danger', perms('BanMembers'), 1)],
      members: [member('u1', ['mod'])],
      channels: [],
    });
    const result = analyzeGuild(g, { complete: false });
    expect(ruled(result, 'AN-OVERBROAD').length).toBeGreaterThan(0);
    expect(ruled(result, 'AN-ESCALATION')).toHaveLength(0);
    expect(ruled(result, 'AN-DEAD-ROLE')).toHaveLength(0);
    expect(result.skipped).toEqual([
      'AN-ESCALATION (member-aware)',
      'AN-DEAD-ROLE',
      'AN-ORPHAN-OVERWRITE (member targets)',
      'AN-OVERBROAD (all-member-held roles)',
    ]);
  });

  it('reports no skips when complete', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      members: [member('u1', [])],
      channels: [],
    });
    expect(analyzeGuild(g, { complete: true }).skipped).toEqual([]);
  });

  it('throws on a guild missing its @everyone role (malformed input)', () => {
    const malformed: Guild = { id: 'g', ownerId: 'nobody', roles: [], members: [], channels: [] };
    expect(() => analyzeGuild(malformed, { complete: true })).toThrow(/@everyone/);
  });

  it.each([true, false])(
    'every finding is a well-formed object with a known ruleId (complete=%s)',
    (complete) => {
      const g = guild({
        ownerId: 'nobody',
        everyone: perms('ViewChannel', 'Administrator'),
        roles: [role('mod', perms('ManageRoles'), 5), role('dead', perms('BanMembers'), 1)],
        members: [member('u1', ['mod'])],
        channels: [
          channel('c1', 'text', [
            overwrite('ghost', 'role', NONE, NONE),
            overwrite('leaver', 'member', NONE, NONE),
          ]),
        ],
      });
      const ids: RuleId[] = [
        'AN-OVERBROAD',
        'AN-ESCALATION',
        'AN-ORPHAN-OVERWRITE',
        'AN-DEAD-ROLE',
      ];
      const { findings } = analyzeGuild(g, { complete });
      expect(findings.length).toBeGreaterThan(0);
      for (const f of findings) {
        expect(ids).toContain(f.ruleId);
        expect(typeof f.message).toBe('string');
      }
    },
  );
});
