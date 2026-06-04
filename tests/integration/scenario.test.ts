import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ALL,
  toFlagNames,
  type PermissionName,
  type PermissionSet,
} from '../../src/domain/permissions.js';
import { computeChannelPermissions } from '../../src/engine/effective-permissions.js';
import { parseGuild, type JsonGuild } from '../support/load.js';

/**
 * Integration: a realistic guild snapshot flows through the JSON parser
 * (`tests/support/load.ts`) into the engine, exercising roles, layered
 * overwrites, threads, timeout, admin/owner short-circuit, and orphan
 * overwrites together — the cross-layer check the unit goldens don't cover.
 */
const guild = parseGuild(
  JSON.parse(
    readFileSync(new URL('../fixtures/guild-sample.json', import.meta.url), 'utf8'),
  ) as JsonGuild,
);

const names = (set: PermissionSet): PermissionName[] => toFlagNames(set).sort();
const ALL_NAMES = toFlagNames(ALL).sort();

type Expectation = PermissionName[] | 'ALL' | 'NONE';
const expand = (e: Expectation): PermissionName[] =>
  e === 'ALL' ? ALL_NAMES : e === 'NONE' ? [] : [...e].sort();

interface Case {
  readonly member: string;
  readonly channel: string;
  readonly raw: Expectation;
  readonly effective: Expectation;
}

const cases: Case[] = [
  {
    member: 'plain',
    channel: 'general',
    raw: ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'EmbedLinks', 'Connect', 'Speak'],
    effective: [
      'ViewChannel',
      'SendMessages',
      'ReadMessageHistory',
      'EmbedLinks',
      'Connect',
      'Speak',
    ],
  },
  {
    member: 'mutedUser',
    channel: 'general',
    raw: ['ViewChannel', 'ReadMessageHistory', 'EmbedLinks', 'Connect', 'Speak'],
    effective: ['ViewChannel', 'ReadMessageHistory', 'Connect', 'Speak'],
  },
  {
    member: 'plain',
    channel: 'announcements',
    raw: ['ViewChannel', 'ReadMessageHistory', 'EmbedLinks', 'Connect', 'Speak'],
    effective: ['ViewChannel', 'ReadMessageHistory', 'Connect', 'Speak'],
  },
  {
    member: 'modUser',
    channel: 'announcements',
    raw: [
      'ViewChannel',
      'SendMessages',
      'ReadMessageHistory',
      'EmbedLinks',
      'Connect',
      'Speak',
      'ManageMessages',
      'KickMembers',
      'ManageChannels',
    ],
    effective: [
      'ViewChannel',
      'SendMessages',
      'ReadMessageHistory',
      'EmbedLinks',
      'Connect',
      'Speak',
      'ManageMessages',
      'KickMembers',
      'ManageChannels',
    ],
  },
  {
    // Holds the `mod` role, but `general` has no `mod` overwrite (role-loop miss).
    member: 'modUser',
    channel: 'general',
    raw: [
      'ViewChannel',
      'SendMessages',
      'ReadMessageHistory',
      'EmbedLinks',
      'Connect',
      'Speak',
      'ManageMessages',
      'KickMembers',
      'ManageChannels',
    ],
    effective: [
      'ViewChannel',
      'SendMessages',
      'ReadMessageHistory',
      'EmbedLinks',
      'Connect',
      'Speak',
      'ManageMessages',
      'KickMembers',
      'ManageChannels',
    ],
  },
  {
    member: 'plain',
    channel: 'staff',
    raw: ['SendMessages', 'ReadMessageHistory', 'EmbedLinks', 'Connect', 'Speak'],
    effective: 'NONE',
  },
  {
    member: 'adminUser',
    channel: 'staff',
    raw: 'ALL',
    effective: 'ALL',
  },
  {
    member: 'owner',
    channel: 'staff',
    raw: 'ALL',
    effective: 'ALL',
  },
  {
    member: 'timedUser',
    channel: 'general',
    raw: ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'EmbedLinks', 'Connect', 'Speak'],
    effective: ['ViewChannel', 'ReadMessageHistory'],
  },
  {
    member: 'plain',
    channel: 'thread-1',
    raw: ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'EmbedLinks', 'Connect', 'Speak'],
    // Thread send-gate is SEND_MESSAGES_IN_THREADS (absent) → EmbedLinks suppressed though SendMessages present.
    effective: ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'Connect', 'Speak'],
  },
];

describe('integration — guild-sample snapshot', () => {
  for (const c of cases) {
    it(`${c.member} in ${c.channel}`, () => {
      const { raw, effective } = computeChannelPermissions(guild, c.member, c.channel);
      expect(names(raw)).toEqual(expand(c.raw));
      expect(names(effective)).toEqual(expand(c.effective));
    });
  }
});
