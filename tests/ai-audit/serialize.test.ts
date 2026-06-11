import { describe, expect, it } from 'vitest';
import { analyzeGuild } from '../../src/analysis/analyze.js';
import { serializeAuditPayload } from '../../src/ai-audit/serialize.js';
import type { Guild } from '../../src/domain/types.js';
import { channel, guild, member, overwrite, perms, role } from '../support/builders.js';

const sample: Guild = {
  id: 'g',
  ownerId: 'u1',
  roles: [
    { id: 'g', permissions: perms('ViewChannel'), position: 0, managed: false },
    { id: 'r1', permissions: perms('ManageRoles'), position: 1, name: 'Mods', managed: false },
  ],
  members: [{ userId: 'u1', roleIds: ['r1'], displayName: 'Alice' }],
  channels: [{ id: 'c1', type: 'text', overwrites: [], name: 'general' }],
};

describe('serializeAuditPayload', () => {
  it('emits valid JSON carrying note, guild, and knownFindings', () => {
    const parsed: unknown = JSON.parse(serializeAuditPayload(sample, []));
    expect(parsed).toHaveProperty('guild');
    expect(parsed).toHaveProperty('knownFindings');
    expect((parsed as { note: string }).note).toContain('advice');
  });

  it('includes REAL names (the signal the audit needs) and renders perms as flag names', () => {
    const out = serializeAuditPayload(sample, []);
    expect(out).toContain('Mods'); // role name
    expect(out).toContain('Alice'); // member display name
    expect(out).toContain('general'); // channel name
    expect(out).toContain('ManageRoles'); // permission as flag name, not a bitfield
    expect(out).not.toContain('"permissions": []'); // r1 has perms rendered
  });

  it('marks @everyone via everyoneRoleId (= guild.id) and carries ownerId', () => {
    const parsed = JSON.parse(serializeAuditPayload(sample, [])) as {
      guild: { everyoneRoleId: string; ownerId: string };
    };
    expect(parsed.guild.everyoneRoleId).toBe('g');
    expect(parsed.guild.ownerId).toBe('u1');
  });

  it('omits name when an entity is nameless (no empty "name" field)', () => {
    const nameless = guild({
      ownerId: 'u1',
      everyone: 0n,
      roles: [role('r1', 0n, 1)],
      members: [member('u1', ['r1'])],
      channels: [channel('c1', 'text')],
    });
    const parsed = JSON.parse(serializeAuditPayload(nameless, [])) as {
      guild: { roles: { name?: string }[]; members: { name?: string }[] };
    };
    expect(parsed.guild.roles.every((r) => r.name === undefined)).toBe(true);
    expect(parsed.guild.members.every((m) => m.name === undefined)).toBe(true);
  });

  it('renders channel overwrites (allow/deny) and parentId for threads', () => {
    const g = guild({
      ownerId: 'u1',
      everyone: 0n,
      members: [member('u1')],
      channels: [
        channel('c1', 'text', [
          overwrite('g', 'role', perms('ViewChannel'), perms('SendMessages')),
        ]),
        channel('t1', 'thread', [], 'c1'),
      ],
    });
    const parsed = JSON.parse(serializeAuditPayload(g, [])) as {
      guild: {
        channels: {
          id: string;
          parentId?: string;
          overwrites: { allow: string[]; deny: string[] }[];
        }[];
      };
    };
    const c1 = parsed.guild.channels.find((c) => c.id === 'c1');
    const t1 = parsed.guild.channels.find((c) => c.id === 't1');
    expect(c1?.overwrites[0]?.allow).toContain('ViewChannel');
    expect(c1?.overwrites[0]?.deny).toContain('SendMessages');
    expect(t1?.parentId).toBe('c1');
  });

  it('treats an empty-string name as nameless (no empty "name" field)', () => {
    const g: Guild = {
      id: 'g',
      ownerId: 'u1',
      roles: [{ id: 'g', permissions: 0n, position: 0, name: '', managed: false }],
      members: [{ userId: 'u1', roleIds: [], displayName: '' }],
      channels: [{ id: 'c1', type: 'text', overwrites: [], name: '' }],
    };
    const parsed = JSON.parse(serializeAuditPayload(g, [])) as {
      guild: {
        roles: { name?: string }[];
        members: { name?: string }[];
        channels: { name?: string }[];
      };
    };
    expect(parsed.guild.roles[0]?.name).toBeUndefined();
    expect(parsed.guild.members[0]?.name).toBeUndefined();
    expect(parsed.guild.channels[0]?.name).toBeUndefined();
  });

  it('renders permissions only as known flag-name strings (never a raw bigint)', () => {
    // Successor to the removed privacy property: a correctness contract that the payload never
    // emits a bitfield. JSON.parse would also throw if a bigint reached JSON.stringify.
    const g = guild({
      ownerId: 'u1',
      everyone: perms('Administrator', 'ManageGuild'),
      roles: [role('r1', perms('BanMembers'), 1)],
      members: [member('u1', ['r1'])],
      channels: [channel('c1', 'text', [overwrite('g', 'role', perms('ViewChannel'), 0n)])],
    });
    const out = serializeAuditPayload(g, []);
    const parsed = JSON.parse(out) as {
      guild: {
        roles: { permissions: unknown[] }[];
        channels: { overwrites: { allow: unknown[]; deny: unknown[] }[] }[];
      };
    };
    const everyPerm = [
      ...parsed.guild.roles.flatMap((r) => r.permissions),
      ...parsed.guild.channels.flatMap((c) => c.overwrites.flatMap((o) => [...o.allow, ...o.deny])),
    ];
    expect(everyPerm.length).toBeGreaterThan(0);
    expect(everyPerm.every((p) => typeof p === 'string')).toBe(true);
    expect(out).not.toMatch(/\d+n\b/); // no bigint literal slipped through
  });

  it('passes M4 findings through as knownFindings (real ids + message intact)', () => {
    const g = guild({
      ownerId: 'u1',
      everyone: perms('Administrator'),
      members: [member('u1')],
      channels: [],
    });
    const { findings } = analyzeGuild(g, { complete: true });
    expect(findings.length).toBeGreaterThan(0);
    const parsed = JSON.parse(serializeAuditPayload(g, findings)) as { knownFindings: unknown[] };
    expect(parsed.knownFindings).toHaveLength(findings.length);
  });
});
