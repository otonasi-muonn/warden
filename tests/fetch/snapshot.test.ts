import { describe, expect, it } from 'vitest';
import {
  fromFlagNames,
  has,
  PermissionFlagsBits,
  toFlagNames,
  type PermissionName,
} from '../../src/domain/permissions.js';
import { computeChannelPermissions } from '../../src/engine/effective-permissions.js';
import { snapshotToGuild, type GuildSnapshot } from '../../src/fetch/snapshot.js';

/** Decimal-string permission value, built programmatically (never hand-transcribed). */
const dec = (...names: PermissionName[]): string => String(fromFlagNames(names));

const FIXED_NOW = new Date('2026-06-04T00:00:00.000Z');

const snapshot: GuildSnapshot = {
  id: 'g',
  ownerId: 'owner',
  fetchedAt: '2026-06-04T00:00:00.000Z',
  roles: [
    {
      id: 'g',
      position: 0,
      permissions: dec('ViewChannel', 'SendMessages', 'ReadMessageHistory'),
      managed: false,
    },
    { id: 'admin', position: 5, permissions: dec('Administrator'), managed: false },
    { id: 'r1', position: 1, permissions: '0', managed: false },
  ],
  members: [
    { userId: 'u1', roleIds: ['r1'] },
    { userId: 'tmo', roleIds: [], communicationDisabledUntil: '2999-01-01T00:00:00.000Z' },
  ],
  channels: [
    {
      id: 'c1',
      type: 'text',
      overwrites: [{ id: 'g', type: 'role', allow: dec('SendMessages'), deny: dec('ViewChannel') }],
    },
    { id: 't1', type: 'thread', parentId: 'c1', overwrites: [] },
  ],
};

describe('snapshotToGuild — decimal-string snapshot → domain Guild', () => {
  const guild = snapshotToGuild(snapshot);

  it('parses role permissions from decimal strings to bigint', () => {
    expect(guild.roles.find((r) => r.id === 'g')?.permissions).toBe(
      fromFlagNames(['ViewChannel', 'SendMessages', 'ReadMessageHistory']),
    );
    expect(guild.roles.find((r) => r.id === 'r1')?.permissions).toBe(0n);
    expect(guild.roles.find((r) => r.id === 'admin')?.position).toBe(5);
  });

  it('parses overwrite allow/deny to bigint', () => {
    const ow = guild.channels.find((c) => c.id === 'c1')?.overwrites[0];
    expect(ow?.allow).toBe(fromFlagNames(['SendMessages']));
    expect(ow?.deny).toBe(fromFlagNames(['ViewChannel']));
    expect(ow?.type).toBe('role');
  });

  it('preserves thread parentId and omits the key for non-threads', () => {
    expect(guild.channels.find((c) => c.id === 't1')?.parentId).toBe('c1');
    expect(guild.channels.find((c) => c.id === 'c1')).not.toHaveProperty('parentId');
  });

  it('feeds the engine: @everyone deny ViewChannel then allow SendMessages', () => {
    const { raw } = computeChannelPermissions(guild, 'u1', 'c1', FIXED_NOW);
    expect(has(raw, PermissionFlagsBits.ViewChannel)).toBe(false);
    expect(has(raw, PermissionFlagsBits.SendMessages)).toBe(true);
  });

  it('timeout: ISO communicationDisabledUntil drives the engine with the injected now', () => {
    const g = snapshotToGuild({
      ...snapshot,
      channels: [{ id: 'open', type: 'text', overwrites: [] }],
    });
    const { effective } = computeChannelPermissions(g, 'tmo', 'open', FIXED_NOW);
    // Timed out (until 2999 > now 2026) → only ViewChannel + ReadMessageHistory remain.
    expect(toFlagNames(effective).sort()).toEqual(['ReadMessageHistory', 'ViewChannel']);
  });

  it('carries display names (role/member/channel) through; absent ⇒ key omitted', () => {
    const named = snapshotToGuild({
      id: 'g',
      ownerId: 'owner',
      fetchedAt: '2026-06-04T00:00:00.000Z',
      roles: [{ id: 'g', position: 0, permissions: '0', managed: false, name: '@everyone' }],
      members: [{ userId: 'u1', roleIds: [], displayName: 'Alice' }],
      channels: [{ id: 'c1', type: 'text', overwrites: [], name: 'general' }],
    });
    expect(named.roles[0]?.name).toBe('@everyone');
    expect(named.members[0]?.displayName).toBe('Alice');
    expect(named.channels[0]?.name).toBe('general');
    // Absent names ⇒ key omitted (display-only; the engine never reads it).
    expect(guild.roles.find((r) => r.id === 'r1')).not.toHaveProperty('name');
    expect(guild.members.find((m) => m.userId === 'u1')).not.toHaveProperty('displayName');
  });
});
