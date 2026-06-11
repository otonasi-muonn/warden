import { describe, expect, it } from 'vitest';
import { fromFlagNames, NONE, type PermissionName } from '../../src/domain/permissions.js';
import type { Diff } from '../../src/operate/diff.js';
import { evaluateSafety } from '../../src/operate/guard.js';
import { parseGuild } from '../support/load.js';

/**
 * Safety spec for the M5 operation layer (sekkei §5.5 安全機構). Three layers:
 *   1. danger warning  — a change ADDS a DANGEROUS bit
 *   2. anomaly-delta    — the change INTRODUCES a new AN-* finding (reuses M4)
 *   3. feasibility      — the bot cannot make the change (hierarchy / admin / missing / thread)
 */

const BOT = { botUserId: 'bot' };

/**
 * A guild where the bot sits at role position 5, a privileged member `mod` can manage
 * roles (highest position 5), and a low role `x` (position 3) is currently harmless.
 * `u2` holds `x` so `x` is not a dead role.
 */
const baseGuild = () =>
  parseGuild({
    id: 'G',
    ownerId: 'owner',
    roles: [
      { id: 'G', permissions: [], position: 0 },
      { id: 'x', permissions: [], position: 3 },
      { id: 'mod', permissions: ['ManageRoles'], position: 5 },
      { id: 'botrole', permissions: [], position: 5 },
      { id: 'high', permissions: [], position: 9 },
    ],
    members: [
      { userId: 'mod', roleIds: ['mod'] },
      { userId: 'u2', roleIds: ['x'] },
      { userId: 'bot', roleIds: ['botrole'] },
    ],
    channels: [{ id: 'c1', type: 'text', overwrites: [] }],
  });

/** `baseGuild` with role `x` raised to hold the given permission names. */
const guildWithRolePerms = (roleId: string, perms: readonly PermissionName[]) =>
  parseGuild({
    id: 'G',
    ownerId: 'owner',
    roles: [
      { id: 'G', permissions: [], position: 0 },
      { id: 'x', permissions: roleId === 'x' ? [...perms] : [], position: 3 },
      { id: 'mod', permissions: ['ManageRoles'], position: 5 },
      { id: 'botrole', permissions: [], position: 5 },
      { id: 'high', permissions: [], position: 9 },
    ],
    members: [
      { userId: 'mod', roleIds: ['mod'] },
      { userId: 'u2', roleIds: ['x'] },
      { userId: 'bot', roleIds: ['botrole'] },
    ],
    channels: [{ id: 'c1', type: 'text', overwrites: [] }],
  });

const roleChange = (
  roleId: string,
  addedNames: readonly PermissionName[],
  removedNames: readonly PermissionName[] = [],
): Diff => ({
  changes: [
    {
      kind: 'role-permissions',
      roleId,
      added: fromFlagNames([...addedNames]),
      removed: fromFlagNames([...removedNames]),
    },
  ],
});

describe('guard layer 1: danger warnings', () => {
  it('flags a role change that adds a DANGEROUS bit (Administrator)', () => {
    const live = baseGuild();
    const diff = roleChange('x', ['Administrator']);
    const report = evaluateSafety(live, live, diff, BOT);

    expect(report.dangerWarnings).toHaveLength(1);
    expect(report.dangerWarnings[0]?.kind).toBe('role-permissions');
    expect(report.dangerWarnings[0]?.targetId).toBe('x');
    expect(report.dangerWarnings[0]?.permissions).toContain('Administrator');
    expect(report.requiresTwoStepConfirm).toBe(true);
  });

  it('does NOT flag a role change that adds only a safe bit', () => {
    const live = baseGuild();
    const diff = roleChange('x', ['AddReactions']);
    const report = evaluateSafety(live, live, diff, BOT);

    expect(report.dangerWarnings).toHaveLength(0);
    expect(report.requiresTwoStepConfirm).toBe(false);
  });

  it('flags an overwrite that ADDS a dangerous bit via allow', () => {
    const live = baseGuild();
    const diff: Diff = {
      changes: [
        {
          kind: 'channel-overwrite',
          channelId: 'c1',
          targetId: 'x',
          targetType: 'role',
          op: 'add',
          allowAdded: fromFlagNames(['ManageMessages']),
          allowRemoved: NONE,
          denyAdded: NONE,
          denyRemoved: NONE,
        },
      ],
    };
    const report = evaluateSafety(live, live, diff, BOT);

    expect(report.dangerWarnings).toHaveLength(1);
    expect(report.dangerWarnings[0]?.kind).toBe('channel-overwrite');
    expect(report.dangerWarnings[0]?.channelId).toBe('c1');
    expect(report.dangerWarnings[0]?.targetId).toBe('x');
    expect(report.dangerWarnings[0]?.permissions).toContain('ManageMessages');
  });

  it('does NOT flag an overwrite that only DENIES a dangerous bit (deny is not a grant)', () => {
    const live = baseGuild();
    const diff: Diff = {
      changes: [
        {
          kind: 'channel-overwrite',
          channelId: 'c1',
          targetId: 'x',
          targetType: 'role',
          op: 'add',
          allowAdded: NONE,
          allowRemoved: NONE,
          denyAdded: fromFlagNames(['ManageMessages']),
          denyRemoved: NONE,
        },
      ],
    };
    const report = evaluateSafety(live, live, diff, BOT);

    expect(report.dangerWarnings).toHaveLength(0);
  });

  it('flags an overwrite that UN-RESTRICTS a dangerous bit via deny-removal (denyRemoved)', () => {
    const live = baseGuild();
    const diff: Diff = {
      changes: [
        {
          kind: 'channel-overwrite',
          channelId: 'c1',
          targetId: 'x',
          targetType: 'role',
          op: 'modify',
          allowAdded: NONE,
          allowRemoved: NONE,
          denyAdded: NONE,
          denyRemoved: fromFlagNames(['ManageMessages']), // re-enables a dangerous capability
        },
      ],
    };
    const report = evaluateSafety(live, live, diff, BOT);

    expect(report.dangerWarnings).toHaveLength(1);
    expect(report.dangerWarnings[0]?.permissions).toContain('ManageMessages');
    expect(report.requiresTwoStepConfirm).toBe(true);
  });

  it('reports multiple danger warnings for multiple dangerous changes', () => {
    const live = baseGuild();
    const diff: Diff = {
      changes: [
        {
          kind: 'role-permissions',
          roleId: 'x',
          added: fromFlagNames(['BanMembers']),
          removed: NONE,
        },
        {
          kind: 'role-permissions',
          roleId: 'high',
          added: fromFlagNames(['KickMembers']),
          removed: NONE,
        },
      ],
    };
    const report = evaluateSafety(live, live, diff, BOT);
    expect(report.dangerWarnings.length).toBeGreaterThanOrEqual(2);
  });
});

describe('guard layer 2: anomaly-delta (new AN-* findings introduced by the change)', () => {
  it('surfaces a newly-introduced AN-ESCALATION (self-escalation guard)', () => {
    const live = baseGuild(); // x is harmless → mod cannot escalate via x
    const desired = guildWithRolePerms('x', ['Administrator']); // x now dangerous → mod (pos 5) can assign x (pos 3)
    const diff = roleChange('x', ['Administrator']);

    const report = evaluateSafety(live, desired, diff, BOT);

    const escalation = report.newAnomalies.find((f) => f.ruleId === 'AN-ESCALATION');
    expect(escalation).toBeDefined();
    // The escalation is "mod can assign x" → targets include both ids.
    expect(escalation?.targetIds).toContain('mod');
    expect(escalation?.targetIds).toContain('x');
  });

  it('reports NO new anomalies when desired equals live (no-op)', () => {
    const live = baseGuild();
    const report = evaluateSafety(live, live, { changes: [] }, BOT);
    expect(report.newAnomalies).toHaveLength(0);
    expect(report.requiresTwoStepConfirm).toBe(false);
  });

  it('requires two-step confirmation from a newly-introduced HIGH anomaly even without a direct danger warning', () => {
    const live = baseGuild(); // no escalation in live
    const desired = guildWithRolePerms('x', ['Administrator']); // introduces a HIGH AN-ESCALATION
    // Empty diff → zero danger warnings; the new high-severity anomaly alone must set the flag.
    const report = evaluateSafety(live, desired, { changes: [] }, BOT);

    expect(report.dangerWarnings).toHaveLength(0);
    expect(
      report.newAnomalies.some((f) => f.ruleId === 'AN-ESCALATION' && f.severity === 'high'),
    ).toBe(true);
    expect(report.requiresTwoStepConfirm).toBe(true);
  });

  it('does NOT re-report an anomaly that already exists in live (only genuinely new ones)', () => {
    // live ALREADY has the escalation; desired keeps it. It must NOT appear as "new".
    const live = guildWithRolePerms('x', ['Administrator']);
    const desired = guildWithRolePerms('x', ['Administrator']);
    const report = evaluateSafety(live, desired, { changes: [] }, BOT);
    expect(report.newAnomalies.find((f) => f.ruleId === 'AN-ESCALATION')).toBeUndefined();
  });
});

describe('guard layer 3: Discord hierarchy feasibility', () => {
  it('flags editing a role ABOVE the bot as infeasible (role-above-bot)', () => {
    const live = baseGuild(); // bot highest position = 5; role `high` is position 9
    const diff = roleChange('high', ['AddReactions']);
    const report = evaluateSafety(live, live, diff, BOT);

    expect(
      report.infeasible.some((i) => i.reason === 'role-above-bot' && i.targetId === 'high'),
    ).toBe(true);
    expect(report.infeasible.find((i) => i.reason === 'role-above-bot')?.detail).toMatch(
      /編集不可/,
    );
  });

  it('flags a role at EXACTLY the bot position as infeasible (boundary: position >= botHighest)', () => {
    const live = baseGuild(); // bot highest = 5; role `mod` is also position 5
    const diff = roleChange('mod', ['AddReactions']);
    const report = evaluateSafety(live, live, diff, BOT);
    expect(
      report.infeasible.some((i) => i.reason === 'role-above-bot' && i.targetId === 'mod'),
    ).toBe(true);
  });

  it('allows editing a role BELOW the bot (no infeasible for a below-bot, non-admin change)', () => {
    const live = baseGuild(); // role `x` is position 3 < bot 5
    const diff = roleChange('x', ['AddReactions']);
    const report = evaluateSafety(live, live, diff, BOT);

    expect(report.infeasible).toHaveLength(0);
  });

  it('flags granting Administrator when the bot lacks Administrator (grant-admin-without-admin)', () => {
    const live = baseGuild(); // bot has no Administrator
    const diff = roleChange('x', ['Administrator']); // x is below bot, so only the admin reason should fire
    const report = evaluateSafety(live, live, diff, BOT);

    expect(
      report.infeasible.some((i) => i.reason === 'grant-admin-without-admin' && i.targetId === 'x'),
    ).toBe(true);
    expect(report.infeasible.some((i) => i.reason === 'role-above-bot')).toBe(false);
    expect(report.infeasible.find((i) => i.reason === 'grant-admin-without-admin')?.detail).toMatch(
      /Administrator/,
    );
  });

  it('allows granting Administrator when the bot HAS Administrator', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [
        { id: 'G', permissions: [], position: 0 },
        { id: 'x', permissions: [], position: 3 },
        { id: 'botrole', permissions: ['Administrator'], position: 8 },
      ],
      members: [{ userId: 'bot', roleIds: ['botrole'] }],
      channels: [],
    });
    const diff = roleChange('x', ['Administrator']);
    const report = evaluateSafety(live, live, diff, BOT);
    expect(report.infeasible.some((i) => i.reason === 'grant-admin-without-admin')).toBe(false);
  });

  it('marks a MissingTarget role as infeasible (missing-target)', () => {
    const live = baseGuild();
    const diff: Diff = { changes: [{ kind: 'missing-target', targetType: 'role', id: 'ghost' }] };
    const report = evaluateSafety(live, live, diff, BOT);
    expect(
      report.infeasible.some((i) => i.reason === 'missing-target' && i.targetId === 'ghost'),
    ).toBe(true);
    expect(report.infeasible.find((i) => i.reason === 'missing-target')?.detail).toMatch(
      /存在しない/,
    );
  });

  it('marks a thread channel target as infeasible (thread-target)', () => {
    const live = baseGuild();
    const diff: Diff = {
      changes: [{ kind: 'missing-target', targetType: 'channel-thread', id: 't1' }],
    };
    const report = evaluateSafety(live, live, diff, BOT);
    expect(report.infeasible.some((i) => i.reason === 'thread-target' && i.targetId === 't1')).toBe(
      true,
    );
    expect(report.infeasible.find((i) => i.reason === 'thread-target')?.detail).toMatch(/スレッド/);
  });

  it('uses the bot HIGHEST role position when it holds several roles', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [
        { id: 'G', permissions: [], position: 0 },
        { id: 'mid', permissions: [], position: 4 },
        { id: 'botlow', permissions: [], position: 2 },
        { id: 'bothigh', permissions: [], position: 7 },
      ],
      members: [{ userId: 'bot', roleIds: ['botlow', 'bothigh'] }], // highest is 7, not 2
      channels: [],
    });
    // With the correct max (7), role `mid` (pos 4 < 7) is editable → no role-above-bot.
    const report = evaluateSafety(live, live, roleChange('mid', ['AddReactions']), BOT);
    expect(report.infeasible.some((i) => i.reason === 'role-above-bot')).toBe(false);
  });

  it('treats a bot holding no ranked roles (position 0) conservatively: role edits infeasible', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [
        { id: 'G', permissions: [], position: 0 },
        { id: 'x', permissions: [], position: 3 },
      ],
      members: [{ userId: 'bot', roleIds: [] }], // bot present but holds no role → highest position 0
      channels: [],
    });
    const diff = roleChange('x', ['AddReactions']);
    const report = evaluateSafety(live, live, diff, BOT);
    expect(report.infeasible.some((i) => i.reason === 'role-above-bot' && i.targetId === 'x')).toBe(
      true,
    );
  });

  it('treats an absent bot conservatively: role edits become infeasible (role-above-bot)', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [
        { id: 'G', permissions: [], position: 0 },
        { id: 'x', permissions: [], position: 3 },
      ],
      members: [], // bot not present
      channels: [],
    });
    const diff = roleChange('x', ['AddReactions']);
    const report = evaluateSafety(live, live, diff, BOT);
    expect(report.infeasible.some((i) => i.reason === 'role-above-bot' && i.targetId === 'x')).toBe(
      true,
    );
  });
});
