import { describe, expect, it } from 'vitest';
import { toFlagNames } from '../../../src/domain/permissions.js';
import { computeChannelPermissions } from '../../../src/engine/effective-permissions.js';
import { channel, guild, member, perms } from '../../support/builders.js';

/** Error paths and timeout edge cases — invalid input must fail loudly, not silently mis-compute. */

const simple = () =>
  guild({
    ownerId: 'nobody',
    everyone: perms('ViewChannel', 'SendMessages'),
    members: [member('u1', [])],
    channels: [channel('c1', 'text')],
  });

describe('invalid input', () => {
  it('throws on an unknown member', () => {
    expect(() => computeChannelPermissions(simple(), 'ghost', 'c1')).toThrow(/member not found/);
  });

  it('throws on an unknown channel', () => {
    expect(() => computeChannelPermissions(simple(), 'u1', 'ghost')).toThrow(/channel not found/);
  });

  it('throws when a member references a missing role', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      members: [member('u1', ['missing'])],
      channels: [channel('c1', 'text')],
    });
    expect(() => computeChannelPermissions(g, 'u1', 'c1')).toThrow(/role not found/);
  });

  it('throws on a thread without a parent', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      members: [member('u1', [])],
      channels: [channel('t1', 'thread')],
    });
    expect(() => computeChannelPermissions(g, 'u1', 't1')).toThrow(/thread without parent/);
  });

  it('throws when a thread parent is missing', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      members: [member('u1', [])],
      channels: [channel('t1', 'thread', [], 'missing')],
    });
    expect(() => computeChannelPermissions(g, 'u1', 't1')).toThrow(/channel not found/);
  });
});

describe('timeout edge cases', () => {
  it('ignores an unparseable timeout timestamp (treated as not timed out)', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel', 'SendMessages'),
      members: [member('u1', [], 'not-a-date')],
      channels: [channel('c1', 'text')],
    });
    const { effective } = computeChannelPermissions(g, 'u1', 'c1');
    expect(toFlagNames(effective).sort()).toEqual(['SendMessages', 'ViewChannel']);
  });

  it('treats an expired (past) timeout as not timed out', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel', 'SendMessages'),
      members: [member('u1', [], '2000-01-01T00:00:00.000Z')],
      channels: [channel('c1', 'text')],
    });
    const { effective } = computeChannelPermissions(g, 'u1', 'c1');
    expect(toFlagNames(effective).sort()).toEqual(['SendMessages', 'ViewChannel']);
  });
});
