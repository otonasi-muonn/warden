import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL, has, isSubsetOf, PermissionFlagsBits } from '../../src/domain/permissions.js';
import { computeChannelPermissions } from '../../src/engine/effective-permissions.js';
import { snapshotToGuild, type GuildSnapshot } from '../../src/fetch/snapshot.js';

/**
 * Roundtrip grounding for the fetch path: a REAL snapshot captured from the test
 * server (roster pseudonymized — see scripts/capture-snapshot.ts) flows
 * snapshot → domain → engine and produces sensible results. Proves fetch→domain→
 * engine wiring on real-shaped data (decimal-string permissions, real @everyone).
 */
const snapshot = JSON.parse(
  readFileSync(new URL('./fixtures/guild-snapshot.json', import.meta.url), 'utf8'),
) as GuildSnapshot;
const guild = snapshotToGuild(snapshot);
const FIXED_NOW = new Date('2026-06-04T12:00:00.000Z');
const textChannelId = guild.channels.find((c) => c.type === 'text')!.id;

describe('roundtrip — real snapshot → domain → engine', () => {
  it('owner short-circuits to ALL', () => {
    const { raw, effective } = computeChannelPermissions(guild, 'Owner', textChannelId, FIXED_NOW);
    expect(raw).toBe(ALL);
    expect(effective).toBe(ALL);
  });

  it('a plain member gets the @everyone base in an overwrite-free channel', () => {
    const everyone = guild.roles.find((r) => r.id === guild.id);
    const { raw, effective } = computeChannelPermissions(
      guild,
      'Member_A',
      textChannelId,
      FIXED_NOW,
    );
    expect(raw).toBe(everyone?.permissions);
    expect(has(raw, PermissionFlagsBits.ViewChannel)).toBe(true);
    expect(has(raw, PermissionFlagsBits.SendMessages)).toBe(true);
    // Has view + send → no implicit deny fires → effective equals raw.
    expect(isSubsetOf(effective, raw)).toBe(true);
    expect(effective).toBe(raw);
  });
});
