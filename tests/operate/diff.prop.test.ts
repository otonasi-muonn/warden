/**
 * Round-trip property: applyDiff(live, computeDiff(live, desired)) must, for every
 * desired-listed target, produce the exact desired state. Targets NOT listed in
 * desired must remain exactly as they are in live (explicit-subset guarantee).
 */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { PermissionSet } from '../../src/domain/permissions.js';
import type { Channel, Guild, Role } from '../../src/domain/types.js';
import { applyDiff } from '../../src/operate/apply-in-memory.js';
import type {
  ParsedDesired,
  DesiredRole,
  DesiredChannel,
  DesiredOverwrite,
} from '../../src/operate/desired.js';
import { computeDiff } from '../../src/operate/diff.js';
import { arbPerms } from '../support/arbitrary.js';

// ---------------------------------------------------------------------------
// Arbitraries for the round-trip
// ---------------------------------------------------------------------------

/**
 * An overwrite pair where allow ∩ deny = ∅ (required by parseDesired; here we
 * build the domain directly, so we enforce it manually).
 */
const arbDisjointOverwriteBits: fc.Arbitrary<{ allow: PermissionSet; deny: PermissionSet }> = fc
  .tuple(arbPerms, arbPerms)
  .map(([a, b]) => ({
    allow: a & ~b,
    deny: b & ~a,
  }));

/**
 * Build a random live Guild with non-thread channels only (threads are
 * MissingTarget in computeDiff; they don't participate in the round-trip).
 *
 * Id spaces: guild='G', roles='r0'…'rN', channels='c0'…'cM'.
 * @everyone role (id===guildId) is always present at position 0.
 */
const arbLiveGuild: fc.Arbitrary<Guild> = fc
  .record({
    extraRoleCount: fc.integer({ min: 0, max: 4 }),
    channelCount: fc.integer({ min: 0, max: 4 }),
  })
  .chain(({ extraRoleCount, channelCount }) => {
    const guildId = 'G';
    const extraRoleIds = Array.from({ length: extraRoleCount }, (_, i) => `r${String(i + 1)}`);
    const channelIds = Array.from({ length: channelCount }, (_, i) => `c${String(i + 1)}`);

    const arbExtraRoles: fc.Arbitrary<Role[]> = fc
      .tuple(
        ...extraRoleIds.map((id) =>
          arbPerms.map(
            (p): Role => ({
              id,
              permissions: p,
              position: extraRoleIds.indexOf(id) + 1,
              managed: false,
            }),
          ),
        ),
      )
      .map((roles) => roles);

    const arbChannels: fc.Arbitrary<Channel[]> = fc
      .tuple(
        ...channelIds.map((cid) =>
          fc
            .record({
              overwriteCount: fc.integer({ min: 0, max: 2 }),
            })
            .chain(({ overwriteCount }) => {
              // pick up to overwriteCount overwrites from known targets
              const allTargetIds = [guildId, ...extraRoleIds];
              const targetSubset = allTargetIds.slice(
                0,
                Math.min(overwriteCount, allTargetIds.length),
              );
              return fc
                .tuple(
                  ...targetSubset.map((tid) =>
                    arbDisjointOverwriteBits.map(({ allow, deny }) => ({
                      id: tid,
                      type: 'role' as const,
                      allow,
                      deny,
                    })),
                  ),
                )
                .map(
                  (overwrites): Channel => ({
                    id: cid,
                    type: 'text',
                    overwrites,
                  }),
                );
            }),
        ),
      )
      .map((channels) => channels);

    return fc.tuple(arbPerms, arbExtraRoles, arbChannels).map(
      ([everyonePerms, extraRoles, channels]): Guild => ({
        id: guildId,
        ownerId: 'owner',
        roles: [
          { id: guildId, permissions: everyonePerms, position: 0, managed: false },
          ...extraRoles,
        ],
        members: [],
        channels,
      }),
    );
  });

/**
 * From a live Guild, draw a random SUBSET of roles and channels to manage,
 * plus random desired permissions/overwrites for each (with disjoint allow/deny).
 * Returns a ParsedDesired (domain-ready, not raw JSON).
 */
const arbDesiredSubset = (live: Guild): fc.Arbitrary<ParsedDesired> => {
  const nonEveryoneRoles = live.roles.filter((r) => r.id !== live.id);
  const nonThreadChannels = live.channels.filter((c) => c.type !== 'thread');

  const arbRoleSubset: fc.Arbitrary<DesiredRole[]> = fc
    .subarray(nonEveryoneRoles)
    .chain((selectedRoles) =>
      fc
        .tuple(
          ...selectedRoles.map((r) =>
            arbPerms.map((p): DesiredRole => ({ id: r.id, permissions: p })),
          ),
        )
        .map((roles) => roles),
    );

  const arbChannelSubset: fc.Arbitrary<DesiredChannel[]> = fc
    .subarray(nonThreadChannels)
    .chain((selectedChannels) =>
      fc
        .tuple(
          ...selectedChannels.map((ch) => {
            // For each selected channel, pick a subset of its existing overwrite targets
            // to manage, plus any new desired bits (disjoint allow/deny).
            const existingTargets = ch.overwrites.map((ow) => ({ id: ow.id, type: ow.type }));
            return fc.subarray(existingTargets).chain((selectedOws) =>
              fc
                .tuple(
                  ...selectedOws.map(({ id, type }) =>
                    arbDisjointOverwriteBits.map(
                      ({ allow, deny }): DesiredOverwrite => ({
                        id,
                        type,
                        allow,
                        deny,
                      }),
                    ),
                  ),
                )
                .map(
                  (overwrites): DesiredChannel => ({
                    id: ch.id,
                    overwrites: overwrites,
                  }),
                ),
            );
          }),
        )
        .map((channels) => channels),
    );

  return fc.tuple(arbRoleSubset, arbChannelSubset).map(
    ([roles, channels]): ParsedDesired => ({
      guildId: live.id,
      roles,
      channels,
      members: [],
    }),
  );
};

// ---------------------------------------------------------------------------
// Property
// ---------------------------------------------------------------------------

/**
 * Generate a live guild AND a desired subset of it together. (A single arbitrary —
 * the desired state depends on the live ids, so they must be drawn in one `chain`,
 * not via a nested `fc.property` whose inner assertions never run.)
 */
const arbLiveAndDesired: fc.Arbitrary<{ live: Guild; desired: ParsedDesired }> = arbLiveGuild.chain(
  (live) => arbDesiredSubset(live).map((desired) => ({ live, desired })),
);

describe('round-trip property: applyDiff(live, computeDiff(live, desired)) matches desired', () => {
  it('for every desired-listed role, the applied guild has the exact desired permissions', () => {
    fc.assert(
      fc.property(arbLiveAndDesired, ({ live, desired }) => {
        const applied = applyDiff(live, computeDiff(live, desired));
        for (const dr of desired.roles) {
          const appliedRole = applied.roles.find((r) => r.id === dr.id);
          expect(appliedRole).toBeDefined();
          expect(appliedRole!.permissions).toBe(dr.permissions);
        }
      }),
      { numRuns: 500 },
    );
  });

  it('for every desired-listed channel overwrite, the applied guild has the exact desired allow/deny', () => {
    fc.assert(
      fc.property(arbLiveAndDesired, ({ live, desired }) => {
        const applied = applyDiff(live, computeDiff(live, desired));
        for (const dc of desired.channels) {
          const appliedChannel = applied.channels.find((c) => c.id === dc.id);
          expect(appliedChannel).toBeDefined();
          for (const dOw of dc.overwrites) {
            const appliedOw = appliedChannel!.overwrites.find(
              (ow) => ow.id === dOw.id && ow.type === dOw.type,
            );
            expect(appliedOw).toBeDefined();
            expect(appliedOw!.allow).toBe(dOw.allow);
            expect(appliedOw!.deny).toBe(dOw.deny);
          }
        }
      }),
      { numRuns: 500 },
    );
  });

  it('roles NOT listed in desired are unchanged after applyDiff', () => {
    fc.assert(
      fc.property(arbLiveAndDesired, ({ live, desired }) => {
        const desiredRoleIds = new Set(desired.roles.map((r) => r.id));
        const applied = applyDiff(live, computeDiff(live, desired));
        for (const liveRole of live.roles) {
          if (desiredRoleIds.has(liveRole.id)) continue;
          const appliedRole = applied.roles.find((r) => r.id === liveRole.id);
          expect(appliedRole).toBeDefined();
          expect(appliedRole!.permissions).toBe(liveRole.permissions);
        }
      }),
      { numRuns: 500 },
    );
  });

  it('channel overwrites NOT listed in desired are unchanged after applyDiff', () => {
    fc.assert(
      fc.property(arbLiveAndDesired, ({ live, desired }) => {
        const desiredChannelMap = new Map(desired.channels.map((c) => [c.id, c]));
        const applied = applyDiff(live, computeDiff(live, desired));
        for (const liveChannel of live.channels) {
          const desiredChannel = desiredChannelMap.get(liveChannel.id);
          const desiredOwKeys = new Set(
            (desiredChannel?.overwrites ?? []).map((ow) => `${ow.id}:${ow.type}`),
          );
          const appliedChannel = applied.channels.find((c) => c.id === liveChannel.id);
          expect(appliedChannel).toBeDefined();
          for (const liveOw of liveChannel.overwrites) {
            const key = `${liveOw.id}:${liveOw.type}`;
            if (desiredOwKeys.has(key)) continue;
            const appliedOw = appliedChannel!.overwrites.find(
              (ow) => ow.id === liveOw.id && ow.type === liveOw.type,
            );
            expect(appliedOw).toBeDefined();
            expect(appliedOw!.allow).toBe(liveOw.allow);
            expect(appliedOw!.deny).toBe(liveOw.deny);
          }
        }
      }),
      { numRuns: 500 },
    );
  });
});
