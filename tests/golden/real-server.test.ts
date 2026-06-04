import { describe, expect, it } from 'vitest';
import {
  ALL,
  has,
  NONE,
  PermissionFlagsBits,
  toFlagNames,
  type PermissionName,
  type PermissionSet,
} from '../../src/domain/permissions.js';
import { computeChannelPermissions } from '../../src/engine/effective-permissions.js';
import { channel, guild, member, overwrite, perms, role } from '../support/builders.js';

/**
 * GROUNDING (raw): the 6 observed scenarios rebuilt in the engine, asserted
 * against the `raw` captured from a REAL Discord server via `permissionsFor`
 * (scripts/setup-goldens.ts `capture-all`, 2026-06-04). This is independent of
 * the official-pseudocode differential test — it pins the engine to what Discord
 * actually computed. `effective` is grounded separately (needs human action).
 *
 * `EVERYONE` is the test server's real @everyone defaults, themselves observed
 * (OBS-VIEW-DENY raw + ViewChannel).
 */
const EVERYONE_NAMES: PermissionName[] = [
  'AddReactions',
  'AttachFiles',
  'ChangeNickname',
  'Connect',
  'CreateEvents',
  'CreateGuildExpressions',
  'CreateInstantInvite',
  'CreatePrivateThreads',
  'CreatePublicThreads',
  'EmbedLinks',
  'MentionEveryone',
  'ReadMessageHistory',
  'RequestToSpeak',
  'SendMessages',
  'SendMessagesInThreads',
  'SendPolls',
  'SendVoiceMessages',
  'Speak',
  'Stream',
  'UseApplicationCommands',
  'UseEmbeddedActivities',
  'UseExternalApps',
  'UseExternalEmojis',
  'UseExternalSounds',
  'UseExternalStickers',
  'UseSoundboard',
  'UseVAD',
  'ViewChannel',
];
const EVERYONE = perms(...EVERYONE_NAMES);

const without = (...drop: PermissionName[]): PermissionName[] =>
  EVERYONE_NAMES.filter((n) => !drop.includes(n)).sort();

interface Case {
  readonly id: string;
  readonly guild: ReturnType<typeof guild>;
  readonly channelId: string;
  readonly observedRaw: PermissionName[];
}

const cases: Case[] = [
  {
    id: 'OBS-VIEW-DENY',
    guild: guild({
      ownerId: 'nobody',
      everyone: EVERYONE,
      members: [member('u1', [])],
      channels: [channel('c', 'text', [overwrite('g', 'role', NONE, perms('ViewChannel'))])],
    }),
    channelId: 'c',
    observedRaw: without('ViewChannel'),
  },
  {
    id: 'OBS-LAYERED',
    guild: guild({
      ownerId: 'nobody',
      everyone: EVERYONE,
      roles: [role('r1', NONE), role('r2', NONE)],
      members: [member('u1', ['r1', 'r2'])],
      channels: [
        channel('c', 'text', [
          overwrite('g', 'role', NONE, perms('SendMessages')),
          overwrite('r1', 'role', perms('SendMessages'), NONE),
          overwrite('r2', 'role', NONE, perms('ReadMessageHistory')),
          overwrite('u1', 'member', perms('ReadMessageHistory'), NONE),
        ]),
      ],
    }),
    channelId: 'c',
    observedRaw: without(),
  },
  {
    id: 'OBS-THREAD-SEND',
    guild: guild({
      ownerId: 'nobody',
      everyone: EVERYONE,
      members: [member('u1', [])],
      channels: [
        channel('c', 'text', [overwrite('g', 'role', NONE, perms('SendMessagesInThreads'))]),
        channel('t', 'thread', [], 'c'),
      ],
    }),
    channelId: 't',
    observedRaw: without('SendMessagesInThreads'),
  },
  {
    id: 'OBS-ADMIN',
    guild: guild({
      ownerId: 'nobody',
      everyone: EVERYONE,
      roles: [role('admin', perms('Administrator'))],
      members: [member('u1', ['admin'])],
      channels: [
        channel('c', 'text', [overwrite('g', 'role', NONE, perms('ViewChannel', 'SendMessages'))]),
      ],
    }),
    channelId: 'c',
    observedRaw: toFlagNames(ALL).sort(),
  },
  {
    id: 'OBS-OWNER',
    guild: guild({
      ownerId: 'u1',
      everyone: EVERYONE,
      members: [member('u1', [])],
      channels: [
        channel('c', 'text', [overwrite('g', 'role', NONE, perms('ViewChannel', 'SendMessages'))]),
      ],
    }),
    channelId: 'c',
    observedRaw: toFlagNames(ALL).sort(),
  },
  {
    id: 'OBS-VOICE-CONNECT',
    guild: guild({
      ownerId: 'nobody',
      everyone: EVERYONE,
      members: [member('u1', [])],
      channels: [channel('c', 'voice', [overwrite('g', 'role', NONE, perms('Connect'))])],
    }),
    channelId: 'c',
    observedRaw: without('Connect'),
  },
];

describe('grounding — engine.raw vs real Discord permissionsFor', () => {
  for (const c of cases) {
    it(`${c.id}: raw matches the real server`, () => {
      const { raw } = computeChannelPermissions(c.guild, 'u1', c.channelId);
      expect(toFlagNames(raw).sort()).toEqual(c.observedRaw);
    });
  }
});

/**
 * GROUNDING (effective): the key behavioral facts a non-admin sub-account
 * actually observed in the real client (2026-06-04). These corrected two
 * spec-derived assumptions — the thread send-gate and EP-DENY-CONNECT.
 */
const effectiveOf = (id: string): PermissionSet => {
  const c = cases.find((x) => x.id === id);
  if (!c) throw new Error(`no case ${id}`);
  return computeChannelPermissions(c.guild, 'u1', c.channelId).effective;
};

describe('grounding — engine.effective vs observed behavior', () => {
  it('OBS-VIEW-DENY: 見えない → effective is empty', () => {
    expect(effectiveOf('OBS-VIEW-DENY')).toBe(NONE);
  });

  it('OBS-LAYERED: 送れる・履歴見える', () => {
    const e = effectiveOf('OBS-LAYERED');
    expect(has(e, PermissionFlagsBits.SendMessages)).toBe(true);
    expect(has(e, PermissionFlagsBits.ReadMessageHistory)).toBe(true);
  });

  it('OBS-THREAD-SEND: スレッド送信不可 → effective lacks SendMessages', () => {
    expect(has(effectiveOf('OBS-THREAD-SEND'), PermissionFlagsBits.SendMessages)).toBe(false);
  });

  it('OBS-VOICE-CONNECT: 参加不可 → effective lacks Speak/Stream', () => {
    const e = effectiveOf('OBS-VOICE-CONNECT');
    expect(has(e, PermissionFlagsBits.Speak)).toBe(false);
    expect(has(e, PermissionFlagsBits.Stream)).toBe(false);
  });

  it('OBS-ADMIN / OBS-OWNER: 全許可', () => {
    expect(effectiveOf('OBS-ADMIN')).toBe(ALL);
    expect(effectiveOf('OBS-OWNER')).toBe(ALL);
  });
});
