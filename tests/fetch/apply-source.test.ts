import type { Client } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { fromFlagNames } from '../../src/domain/permissions.js';
import type { Guild } from '../../src/domain/types.js';
import { applyChanges } from '../../src/fetch/apply-source.js';
import type { Change } from '../../src/operate/diff.js';
import { parseGuild } from '../support/load.js';

/**
 * Contract tests for `applyChanges` (IO orchestration, M5 Slice B).
 * Calibration: stub client (injected) + concrete spy assertions.
 * The SUT is NOT edited — only the stub client boundary is cast.
 */

// ---------------------------------------------------------------------------
// Stub helpers
// ---------------------------------------------------------------------------

interface StubRole {
  setPermissions: ReturnType<typeof vi.fn>;
}

interface StubChannel {
  permissionOverwrites: { edit: ReturnType<typeof vi.fn> };
}

interface StubMember {
  roles: {
    add: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };
}

interface StubGuild {
  roles: { fetch: ReturnType<typeof vi.fn> };
  channels: { fetch: ReturnType<typeof vi.fn> };
  members: { fetch: ReturnType<typeof vi.fn> };
}

/**
 * Build a stub Client whose `guilds.fetch` resolves to a stub guild.
 * Each role id maps to a `setPermissions` spy; each channel id maps to a
 * `permissionOverwrites.edit` spy; each user id maps to a `StubMember`.
 * Unknown ids resolve to `null` (live-not-found).
 */
function makeClient(opts: {
  roles?: Record<string, StubRole>;
  channels?: Record<string, StubChannel>;
  members?: Record<string, StubMember>;
}): { client: Client; guild: StubGuild } {
  const guild: StubGuild = {
    roles: {
      fetch: vi.fn((id: string) =>
        Promise.resolve(opts.roles !== undefined ? (opts.roles[id] ?? null) : null),
      ),
    },
    channels: {
      fetch: vi.fn((id: string) =>
        Promise.resolve(opts.channels !== undefined ? (opts.channels[id] ?? null) : null),
      ),
    },
    members: {
      fetch: vi.fn((id: string) =>
        Promise.resolve(opts.members !== undefined ? (opts.members[id] ?? null) : null),
      ),
    },
  };

  const client = {
    guilds: {
      fetch: vi.fn(() => Promise.resolve(guild)),
    },
  } as unknown as Client;

  return { client, guild };
}

function makeRole(): StubRole {
  return { setPermissions: vi.fn().mockResolvedValue(undefined) };
}

function makeChannel(): StubChannel {
  return { permissionOverwrites: { edit: vi.fn().mockResolvedValue(undefined) } };
}

function makeMember(): StubMember {
  return {
    roles: {
      add: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    },
  };
}

// ---------------------------------------------------------------------------
// Desired guild fixture
// ---------------------------------------------------------------------------

const GUILD_ID = 'g1';
const ROLE_ID = 'r1';
const CHANNEL_ID = 'c1';
const TARGET_ID = 'r2';

/**
 * Minimal desired guild used as the `desired` arg throughout.
 * Role r1 has ViewChannel + SendMessages; channel c1 has an overwrite for r2
 * with allow=ViewChannel, deny=SendMessages.
 */
const desired: Guild = parseGuild({
  id: GUILD_ID,
  ownerId: 'owner',
  roles: [{ id: ROLE_ID, permissions: ['ViewChannel', 'SendMessages'], position: 1 }],
  members: [],
  channels: [
    {
      id: CHANNEL_ID,
      type: 'text',
      overwrites: [{ id: TARGET_ID, type: 'role', allow: ['ViewChannel'], deny: ['SendMessages'] }],
    },
  ],
});

// Expected exact bigint for role r1
const EXPECTED_ROLE_PERMISSIONS = fromFlagNames(['ViewChannel', 'SendMessages']);

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('applyChanges — role-permissions', () => {
  it('calls setPermissions once with the exact desired bigint and a reason string', async () => {
    const stubRole = makeRole();
    const { client } = makeClient({ roles: { [ROLE_ID]: stubRole } });

    const changes: readonly Change[] = [
      { kind: 'role-permissions', roleId: ROLE_ID, added: 0n, removed: 0n },
    ];

    const result = await applyChanges(client, GUILD_ID, changes, desired);

    expect(stubRole.setPermissions).toHaveBeenCalledTimes(1);
    // First positional arg is the desired bigint
    const [permArg, reasonArg] = stubRole.setPermissions.mock.calls[0] as [bigint, string];
    expect(permArg).toBe(EXPECTED_ROLE_PERMISSIONS);
    // Second positional arg is a non-empty reason string
    expect(typeof reasonArg).toBe('string');
    expect(reasonArg.length).toBeGreaterThan(0);

    expect(result.applied).toHaveLength(1);
    expect(result.applied[0]).toStrictEqual({ kind: 'role-permissions', targetId: ROLE_ID });
    expect(result.stoppedAt).toBeUndefined();
  });
});

describe('applyChanges — channel-overwrite EXACT options', () => {
  it('passes ViewChannel=true, SendMessages=false, ManageMessages=null to edit', async () => {
    const stubChannel = makeChannel();
    const { client } = makeClient({ channels: { [CHANNEL_ID]: stubChannel } });

    const changes: readonly Change[] = [
      {
        kind: 'channel-overwrite',
        channelId: CHANNEL_ID,
        targetId: TARGET_ID,
        targetType: 'role',
        op: 'add',
        allowAdded: 0n,
        allowRemoved: 0n,
        denyAdded: 0n,
        denyRemoved: 0n,
      },
    ];

    const result = await applyChanges(client, GUILD_ID, changes, desired);

    expect(stubChannel.permissionOverwrites.edit).toHaveBeenCalledTimes(1);
    const [calledTargetId, options, meta] = stubChannel.permissionOverwrites.edit.mock.calls[0] as [
      string,
      Record<string, boolean | null>,
      { reason: string },
    ];

    expect(calledTargetId).toBe(TARGET_ID);
    // Concrete per-permission assertions — no tautologies
    expect(options['ViewChannel']).toBe(true);
    expect(options['SendMessages']).toBe(false);
    expect(options['ManageMessages']).toBeNull();
    // reason is propagated
    expect(typeof meta.reason).toBe('string');
    expect(meta.reason.length).toBeGreaterThan(0);

    expect(result.applied).toHaveLength(1);
    expect(result.applied[0]).toStrictEqual({
      kind: 'channel-overwrite',
      targetId: TARGET_ID,
      channelId: CHANNEL_ID,
    });
    expect(result.stoppedAt).toBeUndefined();
  });
});

describe('applyChanges — application order', () => {
  it('applies multiple changes strictly in array order', async () => {
    const ROLE_ID_2 = 'r_order_2';
    const desiredWithTwo: Guild = parseGuild({
      id: GUILD_ID,
      ownerId: 'owner',
      roles: [
        { id: ROLE_ID, permissions: ['ViewChannel'], position: 1 },
        { id: ROLE_ID_2, permissions: ['SendMessages'], position: 2 },
      ],
      members: [],
      channels: [],
    });

    const stub1 = makeRole();
    const stub2 = makeRole();
    const { client } = makeClient({ roles: { [ROLE_ID]: stub1, [ROLE_ID_2]: stub2 } });

    const changes: readonly Change[] = [
      { kind: 'role-permissions', roleId: ROLE_ID, added: 0n, removed: 0n },
      { kind: 'role-permissions', roleId: ROLE_ID_2, added: 0n, removed: 0n },
    ];

    const result = await applyChanges(client, GUILD_ID, changes, desiredWithTwo);

    // Both applied successfully
    expect(result.applied).toHaveLength(2);
    expect(result.stoppedAt).toBeUndefined();

    // stub1 was called before stub2: compare mock call timestamps via invocationCallOrder
    const order1 = stub1.setPermissions.mock.invocationCallOrder[0]!;
    const order2 = stub2.setPermissions.mock.invocationCallOrder[0]!;
    expect(order1).toBeLessThan(order2);

    // Applied list reflects the same order
    expect(result.applied[0]?.targetId).toBe(ROLE_ID);
    expect(result.applied[1]?.targetId).toBe(ROLE_ID_2);
  });
});

describe('applyChanges — stop-on-failure', () => {
  it('stops at the failing change, records it, and never calls later writes', async () => {
    const ROLE_ID_FAIL = 'r_fail';
    const ROLE_ID_THIRD = 'r_third';

    const desiredThree: Guild = parseGuild({
      id: GUILD_ID,
      ownerId: 'owner',
      roles: [
        { id: ROLE_ID, permissions: ['ViewChannel'], position: 1 },
        { id: ROLE_ID_FAIL, permissions: ['SendMessages'], position: 2 },
        { id: ROLE_ID_THIRD, permissions: ['ManageMessages'], position: 3 },
      ],
      members: [],
      channels: [],
    });

    const stub1 = makeRole(); // succeeds
    const stub2: StubRole = { setPermissions: vi.fn().mockRejectedValue(new Error('boom')) };
    const stub3 = makeRole(); // must not be called

    const { client } = makeClient({
      roles: { [ROLE_ID]: stub1, [ROLE_ID_FAIL]: stub2, [ROLE_ID_THIRD]: stub3 },
    });

    const change1: Change = { kind: 'role-permissions', roleId: ROLE_ID, added: 0n, removed: 0n };
    const change2: Change = {
      kind: 'role-permissions',
      roleId: ROLE_ID_FAIL,
      added: 0n,
      removed: 0n,
    };
    const change3: Change = {
      kind: 'role-permissions',
      roleId: ROLE_ID_THIRD,
      added: 0n,
      removed: 0n,
    };

    // Must resolve (not reject) — stop-on-failure design
    const result = await applyChanges(client, GUILD_ID, [change1, change2, change3], desiredThree);

    // Only the first change was applied
    expect(result.applied).toHaveLength(1);
    expect(result.applied[0]?.targetId).toBe(ROLE_ID);

    // stoppedAt points to the second change with the error message
    expect(result.stoppedAt).toBeDefined();
    expect(result.stoppedAt!.change).toBe(change2);
    expect(result.stoppedAt!.message).toContain('boom');

    // The third spy was never invoked
    expect(stub3.setPermissions).not.toHaveBeenCalled();
  });
});

describe('applyChanges — missing-target skipped', () => {
  it('does not attempt any write for a missing-target change and omits it from applied', async () => {
    const stubRole = makeRole();
    const { client } = makeClient({ roles: { [ROLE_ID]: stubRole } });

    const changes: readonly Change[] = [
      { kind: 'missing-target', targetType: 'role', id: 'nonexistent' },
    ];

    const result = await applyChanges(client, GUILD_ID, changes, desired);

    expect(stubRole.setPermissions).not.toHaveBeenCalled();
    expect(result.applied).toHaveLength(0);
    expect(result.stoppedAt).toBeUndefined();
  });
});

describe('applyChanges — defensive: role absent from desired', () => {
  it('resolves with stoppedAt containing a missing-desired-state message, no setPermissions call', async () => {
    const UNKNOWN_ROLE_ID = 'r_not_in_desired';
    const stubRole = makeRole();
    const { client } = makeClient({ roles: { [UNKNOWN_ROLE_ID]: stubRole } });

    const changes: readonly Change[] = [
      { kind: 'role-permissions', roleId: UNKNOWN_ROLE_ID, added: 0n, removed: 0n },
    ];

    // desired does NOT contain UNKNOWN_ROLE_ID
    const result = await applyChanges(client, GUILD_ID, changes, desired);

    expect(stubRole.setPermissions).not.toHaveBeenCalled();
    expect(result.applied).toHaveLength(0);
    expect(result.stoppedAt).toBeDefined();
    expect(result.stoppedAt!.message).toMatch(/desired state missing role/);
    expect(result.stoppedAt!.change).toStrictEqual({
      kind: 'role-permissions',
      roleId: UNKNOWN_ROLE_ID,
      added: 0n,
      removed: 0n,
    });
  });
});

// ---------------------------------------------------------------------------
// Defensive branch tests (lines ~94, ~103, ~107)
// ---------------------------------------------------------------------------

describe('applyChanges — defensive: guild.roles.fetch resolves null (line ~94)', () => {
  it('resolves with stoppedAt matching /not found on the live guild/, no setPermissions call', async () => {
    // makeClient resolves unknown ids to null by default — pass no roles entry for ROLE_ID
    const sentinelRole = makeRole(); // a decoy for a different id, ensuring spy isolation
    const { client } = makeClient({ roles: { r_other: sentinelRole } });

    const change: Change = { kind: 'role-permissions', roleId: ROLE_ID, added: 0n, removed: 0n };
    // desired DOES contain ROLE_ID, so we get past the desired-check and reach roles.fetch
    const result = await applyChanges(client, GUILD_ID, [change], desired);

    expect(sentinelRole.setPermissions).not.toHaveBeenCalled();
    expect(result.applied).toHaveLength(0);
    expect(result.stoppedAt).toBeDefined();
    expect(result.stoppedAt!.message).toMatch(/not found on the live guild/);
    expect(result.stoppedAt!.change).toStrictEqual(change);
  });
});

describe('applyChanges — defensive: guild.channels.fetch resolves null (line ~107)', () => {
  it('resolves with stoppedAt matching /not found or not editable/, no edit call', async () => {
    // channels map is empty → fetch(CHANNEL_ID) resolves to null
    const { client } = makeClient({ channels: {} });

    const change: Change = {
      kind: 'channel-overwrite',
      channelId: CHANNEL_ID,
      targetId: TARGET_ID,
      targetType: 'role',
      op: 'add',
      allowAdded: 0n,
      allowRemoved: 0n,
      denyAdded: 0n,
      denyRemoved: 0n,
    };
    // desired DOES contain CHANNEL_ID + overwrite for TARGET_ID, so we pass the desired-check
    const result = await applyChanges(client, GUILD_ID, [change], desired);

    expect(result.applied).toHaveLength(0);
    expect(result.stoppedAt).toBeDefined();
    expect(result.stoppedAt!.message).toMatch(/not found or not editable/);
    expect(result.stoppedAt!.change).toStrictEqual(change);
  });
});

describe('applyChanges — defensive: desired state missing overwrite (line ~103)', () => {
  it('resolves with stoppedAt matching /desired state missing overwrite/, no edit call', async () => {
    const MISSING_TARGET_ID = 'r_not_in_desired_overwrite';
    const stubChannel = makeChannel();
    const { client } = makeClient({ channels: { [CHANNEL_ID]: stubChannel } });

    const change: Change = {
      kind: 'channel-overwrite',
      channelId: CHANNEL_ID,
      // This targetId has no overwrite entry in the desired guild fixture
      targetId: MISSING_TARGET_ID,
      targetType: 'role',
      op: 'add',
      allowAdded: 0n,
      allowRemoved: 0n,
      denyAdded: 0n,
      denyRemoved: 0n,
    };
    const result = await applyChanges(client, GUILD_ID, [change], desired);

    expect(stubChannel.permissionOverwrites.edit).not.toHaveBeenCalled();
    expect(result.applied).toHaveLength(0);
    expect(result.stoppedAt).toBeDefined();
    expect(result.stoppedAt!.message).toMatch(/desired state missing overwrite/);
    expect(result.stoppedAt!.change).toStrictEqual(change);
  });
});

// ---------------------------------------------------------------------------
// member-roles tests
// ---------------------------------------------------------------------------

const USER_ID = 'u1';
const ROLE_ADDED_ID = 'ra1';
const ROLE_REMOVED_ID = 'rr1';

describe('applyChanges — member-roles: add and remove', () => {
  it('fetches the member, calls roles.add and roles.remove with the right ids and reason, records applied', async () => {
    const stubMember = makeMember();
    const { client, guild } = makeClient({ members: { [USER_ID]: stubMember } });

    const change: Change = {
      kind: 'member-roles',
      userId: USER_ID,
      rolesAdded: [ROLE_ADDED_ID],
      rolesRemoved: [ROLE_REMOVED_ID],
    };

    const result = await applyChanges(client, GUILD_ID, [change], desired);

    // members.fetch was called with the correct user id
    expect(guild.members.fetch).toHaveBeenCalledWith(USER_ID);

    // roles.add called once with the added ids and the warden reason string
    expect(stubMember.roles.add).toHaveBeenCalledTimes(1);
    const [addedIds, addReason] = stubMember.roles.add.mock.calls[0] as [readonly string[], string];
    expect(addedIds).toStrictEqual([ROLE_ADDED_ID]);
    expect(typeof addReason).toBe('string');
    expect(addReason.length).toBeGreaterThan(0);

    // roles.remove called once with the removed ids and a reason string
    expect(stubMember.roles.remove).toHaveBeenCalledTimes(1);
    const [removedIds, removeReason] = stubMember.roles.remove.mock.calls[0] as [
      readonly string[],
      string,
    ];
    expect(removedIds).toStrictEqual([ROLE_REMOVED_ID]);
    expect(typeof removeReason).toBe('string');
    expect(removeReason.length).toBeGreaterThan(0);

    // applied records the member change
    expect(result.applied).toHaveLength(1);
    expect(result.applied[0]).toStrictEqual({ kind: 'member-roles', targetId: USER_ID });
    expect(result.stoppedAt).toBeUndefined();
  });
});

describe('applyChanges — member-roles: only rolesAdded (empty rolesRemoved)', () => {
  it('calls roles.add but NOT roles.remove when rolesRemoved is empty', async () => {
    const stubMember = makeMember();
    const { client } = makeClient({ members: { [USER_ID]: stubMember } });

    const change: Change = {
      kind: 'member-roles',
      userId: USER_ID,
      rolesAdded: [ROLE_ADDED_ID],
      rolesRemoved: [],
    };

    const result = await applyChanges(client, GUILD_ID, [change], desired);

    expect(stubMember.roles.add).toHaveBeenCalledTimes(1);
    expect(stubMember.roles.remove).not.toHaveBeenCalled();

    expect(result.applied).toHaveLength(1);
    expect(result.applied[0]).toStrictEqual({ kind: 'member-roles', targetId: USER_ID });
    expect(result.stoppedAt).toBeUndefined();
  });
});

describe('applyChanges — member-roles: only rolesRemoved (empty rolesAdded)', () => {
  it('calls roles.remove but NOT roles.add when rolesAdded is empty', async () => {
    const stubMember = makeMember();
    const { client } = makeClient({ members: { [USER_ID]: stubMember } });

    const change: Change = {
      kind: 'member-roles',
      userId: USER_ID,
      rolesAdded: [],
      rolesRemoved: [ROLE_REMOVED_ID],
    };

    const result = await applyChanges(client, GUILD_ID, [change], desired);

    expect(stubMember.roles.add).not.toHaveBeenCalled();
    expect(stubMember.roles.remove).toHaveBeenCalledTimes(1);

    expect(result.applied).toHaveLength(1);
    expect(result.applied[0]).toStrictEqual({ kind: 'member-roles', targetId: USER_ID });
    expect(result.stoppedAt).toBeUndefined();
  });
});

describe('applyChanges — member-roles: roles.add rejects → stop-on-failure', () => {
  it('returns stoppedAt with the failing change and does not apply subsequent changes', async () => {
    const ROLE_AFTER_ID = 'r_after_member';
    const desiredWithRole: Guild = parseGuild({
      id: GUILD_ID,
      ownerId: 'owner',
      roles: [{ id: ROLE_AFTER_ID, permissions: ['ViewChannel'], position: 1 }],
      members: [],
      channels: [],
    });

    const failingMember: StubMember = {
      roles: {
        add: vi.fn().mockRejectedValue(new Error('missing permissions')),
        remove: vi.fn().mockResolvedValue(undefined),
      },
    };
    const afterRole = makeRole(); // must not be called

    const { client } = makeClient({
      members: { [USER_ID]: failingMember },
      roles: { [ROLE_AFTER_ID]: afterRole },
    });

    const memberChange: Change = {
      kind: 'member-roles',
      userId: USER_ID,
      rolesAdded: [ROLE_ADDED_ID],
      rolesRemoved: [],
    };
    const roleChange: Change = {
      kind: 'role-permissions',
      roleId: ROLE_AFTER_ID,
      added: 0n,
      removed: 0n,
    };

    // Must resolve (not reject) — stop-on-failure design
    const result = await applyChanges(
      client,
      GUILD_ID,
      [memberChange, roleChange],
      desiredWithRole,
    );

    // Nothing was applied before the failure
    expect(result.applied).toHaveLength(0);

    // stoppedAt points to the member change with the error message
    expect(result.stoppedAt).toBeDefined();
    expect(result.stoppedAt!.change).toBe(memberChange);
    expect(result.stoppedAt!.message).toContain('missing permissions');

    // The subsequent role write was never invoked
    expect(afterRole.setPermissions).not.toHaveBeenCalled();
  });
});
