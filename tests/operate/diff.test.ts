import { describe, expect, it } from 'vitest';
import { fromFlagNames, NONE, PermissionFlagsBits } from '../../src/domain/permissions.js';
import type { Guild } from '../../src/domain/types.js';
import type { ParsedDesired } from '../../src/operate/desired.js';
import { computeDiff } from '../../src/operate/diff.js';
import type {
  Change,
  MissingTarget,
  OverwriteChange,
  RolePermissionChange,
} from '../../src/operate/diff.js';
import { parseGuild } from '../support/load.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const VC = PermissionFlagsBits.ViewChannel;
const SM = PermissionFlagsBits.SendMessages;
const MM = PermissionFlagsBits.ManageMessages;
const BM = PermissionFlagsBits.BanMembers;

function roleChanges(changes: readonly Change[]): RolePermissionChange[] {
  return changes.filter((c): c is RolePermissionChange => c.kind === 'role-permissions');
}

function overwriteChanges(changes: readonly Change[]): OverwriteChange[] {
  return changes.filter((c): c is OverwriteChange => c.kind === 'channel-overwrite');
}

function missingTargets(changes: readonly Change[]): MissingTarget[] {
  return changes.filter((c): c is MissingTarget => c.kind === 'missing-target');
}

/** Build a minimal live guild with one @everyone role (id === guild id). */
const minimalLive = (guildId = 'G'): Guild =>
  parseGuild({
    id: guildId,
    ownerId: 'owner',
    roles: [{ id: guildId, permissions: ['ViewChannel'], position: 0 }],
    members: [],
    channels: [],
  });

// ---------------------------------------------------------------------------
// Role diffs
// ---------------------------------------------------------------------------

describe('computeDiff — role permission changes', () => {
  it('desired adds bits not in live → added=new bits, removed=NONE', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [
        { id: 'G', permissions: ['ViewChannel'], position: 0 },
        { id: 'R1', permissions: ['ViewChannel'], position: 1 },
      ],
      members: [],
      channels: [],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [{ id: 'R1', permissions: fromFlagNames(['ViewChannel', 'SendMessages']) }],
      channels: [],
    };
    const { changes } = computeDiff(live, desired);
    const rc = roleChanges(changes);
    expect(rc).toHaveLength(1);
    expect(rc[0]!.roleId).toBe('R1');
    expect(rc[0]!.added).toBe(SM); // only SendMessages is new
    expect(rc[0]!.removed).toBe(NONE);
  });

  it('desired removes bits from live → removed=removed bits, added=NONE', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [
        { id: 'G', permissions: [], position: 0 },
        { id: 'R1', permissions: ['ViewChannel', 'SendMessages'], position: 1 },
      ],
      members: [],
      channels: [],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [{ id: 'R1', permissions: VC }], // only ViewChannel remains
      channels: [],
    };
    const { changes } = computeDiff(live, desired);
    const rc = roleChanges(changes);
    expect(rc).toHaveLength(1);
    expect(rc[0]!.removed).toBe(SM);
    expect(rc[0]!.added).toBe(NONE);
  });

  it('desired adds and removes bits simultaneously → both added and removed non-NONE', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [
        { id: 'G', permissions: [], position: 0 },
        { id: 'R1', permissions: ['ViewChannel', 'SendMessages'], position: 1 },
      ],
      members: [],
      channels: [],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      // Keep ViewChannel, remove SendMessages, add ManageMessages
      roles: [{ id: 'R1', permissions: fromFlagNames(['ViewChannel', 'ManageMessages']) }],
      channels: [],
    };
    const { changes } = computeDiff(live, desired);
    const rc = roleChanges(changes);
    expect(rc).toHaveLength(1);
    expect(rc[0]!.added).toBe(MM);
    expect(rc[0]!.removed).toBe(SM);
  });

  it('desired matches live exactly → NO change emitted for that role', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [
        { id: 'G', permissions: [], position: 0 },
        { id: 'R1', permissions: ['ViewChannel', 'SendMessages'], position: 1 },
      ],
      members: [],
      channels: [],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [{ id: 'R1', permissions: fromFlagNames(['ViewChannel', 'SendMessages']) }],
      channels: [],
    };
    const { changes } = computeDiff(live, desired);
    expect(roleChanges(changes)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Overwrite diffs
// ---------------------------------------------------------------------------

describe('computeDiff — channel overwrite changes', () => {
  it('live has no overwrite for target → op=add with allowAdded/denyAdded set', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [{ id: 'G', permissions: ['ViewChannel'], position: 0 }],
      members: [],
      channels: [{ id: 'C1', type: 'text', overwrites: [] }],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'G', type: 'role', allow: VC, deny: SM }],
        },
      ],
    };
    const { changes } = computeDiff(live, desired);
    const oc = overwriteChanges(changes);
    expect(oc).toHaveLength(1);
    expect(oc[0]!.op).toBe('add');
    expect(oc[0]!.channelId).toBe('C1');
    expect(oc[0]!.targetId).toBe('G');
    expect(oc[0]!.targetType).toBe('role');
    expect(oc[0]!.allowAdded).toBe(VC);
    expect(oc[0]!.denyAdded).toBe(SM);
    expect(oc[0]!.allowRemoved).toBe(NONE);
    expect(oc[0]!.denyRemoved).toBe(NONE);
  });

  it('live has a differing overwrite → op=modify with correct four-way delta', () => {
    // live: allow=VC, deny=SM
    // desired: allow=VC|MM, deny=BM
    // expected: allowAdded=MM, allowRemoved=NONE, denyAdded=BM, denyRemoved=SM
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [{ id: 'G', permissions: ['ViewChannel'], position: 0 }],
      members: [],
      channels: [
        {
          id: 'C1',
          type: 'text',
          overwrites: [{ id: 'G', type: 'role', allow: ['ViewChannel'], deny: ['SendMessages'] }],
        },
      ],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [
            {
              id: 'G',
              type: 'role',
              allow: fromFlagNames(['ViewChannel', 'ManageMessages']),
              deny: BM,
            },
          ],
        },
      ],
    };
    const { changes } = computeDiff(live, desired);
    const oc = overwriteChanges(changes);
    expect(oc).toHaveLength(1);
    expect(oc[0]!.op).toBe('modify');
    expect(oc[0]!.allowAdded).toBe(MM);
    expect(oc[0]!.allowRemoved).toBe(NONE);
    expect(oc[0]!.denyAdded).toBe(BM);
    expect(oc[0]!.denyRemoved).toBe(SM);
  });

  it('live and desired overwrite are identical → NO change emitted', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [{ id: 'G', permissions: ['ViewChannel'], position: 0 }],
      members: [],
      channels: [
        {
          id: 'C1',
          type: 'text',
          overwrites: [{ id: 'G', type: 'role', allow: ['ViewChannel'], deny: ['SendMessages'] }],
        },
      ],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'G', type: 'role', allow: VC, deny: SM }],
        },
      ],
    };
    const { changes } = computeDiff(live, desired);
    expect(overwriteChanges(changes)).toHaveLength(0);
  });

  it('overwrite allow goes from non-NONE to NONE → allowRemoved set, allowAdded=NONE', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [{ id: 'G', permissions: [], position: 0 }],
      members: [],
      channels: [
        {
          id: 'C1',
          type: 'text',
          overwrites: [{ id: 'G', type: 'role', allow: ['ViewChannel'], deny: [] }],
        },
      ],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'G', type: 'role', allow: NONE, deny: NONE }],
        },
      ],
    };
    const { changes } = computeDiff(live, desired);
    const oc = overwriteChanges(changes);
    expect(oc).toHaveLength(1);
    expect(oc[0]!.op).toBe('modify');
    expect(oc[0]!.allowRemoved).toBe(VC);
    expect(oc[0]!.allowAdded).toBe(NONE);
    expect(oc[0]!.denyAdded).toBe(NONE);
    expect(oc[0]!.denyRemoved).toBe(NONE);
  });

  // -----------------------------------------------------------------------
  // Single-dimension modify tests (pins each OR clause in the four-way guard)
  // Lines 121:9, 123:9, 124:9 — each test exercises EXACTLY ONE non-NONE field
  // so that removing any single OR clause causes the 'modify' to be suppressed.
  // -----------------------------------------------------------------------

  it('[L121] modify: only allowAdded is non-NONE (allow bit added, others NONE)', () => {
    // live: allow=NONE, deny=NONE → desired: allow=VC, deny=NONE
    // → allowAdded=VC, allowRemoved=NONE, denyAdded=NONE, denyRemoved=NONE
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [{ id: 'G', permissions: [], position: 0 }],
      members: [],
      channels: [
        {
          id: 'C1',
          type: 'text',
          overwrites: [{ id: 'G', type: 'role', allow: [], deny: [] }],
        },
      ],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'G', type: 'role', allow: VC, deny: NONE }],
        },
      ],
    };
    const { changes } = computeDiff(live, desired);
    const oc = overwriteChanges(changes);
    expect(oc).toHaveLength(1);
    expect(oc[0]!.op).toBe('modify');
    expect(oc[0]!.allowAdded).toBe(VC);
    expect(oc[0]!.allowRemoved).toBe(NONE);
    expect(oc[0]!.denyAdded).toBe(NONE);
    expect(oc[0]!.denyRemoved).toBe(NONE);
  });

  it('[L123] modify: only allowRemoved is non-NONE (allow bit removed, others NONE)', () => {
    // live: allow=VC, deny=NONE → desired: allow=NONE, deny=NONE
    // → allowAdded=NONE, allowRemoved=VC, denyAdded=NONE, denyRemoved=NONE
    // (This duplicates the existing "allow goes from non-NONE to NONE" test to make
    //  the single-clause targeting explicit for mutation tracking.)
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [{ id: 'G', permissions: [], position: 0 }],
      members: [],
      channels: [
        {
          id: 'C1',
          type: 'text',
          overwrites: [{ id: 'G', type: 'role', allow: ['ViewChannel'], deny: [] }],
        },
      ],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'G', type: 'role', allow: NONE, deny: NONE }],
        },
      ],
    };
    const { changes } = computeDiff(live, desired);
    const oc = overwriteChanges(changes);
    expect(oc).toHaveLength(1);
    expect(oc[0]!.op).toBe('modify');
    expect(oc[0]!.allowAdded).toBe(NONE);
    expect(oc[0]!.allowRemoved).toBe(VC);
    expect(oc[0]!.denyAdded).toBe(NONE);
    expect(oc[0]!.denyRemoved).toBe(NONE);
  });

  it('[L124a] modify: only denyAdded is non-NONE (deny bit added, others NONE)', () => {
    // live: allow=NONE, deny=NONE → desired: allow=NONE, deny=SM
    // → allowAdded=NONE, allowRemoved=NONE, denyAdded=SM, denyRemoved=NONE
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [{ id: 'G', permissions: [], position: 0 }],
      members: [],
      channels: [
        {
          id: 'C1',
          type: 'text',
          overwrites: [{ id: 'G', type: 'role', allow: [], deny: [] }],
        },
      ],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'G', type: 'role', allow: NONE, deny: SM }],
        },
      ],
    };
    const { changes } = computeDiff(live, desired);
    const oc = overwriteChanges(changes);
    expect(oc).toHaveLength(1);
    expect(oc[0]!.op).toBe('modify');
    expect(oc[0]!.allowAdded).toBe(NONE);
    expect(oc[0]!.allowRemoved).toBe(NONE);
    expect(oc[0]!.denyAdded).toBe(SM);
    expect(oc[0]!.denyRemoved).toBe(NONE);
  });

  it('[L124b] modify: only denyRemoved is non-NONE (deny bit removed, others NONE)', () => {
    // live: allow=NONE, deny=SM → desired: allow=NONE, deny=NONE
    // → allowAdded=NONE, allowRemoved=NONE, denyAdded=NONE, denyRemoved=SM
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [{ id: 'G', permissions: [], position: 0 }],
      members: [],
      channels: [
        {
          id: 'C1',
          type: 'text',
          overwrites: [{ id: 'G', type: 'role', allow: [], deny: ['SendMessages'] }],
        },
      ],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'G', type: 'role', allow: NONE, deny: NONE }],
        },
      ],
    };
    const { changes } = computeDiff(live, desired);
    const oc = overwriteChanges(changes);
    expect(oc).toHaveLength(1);
    expect(oc[0]!.op).toBe('modify');
    expect(oc[0]!.allowAdded).toBe(NONE);
    expect(oc[0]!.allowRemoved).toBe(NONE);
    expect(oc[0]!.denyAdded).toBe(NONE);
    expect(oc[0]!.denyRemoved).toBe(SM);
  });
});

// ---------------------------------------------------------------------------
// MissingTarget cases
// ---------------------------------------------------------------------------

describe('computeDiff — MissingTarget', () => {
  it('desired role id absent in live → MissingTarget with targetType=role', () => {
    const live = minimalLive();
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [{ id: 'NONEXISTENT', permissions: VC }],
      channels: [],
    };
    const { changes } = computeDiff(live, desired);
    const mt = missingTargets(changes);
    expect(mt).toHaveLength(1);
    expect(mt[0]!.targetType).toBe('role');
    expect(mt[0]!.id).toBe('NONEXISTENT');
  });

  it('desired channel id absent in live → MissingTarget with targetType=channel', () => {
    const live = minimalLive();
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [],
      channels: [{ id: 'GHOST_CH', overwrites: [] }],
    };
    const { changes } = computeDiff(live, desired);
    const mt = missingTargets(changes);
    expect(mt).toHaveLength(1);
    expect(mt[0]!.targetType).toBe('channel');
    expect(mt[0]!.id).toBe('GHOST_CH');
  });

  it('desired channel that is a THREAD in live → MissingTarget with targetType=channel-thread', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [{ id: 'G', permissions: ['ViewChannel'], position: 0 }],
      members: [],
      channels: [
        { id: 'C1', type: 'text', overwrites: [] },
        { id: 'T1', type: 'thread', overwrites: [], parentId: 'C1' },
      ],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [],
      channels: [{ id: 'T1', overwrites: [] }],
    };
    const { changes } = computeDiff(live, desired);
    const mt = missingTargets(changes);
    expect(mt).toHaveLength(1);
    expect(mt[0]!.targetType).toBe('channel-thread');
    expect(mt[0]!.id).toBe('T1');
  });
});

// ---------------------------------------------------------------------------
// EXPLICIT SUBSET — live-only targets must NOT produce changes
// ---------------------------------------------------------------------------

describe('computeDiff — explicit subset: live-only targets never removed', () => {
  it('role present in live but absent from desired produces NO change', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [
        { id: 'G', permissions: ['ViewChannel'], position: 0 },
        { id: 'R_UNMANAGED', permissions: ['BanMembers'], position: 1 },
      ],
      members: [],
      channels: [],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [], // R_UNMANAGED is not listed
      channels: [],
    };
    const { changes } = computeDiff(live, desired);
    expect(changes).toHaveLength(0);
  });

  it('overwrite present in live but absent from desired produces NO change', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [{ id: 'G', permissions: ['ViewChannel'], position: 0 }],
      members: [],
      channels: [
        {
          id: 'C1',
          type: 'text',
          overwrites: [{ id: 'G', type: 'role', allow: ['ViewChannel'], deny: [] }],
        },
      ],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [],
      channels: [
        { id: 'C1', overwrites: [] }, // channel listed but no overwrites desired
      ],
    };
    const { changes } = computeDiff(live, desired);
    // The unmanaged overwrite should not appear
    expect(overwriteChanges(changes)).toHaveLength(0);
    expect(missingTargets(changes)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Deterministic order
// ---------------------------------------------------------------------------

describe('computeDiff — deterministic order', () => {
  it('changes follow desired order: roles first, then channels, then overwrites', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [
        { id: 'G', permissions: [], position: 0 },
        { id: 'R1', permissions: [], position: 1 },
        { id: 'R2', permissions: [], position: 2 },
      ],
      members: [],
      channels: [
        {
          id: 'C1',
          type: 'text',
          overwrites: [],
        },
        {
          id: 'C2',
          type: 'text',
          overwrites: [],
        },
      ],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [
        { id: 'R1', permissions: VC },
        { id: 'R2', permissions: SM },
      ],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'G', type: 'role', allow: VC, deny: NONE }],
        },
        {
          id: 'C2',
          overwrites: [{ id: 'G', type: 'role', allow: SM, deny: NONE }],
        },
      ],
    };
    const { changes } = computeDiff(live, desired);
    // Roles come before channel overwrites
    const roleIdxs = changes
      .map((c, i) => (c.kind === 'role-permissions' ? i : -1))
      .filter((i) => i >= 0);
    const owIdxs = changes
      .map((c, i) => (c.kind === 'channel-overwrite' ? i : -1))
      .filter((i) => i >= 0);
    expect(roleIdxs.length).toBeGreaterThan(0);
    expect(owIdxs.length).toBeGreaterThan(0);
    // Every role change index must come before every overwrite change index
    for (const ri of roleIdxs) {
      for (const oi of owIdxs) {
        expect(ri).toBeLessThan(oi);
      }
    }
  });

  it('roles appear in desired order (R1 before R2)', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [
        { id: 'G', permissions: [], position: 0 },
        { id: 'R1', permissions: [], position: 1 },
        { id: 'R2', permissions: [], position: 2 },
      ],
      members: [],
      channels: [],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [
        { id: 'R1', permissions: VC },
        { id: 'R2', permissions: SM },
      ],
      channels: [],
    };
    const { changes } = computeDiff(live, desired);
    const rc = roleChanges(changes);
    expect(rc).toHaveLength(2);
    expect(rc[0]!.roleId).toBe('R1');
    expect(rc[1]!.roleId).toBe('R2');
  });

  it('channels appear in desired order (C2 before C1 when listed that way)', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [{ id: 'G', permissions: [], position: 0 }],
      members: [],
      channels: [
        { id: 'C1', type: 'text', overwrites: [] },
        { id: 'C2', type: 'text', overwrites: [] },
      ],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [],
      channels: [
        { id: 'C2', overwrites: [{ id: 'G', type: 'role', allow: SM, deny: NONE }] },
        { id: 'C1', overwrites: [{ id: 'G', type: 'role', allow: VC, deny: NONE }] },
      ],
    };
    const { changes } = computeDiff(live, desired);
    const oc = overwriteChanges(changes);
    expect(oc).toHaveLength(2);
    expect(oc[0]!.channelId).toBe('C2');
    expect(oc[1]!.channelId).toBe('C1');
  });
});

// ---------------------------------------------------------------------------
// Mixed: some targets ok, some missing, some unchanged
// ---------------------------------------------------------------------------

describe('computeDiff — mixed scenarios', () => {
  it('correctly partitions valid changes, missing targets, and no-ops in one diff', () => {
    const live = parseGuild({
      id: 'G',
      ownerId: 'owner',
      roles: [
        { id: 'G', permissions: [], position: 0 },
        { id: 'R_EXISTS', permissions: ['ViewChannel'], position: 1 },
      ],
      members: [],
      channels: [{ id: 'C_EXISTS', type: 'text', overwrites: [] }],
    });
    const desired: ParsedDesired = {
      guildId: 'G',
      members: [],
      roles: [
        { id: 'R_EXISTS', permissions: fromFlagNames(['ViewChannel', 'SendMessages']) }, // adds SM
        { id: 'R_GHOST', permissions: VC }, // missing in live
      ],
      channels: [
        {
          id: 'C_EXISTS',
          overwrites: [{ id: 'G', type: 'role', allow: VC, deny: NONE }], // new overwrite
        },
        { id: 'C_GHOST', overwrites: [] }, // missing in live
      ],
    };
    const { changes } = computeDiff(live, desired);
    const rc = roleChanges(changes);
    const oc = overwriteChanges(changes);
    const mt = missingTargets(changes);

    expect(rc).toHaveLength(1);
    expect(rc[0]!.roleId).toBe('R_EXISTS');
    expect(rc[0]!.added).toBe(SM);

    expect(oc).toHaveLength(1);
    expect(oc[0]!.channelId).toBe('C_EXISTS');
    expect(oc[0]!.op).toBe('add');

    expect(mt).toHaveLength(2);
    const mtTypes = mt.map((m) => `${m.targetType}:${m.id}`).sort();
    expect(mtTypes).toEqual(['channel:C_GHOST', 'role:R_GHOST'].sort());
  });
});
