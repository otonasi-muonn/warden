import { describe, expect, it } from 'vitest';
import { fromFlagNames } from '../../src/domain/permissions.js';
import { applyDiff } from '../../src/operate/apply-in-memory.js';
import { parseDesired } from '../../src/operate/desired.js';
import { computeDiff } from '../../src/operate/diff.js';
import { evaluateSafety } from '../../src/operate/guard.js';
import { parseGuild } from '../support/load.js';

/**
 * End-to-end integration scenarios for the full pure pipeline:
 *   parseDesired → computeDiff → applyDiff → evaluateSafety
 *
 * No Discord token, no I/O — fully deterministic.
 */

const BOT = { botUserId: 'bot' };

/**
 * Live guild:
 *   - `mod` member holds role `mod` (ManageRoles, position 5) — can assign roles below pos 5.
 *   - Role `x` is harmless (position 3, no permissions) — `u2` holds it (so it is not a dead role).
 *   - `bot` member holds role `botrole` at position 6 (above x and mod, so x is below bot).
 */
const makeLiveGuild = () =>
  parseGuild({
    id: 'G',
    ownerId: 'owner',
    roles: [
      { id: 'G', permissions: [], position: 0 }, // @everyone
      { id: 'x', permissions: [], position: 3 }, // harmless low role
      { id: 'mod', permissions: ['ManageRoles'], position: 5 },
      { id: 'botrole', permissions: [], position: 6 }, // bot sits above mod and x
    ],
    members: [
      { userId: 'mod', roleIds: ['mod'] },
      { userId: 'u2', roleIds: ['x'] },
      { userId: 'bot', roleIds: ['botrole'] },
    ],
    channels: [{ id: 'c1', type: 'text', overwrites: [] }],
  });

// ---------------------------------------------------------------------------
// Scenario 1: raise role `x` to Administrator → self-escalation introduced
// ---------------------------------------------------------------------------

describe('scenario 1: escalation — grant Administrator to a below-bot role', () => {
  const live = makeLiveGuild();

  /**
   * Desired state: role `x` gains Administrator.
   * Because `mod` holds ManageRoles and `x` is below mod's ceiling, after this
   * change `mod` can assign `x` and reach Administrator — a self-escalation path.
   */
  const rawDesired = {
    guildId: 'G',
    roles: [
      {
        id: 'x',
        permissions: ['Administrator'],
      },
    ],
    channels: [],
  };

  const parsed = parseDesired(rawDesired);
  const diff = computeDiff(live, parsed);
  const desired = applyDiff(live, diff);
  const report = evaluateSafety(live, desired, diff, BOT);

  it('diff contains a role-permissions change for x with Administrator added', () => {
    const roleChange = diff.changes.find((c) => c.kind === 'role-permissions' && c.roleId === 'x');
    expect(roleChange).toBeDefined();
    if (roleChange?.kind === 'role-permissions') {
      const administratorBit = fromFlagNames(['Administrator']);
      // added must be exactly the Administrator bit (was 0n before)
      expect(roleChange.added & administratorBit).toBe(administratorBit);
    } else {
      // Force the test to fail with a clear message if kind is wrong
      expect(roleChange?.kind).toBe('role-permissions');
    }
  });

  it('dangerWarnings includes Administrator for role x', () => {
    const warning = report.dangerWarnings.find(
      (w) => w.kind === 'role-permissions' && w.targetId === 'x',
    );
    expect(warning).toBeDefined();
    expect(warning?.permissions).toContain('Administrator');
  });

  it('newAnomalies contains AN-ESCALATION for the mod→x path', () => {
    const escalation = report.newAnomalies.find((f) => f.ruleId === 'AN-ESCALATION');
    expect(escalation).toBeDefined();
    // The finding's targetIds must reference both the member who can escalate and the role they reach.
    expect(escalation?.targetIds).toContain('mod');
    expect(escalation?.targetIds).toContain('x');
  });

  it('requiresTwoStepConfirm is true', () => {
    expect(report.requiresTwoStepConfirm).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Scenario 2: harmless change — add AddReactions to a below-bot role
// ---------------------------------------------------------------------------

describe('scenario 2: harmless — add AddReactions to a below-bot role', () => {
  const live = makeLiveGuild();

  /**
   * Desired state: role `x` gains AddReactions (not a DANGEROUS bit).
   * `x` is at position 3, bot is at position 6 (x < bot) — feasible.
   * No dangerous perms → no warnings, no new anomalies, no two-step confirm.
   */
  const rawDesired = {
    guildId: 'G',
    roles: [
      {
        id: 'x',
        permissions: ['AddReactions'],
      },
    ],
    channels: [],
  };

  const parsed = parseDesired(rawDesired);
  const diff = computeDiff(live, parsed);
  const desired = applyDiff(live, diff);
  const report = evaluateSafety(live, desired, diff, BOT);

  it('dangerWarnings is empty', () => {
    expect(report.dangerWarnings).toHaveLength(0);
  });

  it('newAnomalies is empty', () => {
    expect(report.newAnomalies).toHaveLength(0);
  });

  it('requiresTwoStepConfirm is false', () => {
    expect(report.requiresTwoStepConfirm).toBe(false);
  });

  it('infeasible is empty', () => {
    expect(report.infeasible).toHaveLength(0);
  });
});
