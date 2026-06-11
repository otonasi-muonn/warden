import * as fc from 'fast-check';
import { PermissionFlagsBits, type PermissionSet } from '../../src/domain/permissions.js';
import type {
  Channel,
  ChannelOverwrite,
  ChannelType,
  Guild,
  Member,
  Role,
  Snowflake,
} from '../../src/domain/types.js';

const FLAG_VALUES: PermissionSet[] = Object.values(PermissionFlagsBits);

/** A random permission set: OR of a random subset of all known flags. */
export const arbPerms: fc.Arbitrary<PermissionSet> = fc
  .subarray(FLAG_VALUES)
  .map((bits) => bits.reduce<PermissionSet>((acc, bit) => acc | bit, 0n));

const NON_THREAD_TYPES: ChannelType[] = ['text', 'voice', 'stage', 'forum'];

export interface Scenario {
  readonly guild: Guild;
  readonly memberId: Snowflake;
  readonly channelId: Snowflake;
}

/**
 * Generates a complete, internally-consistent guild plus a (memberId, channelId)
 * to evaluate. Id spaces are disjoint (`g`/`r*`/`u*`/`c*`/`t*`) so overwrite
 * lookups by id never collide. Threads always point at a real non-thread parent.
 */
export const arbScenario: fc.Arbitrary<Scenario> = fc
  .record({
    everyonePerms: arbPerms,
    rolePerms: fc.array(arbPerms, { maxLength: 4 }),
    memberCount: fc.integer({ min: 1, max: 3 }),
    baseChannelCount: fc.integer({ min: 1, max: 3 }),
    threadCount: fc.integer({ min: 0, max: 2 }),
  })
  .chain((spec) => {
    const guildId: Snowflake = 'g';
    const roleIds = spec.rolePerms.map((_, i) => `r${String(i + 1)}`);
    const memberIds = Array.from({ length: spec.memberCount }, (_, i) => `u${String(i + 1)}`);
    const baseChannelIds = Array.from(
      { length: spec.baseChannelCount },
      (_, i) => `c${String(i + 1)}`,
    );

    const roles: Role[] = [
      { id: guildId, permissions: spec.everyonePerms, position: 0, managed: false },
      ...spec.rolePerms.map((p, i) => ({
        id: roleIds[i]!,
        permissions: p,
        position: i + 1,
        managed: false,
      })),
    ];

    const overwriteTargets: { id: Snowflake; type: 'role' | 'member' }[] = [
      { id: guildId, type: 'role' },
      ...roleIds.map((id) => ({ id, type: 'role' as const })),
      ...memberIds.map((id) => ({ id, type: 'member' as const })),
    ];

    const arbOverwrites: fc.Arbitrary<ChannelOverwrite[]> = fc
      .subarray(overwriteTargets)
      .chain((targets) =>
        fc.tuple(
          ...targets.map((t) =>
            fc
              .record({ allow: arbPerms, deny: arbPerms })
              .map(
                ({ allow, deny }): ChannelOverwrite => ({ id: t.id, type: t.type, allow, deny }),
              ),
          ),
        ),
      );

    const arbMembers = fc.tuple(
      ...memberIds.map((uid) =>
        fc.record({ roleSubset: fc.subarray(roleIds), timedOut: fc.boolean() }).map(
          ({ roleSubset, timedOut }): Member =>
            timedOut
              ? {
                  userId: uid,
                  roleIds: roleSubset,
                  communicationDisabledUntil: '2999-01-01T00:00:00.000Z',
                }
              : { userId: uid, roleIds: roleSubset },
        ),
      ),
    );

    const arbBaseChannels = fc.tuple(
      ...baseChannelIds.map((cid) =>
        fc
          .record({ type: fc.constantFrom(...NON_THREAD_TYPES), overwrites: arbOverwrites })
          .map(({ type, overwrites }): Channel => ({ id: cid, type, overwrites })),
      ),
    );

    return fc
      .record({
        ownerId: fc.constantFrom<Snowflake>(...memberIds, 'nobody'),
        members: arbMembers,
        baseChannels: arbBaseChannels,
        threadParents: fc.array(fc.constantFrom(...baseChannelIds), {
          maxLength: spec.threadCount,
        }),
        pickMember: fc.integer({ min: 0, max: memberIds.length - 1 }),
        pickChannel: fc.nat(),
      })
      .map(
        ({ ownerId, members, baseChannels, threadParents, pickMember, pickChannel }): Scenario => {
          const threads: Channel[] = threadParents.map((parentId, i) => ({
            id: `t${String(i + 1)}`,
            type: 'thread',
            overwrites: [],
            parentId,
          }));
          const channels: Channel[] = [...baseChannels, ...threads];
          const guild: Guild = { id: guildId, ownerId, roles, members, channels };
          return {
            guild,
            memberId: memberIds[pickMember]!,
            channelId: channels[pickChannel % channels.length]!.id,
          };
        },
      );
  });
