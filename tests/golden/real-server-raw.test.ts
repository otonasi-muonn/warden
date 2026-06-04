import { describe, expect, it } from 'vitest';
import { ALL, toFlagNames, type PermissionName } from '../../src/domain/permissions.js';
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
const NONE = 0n;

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
