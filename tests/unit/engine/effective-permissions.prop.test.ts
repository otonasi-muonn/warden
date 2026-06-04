import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  isSubsetOf,
  PermissionFlagsBits,
  subtract,
  union,
  type PermissionSet,
} from '../../../src/domain/permissions.js';
import { computeChannelPermissions } from '../../../src/engine/effective-permissions.js';
import { computeRawReference } from '../../reference/effective-permissions.reference.js';
import { arbPerms, arbScenario } from '../../support/arbitrary.js';
import { channel, guild, member, role } from '../../support/builders.js';

const ADMINISTRATOR = PermissionFlagsBits.Administrator;
/** Permissions with the Administrator bit masked off (so no ALL short-circuit). */
const arbNonAdminPerms: fc.Arbitrary<PermissionSet> = arbPerms.map((p) =>
  subtract(p, ADMINISTRATOR),
);

describe('differential — engine.raw vs independent reference', () => {
  it('matches the official-pseudocode reference for random guilds', () => {
    fc.assert(
      fc.property(arbScenario, ({ guild: g, memberId, channelId }) => {
        const { raw } = computeChannelPermissions(g, memberId, channelId);
        expect(raw).toBe(computeRawReference(g, memberId, channelId));
      }),
      { numRuns: 2000 },
    );
  });
});

describe('properties — invariants that must always hold', () => {
  it('effective ⊆ raw (implicit denies only remove)', () => {
    fc.assert(
      fc.property(arbScenario, ({ guild: g, memberId, channelId }) => {
        const { raw, effective } = computeChannelPermissions(g, memberId, channelId);
        expect(isSubsetOf(effective, raw)).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });

  it('EP-BASE: with no overwrites, raw == @everyone OR all role permissions', () => {
    fc.assert(
      fc.property(
        arbNonAdminPerms,
        fc.array(arbNonAdminPerms, { maxLength: 4 }),
        (everyone, rolePerms) => {
          const roles = rolePerms.map((p, i) => role(`r${String(i + 1)}`, p));
          const g = guild({
            ownerId: 'nobody',
            everyone,
            roles,
            members: [
              member(
                'u1',
                roles.map((r) => r.id),
              ),
            ],
            channels: [channel('c1', 'text')],
          });
          const expected = rolePerms.reduce<PermissionSet>((acc, p) => union(acc, p), everyone);
          expect(computeChannelPermissions(g, 'u1', 'c1').raw).toBe(expected);
        },
      ),
      { numRuns: 1000 },
    );
  });

  it('monotonic: adding a role never decreases raw on an overwrite-free channel', () => {
    fc.assert(
      fc.property(
        arbNonAdminPerms,
        fc.array(arbNonAdminPerms, { maxLength: 4 }),
        arbNonAdminPerms,
        (everyone, baseRolePerms, extraPerm) => {
          const baseRoles = baseRolePerms.map((p, i) => role(`r${String(i + 1)}`, p));
          const roles = [...baseRoles, role('rx', extraPerm)];
          const baseIds = baseRoles.map((r) => r.id);
          const g = guild({
            ownerId: 'nobody',
            everyone,
            roles,
            members: [member('u1', baseIds), member('u2', [...baseIds, 'rx'])],
            channels: [channel('c1', 'text')],
          });
          const rawBase = computeChannelPermissions(g, 'u1', 'c1').raw;
          const rawExtra = computeChannelPermissions(g, 'u2', 'c1').raw;
          expect(isSubsetOf(rawBase, rawExtra)).toBe(true);
        },
      ),
      { numRuns: 1000 },
    );
  });
});
