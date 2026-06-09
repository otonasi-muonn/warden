import { ApplicationCommandPermissionType as PT } from 'discord-api-types/v10';
import type { Client } from 'discord.js';
import { describe, expect, it } from 'vitest';
import {
  mapCommand,
  mapCommandPermission,
  mapCommandPermissionType,
  type DjsApplicationCommand,
  type DjsCommandPermission,
} from '../../src/fetch/command-map.js';
import {
  commandsSnapshotToDomain,
  type CommandsSnapshot,
} from '../../src/fetch/command-snapshot.js';
import { fetchGuildCommands } from '../../src/fetch/command-source.js';

/**
 * Command fetch layer: pure mappers are contract-tested exhaustively (the translation
 * layer is where AI silently errs); orchestration is tested with a STUB client (client
 * injected) and validated live by Gate 3 smoke.
 */

describe('mapCommandPermissionType — exhaustive over the overwrite-type enum', () => {
  it.each<[PT, 'role' | 'user' | 'channel']>([
    [PT.Role, 'role'],
    [PT.User, 'user'],
    [PT.Channel, 'channel'],
  ])('%s', (type, expected) => {
    expect(mapCommandPermissionType(type)).toBe(expected);
  });

  it('throws on an unsupported type', () => {
    expect(() => mapCommandPermissionType(99 as PT)).toThrow(/unsupported command permission type/);
  });
});

describe('mapCommand — default_member_permissions → string | null', () => {
  it('null stays null (everyone)', () => {
    expect(mapCommand({ id: 'c', name: 'n', defaultMemberPermissions: null })).toEqual({
      id: 'c',
      name: 'n',
      defaultMemberPermissions: null,
    });
  });
  it('a 0n bitfield serialises to "0" (admins only)', () => {
    expect(
      mapCommand({ id: 'c', name: 'n', defaultMemberPermissions: { bitfield: 0n } })
        .defaultMemberPermissions,
    ).toBe('0');
  });
  it('a non-zero bitfield serialises to its decimal string', () => {
    expect(
      mapCommand({ id: 'c', name: 'n', defaultMemberPermissions: { bitfield: 8n } })
        .defaultMemberPermissions,
    ).toBe('8');
  });
});

describe('mapCommandPermission', () => {
  it('maps id / type / permission(allow)', () => {
    expect(mapCommandPermission({ id: 'r', type: PT.Role, permission: false })).toEqual({
      id: 'r',
      type: 'role',
      allow: false,
    });
  });
});

describe('commandsSnapshotToDomain', () => {
  it('parses dmp strings to bigint|null and builds the per-command overwrite map', () => {
    const snapshot: CommandsSnapshot = {
      applicationId: 'app',
      commands: [
        { id: 'c1', name: 'a', defaultMemberPermissions: null },
        { id: 'c2', name: 'b', defaultMemberPermissions: '0' },
        { id: 'c3', name: 'c', defaultMemberPermissions: '8' },
      ],
      permissions: [{ commandId: 'c1', overwrites: [{ id: 'r', type: 'role', allow: true }] }],
      fetchedAt: '2026-06-05T00:00:00.000Z',
    };
    const domain = commandsSnapshotToDomain(snapshot);
    expect(domain.applicationId).toBe('app');
    expect(domain.commands[0]?.defaultMemberPermissions).toBeNull();
    expect(domain.commands[1]?.defaultMemberPermissions).toBe(0n);
    expect(domain.commands[2]?.defaultMemberPermissions).toBe(8n);
    expect(domain.permissions.get('c1')).toEqual([{ id: 'r', type: 'role', allow: true }]);
  });
});

interface StubOpts {
  readonly commands?: [string, DjsApplicationCommand][];
  readonly perms?: [string, DjsCommandPermission[]][];
  readonly permsReject?: Error;
  readonly noApp?: boolean;
}

const makeClient = (opts: StubOpts): Client => {
  const application = opts.noApp
    ? null
    : {
        id: 'app',
        commands: {
          fetch: () => Promise.resolve(new Map(opts.commands ?? [])),
          permissions: {
            fetch: () =>
              opts.permsReject !== undefined
                ? Promise.reject(opts.permsReject)
                : Promise.resolve(new Map(opts.perms ?? [])),
          },
        },
      };
  return { application } as unknown as Client;
};

describe('fetchGuildCommands (stub client)', () => {
  it('maps commands + permissions from the live shapes', async () => {
    const client = makeClient({
      commands: [['c1', { id: 'c1', name: 'cmd1', defaultMemberPermissions: { bitfield: 0n } }]],
      perms: [
        [
          'c1',
          [
            { id: 'r', type: PT.Role, permission: true },
            { id: 'u', type: PT.User, permission: false },
          ],
        ],
      ],
    });
    const snap = await fetchGuildCommands(client, 'g');
    expect(snap.applicationId).toBe('app');
    expect(snap.commands).toEqual([{ id: 'c1', name: 'cmd1', defaultMemberPermissions: '0' }]);
    expect(snap.permissions).toEqual([
      {
        commandId: 'c1',
        overwrites: [
          { id: 'r', type: 'role', allow: true },
          { id: 'u', type: 'user', allow: false },
        ],
      },
    ]);
  });

  it('throws if the client application is not ready', async () => {
    await expect(fetchGuildCommands(makeClient({ noApp: true }), 'g')).rejects.toThrow(/not ready/);
  });

  it('treats "no permissions configured" (code 10066) as empty, not an error', async () => {
    const err = Object.assign(new Error('Unknown application command permissions'), {
      code: 10066,
    });
    const client = makeClient({
      commands: [['c1', { id: 'c1', name: 'n', defaultMemberPermissions: null }]],
      permsReject: err,
    });
    expect((await fetchGuildCommands(client, 'g')).permissions).toEqual([]);
  });

  it('treats a 404 as empty too', async () => {
    const client = makeClient({
      permsReject: Object.assign(new Error('Not Found'), { status: 404 }),
    });
    expect((await fetchGuildCommands(client, 'g')).permissions).toEqual([]);
  });

  it('rethrows unexpected permission-fetch errors', async () => {
    const client = makeClient({ permsReject: Object.assign(new Error('boom'), { code: 50001 }) });
    await expect(fetchGuildCommands(client, 'g')).rejects.toThrow(/boom/);
  });
});
