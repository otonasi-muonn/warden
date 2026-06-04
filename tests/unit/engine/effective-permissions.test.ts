import { describe, expect, it } from 'vitest';
import { ALL, NONE, toFlagNames, type PermissionSet } from '../../../src/domain/permissions.js';
import { computeChannelPermissions } from '../../../src/engine/effective-permissions.js';
import {
  channel,
  guild,
  member,
  overwrite,
  perms,
  role,
  TIMED_OUT_UNTIL,
} from '../../support/builders.js';

/**
 * Spec-derived golden cases: one per rule ID in
 * `docs/spec/effective-permissions.md`. These pin our READING of the spec.
 * The independent grounding against real Discord behavior lives in the
 * observed-behavior goldens (these and the impl could in principle share a
 * spec misreading; the observed goldens are the anti-tautology backstop).
 */

/** Assert a permission set equals the expected one, reporting flag names on failure. */
const expectPerms = (actual: PermissionSet, expected: PermissionSet): void => {
  expect({ value: actual, names: toFlagNames(actual).sort() }).toEqual({
    value: expected,
    names: toFlagNames(expected).sort(),
  });
};

describe('EP-BASE — @everyone base OR all role permissions', () => {
  it('ORs @everyone with every held role; effective == raw when view+send present', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel', 'SendMessages', 'ReadMessageHistory'),
      roles: [role('r1', perms('ManageChannels')), role('r2', perms('AttachFiles'))],
      members: [member('u1', ['r1', 'r2'])],
      channels: [channel('c1', 'text')],
    });

    const { raw, effective } = computeChannelPermissions(g, 'u1', 'c1');
    expectPerms(
      raw,
      perms('ViewChannel', 'SendMessages', 'ReadMessageHistory', 'ManageChannels', 'AttachFiles'),
    );
    expectPerms(effective, raw);
  });
});

describe('EP-OWNER — guild owner short-circuits to ALL', () => {
  it('owner gets ALL even with denying overwrites', () => {
    const g = guild({
      ownerId: 'u1',
      everyone: perms('ViewChannel'),
      members: [member('u1', [])],
      channels: [
        channel('c1', 'text', [overwrite('g', 'role', NONE, perms('ViewChannel', 'SendMessages'))]),
      ],
    });

    const { raw, effective } = computeChannelPermissions(g, 'u1', 'c1');
    expectPerms(raw, ALL);
    expectPerms(effective, ALL);
  });
});

describe('EP-ADMIN — Administrator short-circuits and bypasses overwrites', () => {
  it('an admin role yields ALL and ignores channel overwrites', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      roles: [role('r1', perms('Administrator'))],
      members: [member('u1', ['r1'])],
      channels: [
        channel('c1', 'text', [overwrite('g', 'role', NONE, perms('ViewChannel', 'SendMessages'))]),
      ],
    });

    const { raw, effective } = computeChannelPermissions(g, 'u1', 'c1');
    expectPerms(raw, ALL);
    expectPerms(effective, ALL);
  });
});

describe('EP-CH-EVERYONE — channel @everyone overwrite (deny then allow)', () => {
  it('removes a denied bit from raw', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel', 'SendMessages', 'ReadMessageHistory'),
      members: [member('u1', [])],
      channels: [channel('c1', 'text', [overwrite('g', 'role', NONE, perms('SendMessages'))])],
    });

    const { raw } = computeChannelPermissions(g, 'u1', 'c1');
    expectPerms(raw, perms('ViewChannel', 'ReadMessageHistory'));
  });
});

describe('EP-CH-ROLE — role allow re-grants after @everyone deny', () => {
  it('applies role allow after @everyone deny (allow wins)', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel', 'SendMessages', 'ReadMessageHistory'),
      roles: [role('r1', NONE)],
      members: [member('u1', ['r1'])],
      channels: [
        channel('c1', 'text', [
          overwrite('g', 'role', NONE, perms('SendMessages')),
          overwrite('r1', 'role', perms('SendMessages'), NONE),
        ]),
      ],
    });

    const { raw } = computeChannelPermissions(g, 'u1', 'c1');
    expectPerms(raw, perms('ViewChannel', 'SendMessages', 'ReadMessageHistory'));
  });
});

describe('EP-CH-MEMBER — member overwrite applied last (deny then allow)', () => {
  it('member allow re-grants a role-denied bit; member deny removes a role-allowed bit', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel', 'SendMessages', 'ReadMessageHistory'),
      roles: [role('r1', NONE)],
      members: [member('u1', ['r1'])],
      channels: [
        channel('c1', 'text', [
          overwrite('r1', 'role', perms('MentionEveryone'), perms('SendMessages')),
          overwrite('u1', 'member', perms('SendMessages'), perms('MentionEveryone')),
        ]),
      ],
    });

    const { raw } = computeChannelPermissions(g, 'u1', 'c1');
    expectPerms(raw, perms('ViewChannel', 'SendMessages', 'ReadMessageHistory'));
  });
});

describe('EP-DENY-VIEW — denying VIEW_CHANNEL voids effective on the channel', () => {
  it('raw keeps other bits but effective is empty', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel', 'SendMessages', 'ReadMessageHistory', 'ManageChannels'),
      members: [member('u1', [])],
      channels: [channel('c1', 'text', [overwrite('g', 'role', NONE, perms('ViewChannel'))])],
    });

    const { raw, effective } = computeChannelPermissions(g, 'u1', 'c1');
    expectPerms(raw, perms('SendMessages', 'ReadMessageHistory', 'ManageChannels'));
    expectPerms(effective, NONE);
  });
});

describe('EP-DENY-SEND — denying SEND_MESSAGES suppresses its dependents in effective', () => {
  it('raw keeps dependents; effective drops EMBED_LINKS/ATTACH_FILES/MENTION_EVERYONE/SEND_TTS', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms(
        'ViewChannel',
        'SendMessages',
        'EmbedLinks',
        'AttachFiles',
        'MentionEveryone',
        'SendTTSMessages',
        'ReadMessageHistory',
      ),
      members: [member('u1', [])],
      channels: [channel('c1', 'text', [overwrite('g', 'role', NONE, perms('SendMessages'))])],
    });

    const { raw, effective } = computeChannelPermissions(g, 'u1', 'c1');
    expectPerms(
      raw,
      perms(
        'ViewChannel',
        'EmbedLinks',
        'AttachFiles',
        'MentionEveryone',
        'SendTTSMessages',
        'ReadMessageHistory',
      ),
    );
    expectPerms(effective, perms('ViewChannel', 'ReadMessageHistory'));
  });
});

describe('EP-TIMEOUT — timed-out member keeps only VIEW_CHANNEL + READ_MESSAGE_HISTORY', () => {
  it('reduces effective to the timeout-allowed set', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms(
        'ViewChannel',
        'SendMessages',
        'ReadMessageHistory',
        'ManageChannels',
        'MentionEveryone',
      ),
      members: [member('u1', [], TIMED_OUT_UNTIL)],
      channels: [channel('c1', 'text')],
    });

    const { raw, effective } = computeChannelPermissions(g, 'u1', 'c1');
    expectPerms(
      raw,
      perms(
        'ViewChannel',
        'SendMessages',
        'ReadMessageHistory',
        'ManageChannels',
        'MentionEveryone',
      ),
    );
    expectPerms(effective, perms('ViewChannel', 'ReadMessageHistory'));
  });

  it('owner is exempt from timeout reduction (EP-EXEMPT)', () => {
    const g = guild({
      ownerId: 'u1',
      everyone: perms('ViewChannel'),
      members: [member('u1', [], TIMED_OUT_UNTIL)],
      channels: [channel('c1', 'text')],
    });

    const { effective } = computeChannelPermissions(g, 'u1', 'c1');
    expectPerms(effective, ALL);
  });
});

describe('EP-THREAD-INHERIT + EP-THREAD-SEND — thread inherits parent overwrites; send gated by SEND_MESSAGES_IN_THREADS', () => {
  it('raw is computed from the parent channel overwrites', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms(
        'ViewChannel',
        'SendMessages',
        'SendMessagesInThreads',
        'ReadMessageHistory',
        'EmbedLinks',
      ),
      members: [member('u1', [])],
      channels: [
        channel('c1', 'text', [overwrite('g', 'role', NONE, perms('SendMessages'))]),
        channel('t1', 'thread', [], 'c1'),
      ],
    });

    const { raw } = computeChannelPermissions(g, 'u1', 't1');
    // SendMessages denied on the parent; SendMessagesInThreads/EmbedLinks survive into raw.
    expectPerms(
      raw,
      perms('ViewChannel', 'SendMessagesInThreads', 'ReadMessageHistory', 'EmbedLinks'),
    );
  });

  it('in a thread without SEND_MESSAGES_IN_THREADS, effective drops SEND_MESSAGES and its dependents', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms(
        'ViewChannel',
        'SendMessages',
        'ReadMessageHistory',
        'EmbedLinks',
        'AttachFiles',
      ),
      members: [member('u1', [])],
      channels: [
        channel('c1', 'text'), // no SEND_MESSAGES_IN_THREADS anywhere
        channel('t1', 'thread', [], 'c1'),
      ],
    });

    const { raw, effective } = computeChannelPermissions(g, 'u1', 't1');
    expectPerms(
      raw,
      perms('ViewChannel', 'SendMessages', 'ReadMessageHistory', 'EmbedLinks', 'AttachFiles'),
    );
    // Observed (2026-06-04): a SMIT-denied thread can't be posted to → SEND_MESSAGES dropped too.
    expectPerms(effective, perms('ViewChannel', 'ReadMessageHistory'));
  });
});

describe('EP-DENY-CONNECT — denying CONNECT in a voice channel bars participation', () => {
  it('drops connect-dependent voice perms from effective but keeps text/view', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms(
        'ViewChannel',
        'SendMessages',
        'ReadMessageHistory',
        'Connect',
        'Speak',
        'Stream',
        'UseVAD',
      ),
      members: [member('u1', [])],
      channels: [channel('c1', 'voice', [overwrite('g', 'role', NONE, perms('Connect'))])],
    });

    const { raw, effective } = computeChannelPermissions(g, 'u1', 'c1');
    expectPerms(
      raw,
      perms('ViewChannel', 'SendMessages', 'ReadMessageHistory', 'Speak', 'Stream', 'UseVAD'),
    );
    // Observed (2026-06-04): can't join → Speak/Stream/UseVAD unusable; text-chat perms remain.
    expectPerms(effective, perms('ViewChannel', 'SendMessages', 'ReadMessageHistory'));
  });

  it('keeps voice perms when CONNECT is present', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel', 'Connect', 'Speak'),
      members: [member('u1', [])],
      channels: [channel('c1', 'voice')],
    });

    const { effective } = computeChannelPermissions(g, 'u1', 'c1');
    expectPerms(effective, perms('ViewChannel', 'Connect', 'Speak'));
  });

  it('applies to stage channels as well', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel', 'Connect', 'Speak', 'RequestToSpeak'),
      members: [member('u1', [])],
      channels: [channel('c1', 'stage', [overwrite('g', 'role', NONE, perms('Connect'))])],
    });

    const { effective } = computeChannelPermissions(g, 'u1', 'c1');
    expectPerms(effective, perms('ViewChannel'));
  });
});
