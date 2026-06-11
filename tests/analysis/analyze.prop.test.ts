import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { analyzeGuild } from '../../src/analysis/analyze.js';
import { DANGEROUS } from '../../src/analysis/findings.js';
import {
  fromFlagNames,
  has,
  intersect,
  PermissionFlagsBits,
  subtract,
  type PermissionName,
} from '../../src/domain/permissions.js';
import { computeGuildPermissions } from '../../src/engine/effective-permissions.js';
import type { Guild, Member, Role } from '../../src/domain/types.js';

const DANGER_NAMES: PermissionName[] = [
  'Administrator',
  'ManageGuild',
  'ManageRoles',
  'BanMembers',
  'KickMembers',
  'ManageChannels',
  'MentionEveryone',
];
const arbPerms = fc.subarray(DANGER_NAMES).map((names) => fromFlagNames(names));

const arbGuild: fc.Arbitrary<Guild> = fc
  .record({
    everyonePerms: arbPerms,
    roles: fc.array(fc.record({ perms: arbPerms, position: fc.integer({ min: 1, max: 20 }) }), {
      maxLength: 4,
    }),
    members: fc.array(fc.record({ roleIdxs: fc.array(fc.nat({ max: 3 }), { maxLength: 4 }) }), {
      minLength: 1,
      maxLength: 3,
    }),
  })
  .map(({ everyonePerms, roles, members }): Guild => {
    const roleIds = roles.map((_, i) => `r${String(i)}`);
    const roleObjs: Role[] = [
      { id: 'g', permissions: everyonePerms, position: 0, managed: false },
      ...roles.map((r, i) => ({
        id: roleIds[i]!,
        permissions: r.perms,
        position: r.position,
        managed: false,
      })),
    ];
    const memberObjs: Member[] = members.map((m, i) => ({
      userId: `u${String(i)}`,
      roleIds: [
        ...new Set(m.roleIdxs.filter((idx) => idx < roleIds.length).map((idx) => roleIds[idx]!)),
      ],
    }));
    return { id: 'g', ownerId: 'nobody', roles: roleObjs, members: memberObjs, channels: [] };
  });

/** Independent reference: declarative ceiling (Math.max of held positions) vs the detector's loop. */
function refEscalations(guild: Guild): Set<string> {
  const out = new Set<string>();
  for (const member of guild.members) {
    const guildPerms = computeGuildPermissions(guild, member.userId);
    if (!has(guildPerms, PermissionFlagsBits.ManageRoles)) continue;
    const held = guild.roles.filter((r) => member.roleIds.includes(r.id)).map((r) => r.position);
    const ceiling = held.length > 0 ? Math.max(...held) : 0;
    for (const role of guild.roles) {
      if (role.position >= ceiling) continue;
      if (member.roleIds.includes(role.id)) continue;
      if (subtract(intersect(role.permissions, DANGEROUS), guildPerms) !== 0n) {
        out.add(`${member.userId}|${role.id}`);
      }
    }
  }
  return out;
}

describe('AN-ESCALATION — property (differential vs independent reference)', () => {
  it('detector escalations exactly match the reference for random guilds (no false negatives)', () => {
    fc.assert(
      fc.property(arbGuild, (g) => {
        const detector = new Set(
          analyzeGuild(g, { complete: true })
            .findings.filter((f) => f.ruleId === 'AN-ESCALATION')
            .map((f) => `${f.targetIds[0] ?? ''}|${f.targetIds[1] ?? ''}`),
        );
        expect(detector).toEqual(refEscalations(g));
      }),
      { numRuns: 2000 },
    );
  });
});
