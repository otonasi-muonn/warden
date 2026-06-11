import { describe, expect, it } from 'vitest';
import { parseDesired } from '../../src/operate/desired.js';
import { computeDiff, type Diff } from '../../src/operate/diff.js';
import { applyDiff } from '../../src/operate/apply-in-memory.js';
import { evaluateSafety } from '../../src/operate/guard.js';
import type { Guild, Role } from '../../src/domain/types.js';
import { guild, member, perms, role } from '../support/builders.js';

// ---------------------------------------------------------------------------
// desired.ts — member parsing (ADR-005)
// ---------------------------------------------------------------------------

describe('parseDesired — members', () => {
  it('parses a members section into absolute desired role sets', () => {
    const d = parseDesired({ guildId: 'g', members: [{ id: 'u1', roleIds: ['r1', 'r2'] }] });
    expect(d.members).toEqual([{ id: 'u1', roleIds: ['r1', 'r2'] }]);
  });

  it('defaults members to [] when absent', () => {
    expect(parseDesired({ guildId: 'g' }).members).toEqual([]);
  });

  it.each([
    ['members not array', { guildId: 'g', members: 'x' }, /members must be an array/],
    ['entry not object', { guildId: 'g', members: [1] }, /must be a plain object/],
    ['empty id', { guildId: 'g', members: [{ id: '', roleIds: [] }] }, /id must be a non-empty/],
    [
      'roleIds not array',
      { guildId: 'g', members: [{ id: 'u1', roleIds: 'x' }] },
      /roleIds must be an array/,
    ],
    [
      'non-string roleId',
      { guildId: 'g', members: [{ id: 'u1', roleIds: [1] }] },
      /non-string or empty/,
    ],
    [
      '@everyone in roleIds',
      { guildId: 'g', members: [{ id: 'u1', roleIds: ['g'] }] },
      /@everyone/,
    ],
    [
      'dup roleId',
      { guildId: 'g', members: [{ id: 'u1', roleIds: ['r1', 'r1'] }] },
      /duplicate role id/,
    ],
    [
      'dup member id',
      {
        guildId: 'g',
        members: [
          { id: 'u1', roleIds: [] },
          { id: 'u1', roleIds: [] },
        ],
      },
      /duplicate member id/,
    ],
  ])('rejects %s', (_label, input, pattern) => {
    expect(() => parseDesired(input)).toThrow(pattern);
  });
});

// ---------------------------------------------------------------------------
// diff.ts — MemberRolesChange
// ---------------------------------------------------------------------------

const liveBase = guild({
  ownerId: 'owner',
  everyone: 0n,
  roles: [role('r1', 0n, 1), role('r2', 0n, 2)],
  members: [member('u1', ['r1'])],
  channels: [],
});

describe('computeDiff — members', () => {
  it('emits rolesAdded / rolesRemoved as the delta vs live', () => {
    const diff = computeDiff(
      liveBase,
      parseDesired({ guildId: 'g', members: [{ id: 'u1', roleIds: ['r2'] }] }),
    );
    const change = diff.changes.find((c) => c.kind === 'member-roles');
    expect(change).toEqual({
      kind: 'member-roles',
      userId: 'u1',
      rolesAdded: ['r2'],
      rolesRemoved: ['r1'],
    });
  });

  it('emits no change when the role set already matches', () => {
    const diff = computeDiff(
      liveBase,
      parseDesired({ guildId: 'g', members: [{ id: 'u1', roleIds: ['r1'] }] }),
    );
    expect(diff.changes.some((c) => c.kind === 'member-roles')).toBe(false);
  });

  it('marks a member absent from live as a MissingTarget', () => {
    const diff = computeDiff(
      liveBase,
      parseDesired({ guildId: 'g', members: [{ id: 'ghost', roleIds: [] }] }),
    );
    expect(diff.changes).toContainEqual({
      kind: 'missing-target',
      targetType: 'member',
      id: 'ghost',
    });
  });
});

// ---------------------------------------------------------------------------
// apply-in-memory.ts — member overlay
// ---------------------------------------------------------------------------

describe('applyDiff — members', () => {
  it('updates the member roleIds (added present, removed absent)', () => {
    const diff = computeDiff(
      liveBase,
      parseDesired({ guildId: 'g', members: [{ id: 'u1', roleIds: ['r2'] }] }),
    );
    const out = applyDiff(liveBase, diff);
    const u1 = out.members.find((m) => m.userId === 'u1');
    expect(u1?.roleIds).toEqual(['r2']);
  });

  it('leaves members not mentioned by the diff unchanged', () => {
    const diff = computeDiff(
      liveBase,
      parseDesired({ guildId: 'g', roles: [{ id: 'r1', permissions: [] }] }),
    );
    expect(applyDiff(liveBase, diff).members).toEqual(liveBase.members);
  });

  it('does not duplicate a role the member already holds (manual change with overlapping add)', () => {
    const diff: Diff = {
      changes: [{ kind: 'member-roles', userId: 'u1', rolesAdded: ['r1', 'r2'], rolesRemoved: [] }],
    };
    const u1 = applyDiff(liveBase, diff).members.find((m) => m.userId === 'u1');
    expect(u1?.roleIds).toEqual(['r1', 'r2']); // r1 kept once, r2 appended
  });
});

// ---------------------------------------------------------------------------
// guard.ts — member assignment feasibility + danger (ADR-005)
// ---------------------------------------------------------------------------

/** Live guild with a bot holding a high role (position 10) so assignments below it are feasible. */
function liveWithBot(
  extraRoles: readonly Role[],
  members: { id: string; roleIds: string[] }[],
): Guild {
  return guild({
    ownerId: 'owner',
    everyone: 0n,
    roles: [role('rbot', 0n, 10), ...extraRoles],
    members: [member('bot', ['rbot']), ...members.map((m) => member(m.id, m.roleIds))],
    channels: [],
  });
}

const BOT = { botUserId: 'bot' };

function evalGrant(live: Guild, userId: string, roleIds: string[]) {
  const diff = computeDiff(
    live,
    parseDesired({ guildId: 'g', members: [{ id: userId, roleIds }] }),
  );
  return { diff, report: evaluateSafety(live, applyDiff(live, diff), diff, BOT) };
}

describe('evaluateSafety — member role assignment', () => {
  it('a safe role below the bot, not managed → no infeasible, no danger', () => {
    const live = liveWithBot([role('r1', perms('AddReactions'), 1)], [{ id: 'u1', roleIds: [] }]);
    const { report } = evalGrant(live, 'u1', ['r1']);
    expect(report.infeasible).toEqual([]);
    expect(report.dangerWarnings).toEqual([]);
  });

  it('granting a role carrying a DANGEROUS perm → danger warning + requiresTwoStepConfirm', () => {
    const live = liveWithBot([role('rban', perms('BanMembers'), 1)], [{ id: 'u1', roleIds: [] }]);
    const { report } = evalGrant(live, 'u1', ['rban']);
    const w = report.dangerWarnings.find((x) => x.kind === 'member-roles');
    expect(w?.targetId).toBe('u1');
    expect(w?.permissions).toContain('BanMembers');
    expect(report.requiresTwoStepConfirm).toBe(true);
  });

  it('granting a managed role → infeasible managed-role', () => {
    const managed: Role = { id: 'rint', permissions: 0n, position: 1, managed: true };
    const live = liveWithBot([managed], [{ id: 'u1', roleIds: [] }]);
    const { report } = evalGrant(live, 'u1', ['rint']);
    expect(report.infeasible).toContainEqual(
      expect.objectContaining({ reason: 'managed-role', targetId: 'rint' }),
    );
  });

  it('granting a role at/above the bot’s highest → infeasible role-above-bot', () => {
    const high: Role = { id: 'rhigh', permissions: 0n, position: 10, managed: false }; // == bot highest
    const live = liveWithBot([high], [{ id: 'u1', roleIds: [] }]);
    const { report } = evalGrant(live, 'u1', ['rhigh']);
    expect(report.infeasible).toContainEqual(
      expect.objectContaining({ reason: 'role-above-bot', targetId: 'rhigh' }),
    );
  });

  it('granting a role that does not exist on the live guild → infeasible missing-target', () => {
    const live = liveWithBot([], [{ id: 'u1', roleIds: [] }]);
    const { report } = evalGrant(live, 'u1', ['ghostRole']);
    expect(report.infeasible).toContainEqual(
      expect.objectContaining({ reason: 'missing-target', targetId: 'ghostRole' }),
    );
  });

  it('a managed role the member holds but desired omits is NOT removed (like @everyone)', () => {
    const managed: Role = { id: 'rint', permissions: 0n, position: 1, managed: true };
    const live = liveWithBot([managed], [{ id: 'u1', roleIds: ['rint'] }]);
    const { diff, report } = evalGrant(live, 'u1', []); // desired omits the managed role
    // No removal is even emitted, so nothing is infeasible — the booster/integration role is left alone.
    expect(diff.changes.some((c) => c.kind === 'member-roles')).toBe(false);
    expect(report.infeasible).toEqual([]);
  });

  it('removing a normal role below the bot is feasible (emitted, no infeasible)', () => {
    const live = liveWithBot(
      [role('r1', perms('AddReactions'), 1)],
      [{ id: 'u1', roleIds: ['r1'] }],
    );
    const { diff, report } = evalGrant(live, 'u1', []); // desired removes r1
    expect(
      diff.changes.some((c) => c.kind === 'member-roles' && c.rolesRemoved.includes('r1')),
    ).toBe(true);
    expect(report.infeasible).toEqual([]);
  });

  it('anomaly-delta: granting a ManageRoles role that opens an escalation path → new AN-ESCALATION', () => {
    // u1 gains rMod (ManageRoles, pos 2); rDanger (BanMembers, pos 1) sits below → u1 can now assign it.
    const live = liveWithBot(
      [role('rmod', perms('ManageRoles'), 2), role('rdanger', perms('BanMembers'), 1)],
      [{ id: 'u1', roleIds: [] }],
    );
    const { report } = evalGrant(live, 'u1', ['rmod']);
    expect(report.newAnomalies.some((f) => f.ruleId === 'AN-ESCALATION')).toBe(true);
  });
});
