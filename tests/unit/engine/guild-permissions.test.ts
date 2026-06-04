import { describe, expect, it } from 'vitest';
import { ALL } from '../../../src/domain/permissions.js';
import { computeGuildPermissions } from '../../../src/engine/effective-permissions.js';
import { guild, member, perms, role } from '../../support/builders.js';

describe('computeGuildPermissions — guild-level, no channel overwrites', () => {
  it('owner short-circuits to ALL', () => {
    const g = guild({
      ownerId: 'u1',
      everyone: perms('ViewChannel'),
      members: [member('u1', [])],
      channels: [],
    });
    expect(computeGuildPermissions(g, 'u1')).toBe(ALL);
  });

  it('an Administrator role short-circuits to ALL', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      roles: [role('admin', perms('Administrator'))],
      members: [member('u1', ['admin'])],
      channels: [],
    });
    expect(computeGuildPermissions(g, 'u1')).toBe(ALL);
  });

  it('a plain member gets @everyone OR held roles (overwrites irrelevant)', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      roles: [role('mod', perms('ManageRoles'))],
      members: [member('u1', ['mod'])],
      channels: [],
    });
    expect(computeGuildPermissions(g, 'u1')).toBe(perms('ViewChannel', 'ManageRoles'));
  });

  it('throws on an unknown member', () => {
    const g = guild({
      ownerId: 'nobody',
      everyone: perms('ViewChannel'),
      members: [member('u1', [])],
      channels: [],
    });
    expect(() => computeGuildPermissions(g, 'ghost')).toThrow(/member not found/);
  });
});
