import { ChannelType as DT, OverwriteType } from 'discord-api-types/v10';
import { describe, expect, it } from 'vitest';
import { PermissionFlagsBits } from '../../src/domain/permissions.js';
import {
  mapChannel,
  mapChannelType,
  mapMember,
  mapOverwrite,
  mapRole,
  type DjsChannel,
  type DjsMember,
} from '../../src/fetch/map.js';

const bf = (bitfield: bigint): { bitfield: bigint } => ({ bitfield });

describe('mapChannelType — exhaustive over Discord channel types', () => {
  const cases: [DT, 'text' | 'voice' | 'stage' | 'forum' | 'thread' | null][] = [
    [DT.GuildText, 'text'],
    [DT.GuildAnnouncement, 'text'],
    [DT.GuildVoice, 'voice'],
    [DT.GuildStageVoice, 'stage'],
    [DT.GuildForum, 'forum'],
    [DT.GuildMedia, 'forum'],
    [DT.PublicThread, 'thread'],
    [DT.PrivateThread, 'thread'],
    [DT.AnnouncementThread, 'thread'],
    [DT.GuildCategory, null],
  ];
  for (const [type, expected] of cases) {
    it(`${DT[type]} → ${String(expected)}`, () => {
      expect(mapChannelType(type)).toBe(expected);
    });
  }

  it('throws on an unsupported type (e.g. GuildDirectory / Hub)', () => {
    expect(() => mapChannelType(DT.GuildDirectory)).toThrow(/unsupported channel type/);
  });
});

describe('mapRole / mapOverwrite — bitfield → decimal string', () => {
  it('maps role permissions and keeps position', () => {
    const bits = PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages;
    expect(mapRole({ id: 'r', permissions: bf(bits), position: 3, managed: false })).toEqual({
      id: 'r',
      permissions: String(bits),
      position: 3,
      managed: false,
    });
  });

  it('maps empty permissions to "0"', () => {
    expect(mapRole({ id: 'r', permissions: bf(0n), position: 0, managed: false }).permissions).toBe(
      '0',
    );
  });

  it('carries the display name through when present, omits it when absent', () => {
    expect(
      mapRole({ id: 'r', name: 'Moderator', permissions: bf(0n), position: 1, managed: false })
        .name,
    ).toBe('Moderator');
    expect('name' in mapRole({ id: 'r', permissions: bf(0n), position: 1, managed: true })).toBe(
      false,
    );
  });

  it('maps overwrite type and allow/deny', () => {
    expect(
      mapOverwrite({ id: 'x', type: OverwriteType.Role, allow: bf(1n), deny: bf(2n) }),
    ).toEqual({
      id: 'x',
      type: 'role',
      allow: '1',
      deny: '2',
    });
    expect(
      mapOverwrite({ id: 'y', type: OverwriteType.Member, allow: bf(0n), deny: bf(0n) }).type,
    ).toBe('member');
  });
});

describe('mapChannel', () => {
  it('maps a text channel with overwrites; omits parentId even under a category', () => {
    const c: DjsChannel = {
      id: 'c1',
      type: DT.GuildText,
      parentId: 'cat',
      permissionOverwrites: {
        cache: new Map([['g', { id: 'g', type: OverwriteType.Role, allow: bf(0n), deny: bf(1n) }]]),
      },
    };
    expect(mapChannel(c)).toEqual({
      id: 'c1',
      type: 'text',
      overwrites: [{ id: 'g', type: 'role', allow: '0', deny: '1' }],
    });
  });

  it('maps a thread WITH its parentId (inheritance)', () => {
    const c: DjsChannel = { id: 't1', type: DT.PublicThread, parentId: 'c1' };
    expect(mapChannel(c)).toEqual({ id: 't1', type: 'thread', overwrites: [], parentId: 'c1' });
  });

  it('maps an orphan thread (null parent) WITHOUT parentId → engine throws later', () => {
    const c: DjsChannel = { id: 't2', type: DT.PublicThread, parentId: null };
    expect(mapChannel(c)).toEqual({ id: 't2', type: 'thread', overwrites: [] });
  });

  it('excludes categories (returns null)', () => {
    expect(mapChannel({ id: 'cat', type: DT.GuildCategory, parentId: null })).toBeNull();
  });

  it('carries the channel name through when present', () => {
    const c: DjsChannel = { id: 'c1', type: DT.GuildText, parentId: null, name: 'general' };
    expect(mapChannel(c)).toEqual({ id: 'c1', type: 'text', overwrites: [], name: 'general' });
  });
});

describe('mapMember', () => {
  const member = (roleIds: string[], ts: number | null): DjsMember => ({
    id: 'u1',
    roles: { cache: new Map(roleIds.map((id) => [id, {}])) },
    communicationDisabledUntilTimestamp: ts,
  });

  it('drops the implicit @everyone role and omits timeout when null', () => {
    expect(mapMember(member(['g', 'r1'], null), 'g')).toEqual({ userId: 'u1', roleIds: ['r1'] });
  });

  it('converts the timeout timestamp to ISO', () => {
    const ts = Date.parse('2999-01-01T00:00:00.000Z');
    expect(mapMember(member([], ts), 'g')).toEqual({
      userId: 'u1',
      roleIds: [],
      communicationDisabledUntil: '2999-01-01T00:00:00.000Z',
    });
  });

  it('carries the display name through when present', () => {
    const m: DjsMember = {
      id: 'u1',
      roles: { cache: new Map([['r1', {}]]) },
      communicationDisabledUntilTimestamp: null,
      displayName: 'Alice',
    };
    expect(mapMember(m, 'g')).toEqual({ userId: 'u1', roleIds: ['r1'], displayName: 'Alice' });
  });
});
