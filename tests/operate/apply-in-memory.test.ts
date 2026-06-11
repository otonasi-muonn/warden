import { describe, expect, it } from 'vitest';
import { NONE, subtract, union } from '../../src/domain/permissions.js';
import type { Guild } from '../../src/domain/types.js';
import { applyDiff } from '../../src/operate/apply-in-memory.js';
import type { Diff } from '../../src/operate/diff.js';
import { channel, guild, member, overwrite, perms, role } from '../support/builders.js';

// ---------------------------------------------------------------------------
// Shared fixture: a small but varied guild used across most cases.
//
//   Roles    : @everyone (id='g'), 'mod', 'member'
//   Channels : 'ch-general' (text, overwrite for 'mod' role)
//              'ch-announcements' (text, no overwrites)
//   Members  : 'u1' with roles ['mod']
// ---------------------------------------------------------------------------

const EVERYONE_PERMS = perms('ViewChannel', 'SendMessages', 'ReadMessageHistory');
const MOD_PERMS = perms('ViewChannel', 'SendMessages', 'ManageMessages', 'KickMembers');
const MEMBER_PERMS = perms('ViewChannel', 'SendMessages');
const MOD_OW_ALLOW = perms('ManageChannels');
const MOD_OW_DENY = perms('MentionEveryone');

const buildLive = (): Guild =>
  guild({
    id: 'g',
    ownerId: 'owner',
    everyone: EVERYONE_PERMS,
    roles: [role('mod', MOD_PERMS, 2), role('member', MEMBER_PERMS, 1)],
    members: [member('u1', ['mod'])],
    channels: [
      channel('ch-general', 'text', [overwrite('mod', 'role', MOD_OW_ALLOW, MOD_OW_DENY)]),
      channel('ch-announcements', 'text', []),
    ],
  });

// ---------------------------------------------------------------------------
// Normal cases
// ---------------------------------------------------------------------------

describe('Normal: RolePermissionChange', () => {
  it('adds bits to a role permission when added is non-empty', () => {
    const live = buildLive();
    const added = perms('BanMembers');
    const diff: Diff = {
      changes: [
        {
          kind: 'role-permissions',
          roleId: 'mod',
          added,
          removed: NONE,
        },
      ],
    };

    const result = applyDiff(live, diff);
    const modRole = result.roles.find((r) => r.id === 'mod');
    const expected = union(MOD_PERMS, added);
    expect(modRole?.permissions).toBe(expected);
  });

  it('removes bits from a role permission when removed is non-empty', () => {
    const live = buildLive();
    const removed = perms('KickMembers');
    const diff: Diff = {
      changes: [
        {
          kind: 'role-permissions',
          roleId: 'mod',
          added: NONE,
          removed,
        },
      ],
    };

    const result = applyDiff(live, diff);
    const modRole = result.roles.find((r) => r.id === 'mod');
    const expected = subtract(MOD_PERMS, removed);
    expect(modRole?.permissions).toBe(expected);
  });

  it('applies union(subtract(live, removed), added) when both added and removed are present', () => {
    const live = buildLive();
    const added = perms('BanMembers');
    const removed = perms('KickMembers', 'ManageMessages');
    const diff: Diff = {
      changes: [
        {
          kind: 'role-permissions',
          roleId: 'mod',
          added,
          removed,
        },
      ],
    };

    const result = applyDiff(live, diff);
    const modRole = result.roles.find((r) => r.id === 'mod');
    const expected = union(subtract(MOD_PERMS, removed), added);
    expect(modRole?.permissions).toBe(expected);
  });
});

describe('Normal: OverwriteChange op=add', () => {
  it('appends a new overwrite to a channel that previously had no overwrite for that target', () => {
    const live = buildLive();
    const allowAdded = perms('SendMessages');
    const denyAdded = perms('ViewChannel');
    const diff: Diff = {
      changes: [
        {
          kind: 'channel-overwrite',
          channelId: 'ch-announcements',
          targetId: 'member',
          targetType: 'role',
          op: 'add',
          allowAdded,
          allowRemoved: NONE,
          denyAdded,
          denyRemoved: NONE,
        },
      ],
    };

    const result = applyDiff(live, diff);
    const ch = result.channels.find((c) => c.id === 'ch-announcements');
    expect(ch?.overwrites).toHaveLength(1);
    const ow = ch?.overwrites[0];
    expect(ow?.id).toBe('member');
    expect(ow?.type).toBe('role');
    expect(ow?.allow).toBe(allowAdded);
    expect(ow?.deny).toBe(denyAdded);
  });
});

describe('Normal: OverwriteChange op=modify', () => {
  it('recomputes allow/deny via four-way delta for an existing overwrite', () => {
    const live = buildLive();
    // live: mod overwrite on ch-general → allow=ManageChannels, deny=MentionEveryone
    const allowAdded = perms('SendMessages');
    const allowRemoved = perms('ManageChannels'); // remove ManageChannels from allow
    const denyAdded = perms('AttachFiles');
    const denyRemoved = perms('MentionEveryone'); // remove MentionEveryone from deny
    const diff: Diff = {
      changes: [
        {
          kind: 'channel-overwrite',
          channelId: 'ch-general',
          targetId: 'mod',
          targetType: 'role',
          op: 'modify',
          allowAdded,
          allowRemoved,
          denyAdded,
          denyRemoved,
        },
      ],
    };

    const result = applyDiff(live, diff);
    const ch = result.channels.find((c) => c.id === 'ch-general');
    const ow = ch?.overwrites.find((o) => o.id === 'mod');
    const expectedAllow = union(subtract(MOD_OW_ALLOW, allowRemoved), allowAdded);
    const expectedDeny = union(subtract(MOD_OW_DENY, denyRemoved), denyAdded);
    expect(ow?.allow).toBe(expectedAllow);
    expect(ow?.deny).toBe(expectedDeny);
  });
});

describe('Normal: multiple changes in one diff are all applied', () => {
  it('applies a role-permissions change and an overwrite change in the same diff', () => {
    const live = buildLive();
    const roleAdded = perms('BanMembers');
    const allowAdded = perms('SendMessages');
    const denyAdded = perms('ViewChannel');
    const diff: Diff = {
      changes: [
        {
          kind: 'role-permissions',
          roleId: 'mod',
          added: roleAdded,
          removed: NONE,
        },
        {
          kind: 'channel-overwrite',
          channelId: 'ch-announcements',
          targetId: 'mod',
          targetType: 'role',
          op: 'add',
          allowAdded,
          allowRemoved: NONE,
          denyAdded,
          denyRemoved: NONE,
        },
      ],
    };

    const result = applyDiff(live, diff);

    const modRole = result.roles.find((r) => r.id === 'mod');
    expect(modRole?.permissions).toBe(union(MOD_PERMS, roleAdded));

    const ch = result.channels.find((c) => c.id === 'ch-announcements');
    expect(ch?.overwrites).toHaveLength(1);
    expect(ch?.overwrites[0]?.allow).toBe(allowAdded);
  });
});

// ---------------------------------------------------------------------------
// Skip / identity cases
// ---------------------------------------------------------------------------

describe('Skip: MissingTarget changes are skipped', () => {
  it('does not throw and makes no change when change is MissingTarget for a role', () => {
    const live = buildLive();
    const diff: Diff = {
      changes: [
        {
          kind: 'missing-target',
          targetType: 'role',
          id: 'nonexistent-role',
        },
      ],
    };

    const result = applyDiff(live, diff);
    // roles and channels must be identical to live in shape
    expect(result.roles.map((r) => r.id)).toEqual(live.roles.map((r) => r.id));
    expect(result.channels.map((c) => c.id)).toEqual(live.channels.map((c) => c.id));
  });

  it('does not throw and makes no change when change is MissingTarget for a channel', () => {
    const live = buildLive();
    const diff: Diff = {
      changes: [
        {
          kind: 'missing-target',
          targetType: 'channel',
          id: 'ghost-channel',
        },
      ],
    };

    const result = applyDiff(live, diff);
    expect(result.channels.map((c) => c.id)).toEqual(live.channels.map((c) => c.id));
  });

  it('does not throw and makes no change when change is MissingTarget for a thread', () => {
    const live = buildLive();
    const diff: Diff = {
      changes: [
        {
          kind: 'missing-target',
          targetType: 'channel-thread',
          id: 'some-thread',
        },
      ],
    };

    const result = applyDiff(live, diff);
    expect(result.channels.map((c) => c.id)).toEqual(live.channels.map((c) => c.id));
  });
});

describe('Identity: targets not mentioned by the diff are carried over unchanged', () => {
  it('carries roles not in the diff over with identical permissions', () => {
    const live = buildLive();
    const diff: Diff = {
      changes: [
        {
          kind: 'role-permissions',
          roleId: 'mod',
          added: perms('BanMembers'),
          removed: NONE,
        },
      ],
    };

    const result = applyDiff(live, diff);

    // 'member' and '@everyone' (id='g') must be untouched
    const liveMember = live.roles.find((r) => r.id === 'member');
    const resultMember = result.roles.find((r) => r.id === 'member');
    expect(resultMember?.permissions).toBe(liveMember?.permissions);

    const liveEveryone = live.roles.find((r) => r.id === 'g');
    const resultEveryone = result.roles.find((r) => r.id === 'g');
    expect(resultEveryone?.permissions).toBe(liveEveryone?.permissions);
  });

  it('carries channels not in the diff over with identical overwrites', () => {
    const live = buildLive();
    const diff: Diff = {
      changes: [
        {
          kind: 'channel-overwrite',
          channelId: 'ch-announcements',
          targetId: 'mod',
          targetType: 'role',
          op: 'add',
          allowAdded: perms('SendMessages'),
          allowRemoved: NONE,
          denyAdded: NONE,
          denyRemoved: NONE,
        },
      ],
    };

    const result = applyDiff(live, diff);

    const liveGen = live.channels.find((c) => c.id === 'ch-general');
    const resultGen = result.channels.find((c) => c.id === 'ch-general');
    expect(resultGen?.overwrites).toHaveLength(liveGen?.overwrites.length ?? -1);
    expect(resultGen?.overwrites[0]?.allow).toBe(liveGen?.overwrites[0]?.allow);
    expect(resultGen?.overwrites[0]?.deny).toBe(liveGen?.overwrites[0]?.deny);
  });

  it('empty diff returns a guild structurally equal to live', () => {
    const live = buildLive();
    const diff: Diff = { changes: [] };

    const result = applyDiff(live, diff);

    expect(result.id).toBe(live.id);
    expect(result.ownerId).toBe(live.ownerId);
    expect(result.roles.length).toBe(live.roles.length);
    for (const liveRole of live.roles) {
      const r = result.roles.find((x) => x.id === liveRole.id);
      expect(r?.permissions).toBe(liveRole.permissions);
    }
    expect(result.channels.length).toBe(live.channels.length);
    for (const liveCh of live.channels) {
      const c = result.channels.find((x) => x.id === liveCh.id);
      expect(c?.overwrites.length).toBe(liveCh.overwrites.length);
    }
  });
});

// ---------------------------------------------------------------------------
// Purity: live must NOT be mutated
// ---------------------------------------------------------------------------

describe('Purity: live is not mutated', () => {
  it('role permissions on live are unchanged after applyDiff modifies that role', () => {
    const live = buildLive();
    const originalModPerms = live.roles.find((r) => r.id === 'mod')?.permissions;
    const originalChannelCount = live.channels.length;
    const diff: Diff = {
      changes: [
        {
          kind: 'role-permissions',
          roleId: 'mod',
          added: perms('BanMembers'),
          removed: perms('KickMembers'),
        },
      ],
    };

    applyDiff(live, diff);

    expect(live.roles.find((r) => r.id === 'mod')?.permissions).toBe(originalModPerms);
    expect(live.channels.length).toBe(originalChannelCount);
  });

  it('overwrite arrays on live are unchanged after applyDiff adds an overwrite', () => {
    const live = buildLive();
    const originalAnnouncementsOwLength = live.channels.find((c) => c.id === 'ch-announcements')
      ?.overwrites.length;
    const diff: Diff = {
      changes: [
        {
          kind: 'channel-overwrite',
          channelId: 'ch-announcements',
          targetId: 'mod',
          targetType: 'role',
          op: 'add',
          allowAdded: perms('SendMessages'),
          allowRemoved: NONE,
          denyAdded: NONE,
          denyRemoved: NONE,
        },
      ],
    };

    applyDiff(live, diff);

    expect(live.channels.find((c) => c.id === 'ch-announcements')?.overwrites.length).toBe(
      originalAnnouncementsOwLength,
    );
  });

  it('returned guild is a distinct object reference from live', () => {
    const live = buildLive();
    const diff: Diff = { changes: [] };

    const result = applyDiff(live, diff);

    expect(result).not.toBe(live);
    expect(result.roles).not.toBe(live.roles);
    expect(result.channels).not.toBe(live.channels);
  });
});

// ---------------------------------------------------------------------------
// Boundary cases
// ---------------------------------------------------------------------------

describe('Boundary: added/removed overlap nothing (no-op delta)', () => {
  it('yields identical permissions when added and removed are both NONE', () => {
    const live = buildLive();
    const diff: Diff = {
      changes: [
        {
          kind: 'role-permissions',
          roleId: 'mod',
          added: NONE,
          removed: NONE,
        },
      ],
    };

    const result = applyDiff(live, diff);
    const modRole = result.roles.find((r) => r.id === 'mod');
    expect(modRole?.permissions).toBe(MOD_PERMS);
  });
});

// ---------------------------------------------------------------------------
// Branch-pinning cases for apply-in-memory.ts survivors
// ---------------------------------------------------------------------------

describe('Branch: channel with ONLY additions (no modifications) — pins L23:16 + L57:19', () => {
  it('applies only an op=add change to a channel that has existing overwrites', () => {
    // ch-general already has the mod-role overwrite (existing).
    // We ADD a new member-type overwrite → op=add only, no modify.
    // This exercises the path where overwriteAdditions has 'ch-general' but
    // overwriteModifications does NOT → modifications is undefined at L49.
    // L57: modifications?.get(owKey) must safely return undefined (not throw).
    const live = buildLive();
    const allowAdded = perms('ReadMessageHistory');
    const diff: Diff = {
      changes: [
        {
          kind: 'channel-overwrite',
          channelId: 'ch-general',
          targetId: 'member',
          targetType: 'role',
          op: 'add',
          allowAdded,
          allowRemoved: NONE,
          denyAdded: NONE,
          denyRemoved: NONE,
        },
      ],
    };

    const result = applyDiff(live, diff);
    const ch = result.channels.find((c) => c.id === 'ch-general');
    // Original overwrite (mod-role) must be unchanged
    const modOw = ch?.overwrites.find((o) => o.id === 'mod');
    expect(modOw?.allow).toBe(MOD_OW_ALLOW);
    expect(modOw?.deny).toBe(MOD_OW_DENY);
    // New overwrite must be appended
    const newOw = ch?.overwrites.find((o) => o.id === 'member');
    expect(newOw?.allow).toBe(allowAdded);
    expect(newOw?.deny).toBe(NONE);
  });
});

describe('Branch: channel with ONLY modifications (no additions) — pins L23:16 op=modify indexing', () => {
  it('applies only an op=modify change and leaves other channels at fast-path', () => {
    // ch-general gets a modify; ch-announcements has NO changes at all (fast-path L49).
    // This checks that op=modify goes into overwriteModifications (not overwriteAdditions)
    // and that the fast-path channel is still carried over correctly.
    const live = buildLive();
    const allowAdded = perms('SendMessages');
    const diff: Diff = {
      changes: [
        {
          kind: 'channel-overwrite',
          channelId: 'ch-general',
          targetId: 'mod',
          targetType: 'role',
          op: 'modify',
          allowAdded,
          allowRemoved: NONE,
          denyAdded: NONE,
          denyRemoved: NONE,
        },
      ],
    };

    const result = applyDiff(live, diff);

    // ch-general: modification applied
    const chGeneral = result.channels.find((c) => c.id === 'ch-general');
    const modOw = chGeneral?.overwrites.find((o) => o.id === 'mod');
    expect(modOw?.allow).toBe(union(MOD_OW_ALLOW, allowAdded));
    expect(modOw?.deny).toBe(MOD_OW_DENY);

    // ch-announcements: no changes → fast-path, carried over with same overwrites count
    const chAnn = result.channels.find((c) => c.id === 'ch-announcements');
    const liveAnn = live.channels.find((c) => c.id === 'ch-announcements');
    expect(chAnn?.overwrites.length).toBe(liveAnn?.overwrites.length);
  });
});

describe('Branch: channel with BOTH op=add and op=modify in same diff — pins L23:16', () => {
  it('applies both an add and a modify to the same channel correctly', () => {
    // ch-general: modify existing mod-role overwrite AND add a new member-type overwrite.
    // Both overwriteAdditions AND overwriteModifications must have 'ch-general'.
    const live = buildLive();
    const allowAdded = perms('SendMessages');
    const newAllow = perms('ReadMessageHistory');
    const diff: Diff = {
      changes: [
        {
          kind: 'channel-overwrite',
          channelId: 'ch-general',
          targetId: 'mod',
          targetType: 'role',
          op: 'modify',
          allowAdded,
          allowRemoved: NONE,
          denyAdded: NONE,
          denyRemoved: NONE,
        },
        {
          kind: 'channel-overwrite',
          channelId: 'ch-general',
          targetId: 'member',
          targetType: 'role',
          op: 'add',
          allowAdded: newAllow,
          allowRemoved: NONE,
          denyAdded: NONE,
          denyRemoved: NONE,
        },
      ],
    };

    const result = applyDiff(live, diff);
    const ch = result.channels.find((c) => c.id === 'ch-general');
    expect(ch?.overwrites).toHaveLength(2);

    const modOw = ch?.overwrites.find((o) => o.id === 'mod');
    expect(modOw?.allow).toBe(union(MOD_OW_ALLOW, allowAdded));

    const memberOw = ch?.overwrites.find((o) => o.id === 'member');
    expect(memberOw?.allow).toBe(newAllow);
  });
});

describe('Branch: modify targets an overwrite NOT present in the live channel — pins L57:19 ?.', () => {
  it('skips modification gracefully when the targeted overwrite id does not exist in live', () => {
    // ch-announcements has no overwrites. We send op=modify for a non-existent target.
    // modifications?.get(owKey) returns undefined → overwrite is shallow-copied unchanged.
    // (If ?. were replaced by ., and modifications were defined but missing the key,
    //  the result is still undefined — the real risk is modifications itself being
    //  undefined, which is covered by the "only additions" test above.)
    const live = buildLive();
    const diff: Diff = {
      changes: [
        {
          kind: 'channel-overwrite',
          channelId: 'ch-announcements',
          targetId: 'ghost-target',
          targetType: 'role',
          op: 'modify',
          allowAdded: perms('ViewChannel'),
          allowRemoved: NONE,
          denyAdded: NONE,
          denyRemoved: NONE,
        },
      ],
    };

    const result = applyDiff(live, diff);
    // ch-announcements had no overwrites; the ghost-target modify has nothing to apply to
    const ch = result.channels.find((c) => c.id === 'ch-announcements');
    expect(ch?.overwrites).toHaveLength(0);
  });
});

describe('Boundary: @everyone role (id === guild.id) can be a RolePermissionChange target', () => {
  it('applies a permission change to @everyone when targeted by roleId === guild.id', () => {
    const live = buildLive();
    const added = perms('MentionEveryone');
    const removed = perms('SendMessages');
    const diff: Diff = {
      changes: [
        {
          kind: 'role-permissions',
          roleId: 'g', // guild.id === @everyone role id
          added,
          removed,
        },
      ],
    };

    const result = applyDiff(live, diff);
    const everyoneRole = result.roles.find((r) => r.id === 'g');
    const expected = union(subtract(EVERYONE_PERMS, removed), added);
    expect(everyoneRole?.permissions).toBe(expected);
  });
});
