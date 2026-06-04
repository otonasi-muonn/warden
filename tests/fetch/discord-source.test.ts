import { ChannelType as DT, OverwriteType } from 'discord-api-types/v10';
import type { Client } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { fetchGuildSnapshot } from '../../src/fetch/discord-source.js';

/**
 * Orchestration logic tested with a STUB client (client is injected). This pins
 * the merge of `channels.fetch()` (non-thread) with `fetchActiveThreads()` — the
 * review's #1 catch: `channels.fetch()` excludes threads, so without the merge
 * threads vanish. Stub shape is validated live by Gate C smoke.
 */
const bf = (bitfield: bigint): { bitfield: bigint } => ({ bitfield });

type Entry = readonly [string, unknown];

const role = (id: string, position: number): Entry => [id, { id, permissions: bf(0n), position }];
const overwrite = (id: string, type: OverwriteType): Entry => [
  id,
  { id, type, allow: bf(0n), deny: bf(0n) },
];
const channel = (id: string, type: DT, parentId: string | null, ows: Entry[] = []): Entry => [
  id,
  { id, type, parentId, permissionOverwrites: { cache: new Map(ows) } },
];
const thread = (id: string, parentId: string | null): Entry => [
  id,
  { id, type: DT.PublicThread, parentId },
];
const member = (id: string, roleIds: string[], ts: number | null): Entry => [
  id,
  {
    id,
    roles: { cache: new Map(roleIds.map((r) => [r, {}])) },
    communicationDisabledUntilTimestamp: ts,
  },
];

const makeClient = (opts: {
  channels?: Entry[];
  threads?: Entry[];
  members?: Entry[];
  rejectEnumeration?: boolean;
}): Client => {
  const memberMap = new Map(opts.members ?? []);
  const enumerate = (): Promise<unknown> =>
    opts.rejectEnumeration
      ? Promise.reject(new Error('Used disallowed intents'))
      : Promise.resolve(memberMap);
  const guild = {
    id: 'g',
    ownerId: 'owner',
    roles: { cache: new Map([role('g', 0), role('r1', 1)]) },
    channels: {
      fetch: () => Promise.resolve(new Map(opts.channels ?? [])),
      fetchActiveThreads: () => Promise.resolve({ threads: new Map(opts.threads ?? []) }),
    },
    members: {
      fetch: (id?: string) => (id === undefined ? enumerate() : Promise.resolve(memberMap.get(id))),
    },
  };
  return { guilds: { fetch: () => Promise.resolve(guild) } } as unknown as Client;
};

describe('fetchGuildSnapshot', () => {
  it('merges active threads with channels and excludes categories', async () => {
    const client = makeClient({
      channels: [
        channel('c1', DT.GuildText, 'cat', [overwrite('g', OverwriteType.Role)]),
        channel('cat', DT.GuildCategory, null),
      ],
      threads: [thread('t1', 'c1')],
      members: [member('u1', ['g', 'r1'], null)],
    });

    const snap = await fetchGuildSnapshot(client, 'g');

    // Category excluded; the thread (from fetchActiveThreads) IS present.
    expect(snap.channels.map((c) => c.id).sort()).toEqual(['c1', 't1']);
    expect(snap.channels.find((c) => c.id === 't1')?.parentId).toBe('c1');
    expect(snap.roles.map((r) => r.id)).toEqual(['g', 'r1']);
    expect(snap.members).toEqual([{ userId: 'u1', roleIds: ['r1'] }]);
  });

  it('throws (fail-safe) when full member enumeration returns 0', async () => {
    const client = makeClient({ members: [] });
    await expect(fetchGuildSnapshot(client, 'g')).rejects.toThrow(/refusing to emit an incomplete/);
  });

  it('throws a clear "enable GUILD_MEMBERS" error when enumeration rejects', async () => {
    const client = makeClient({ rejectEnumeration: true });
    await expect(fetchGuildSnapshot(client, 'g')).rejects.toThrow(/GUILD_MEMBERS intent/);
  });

  it('fetches only the requested members (no enumeration) when memberIds is given', async () => {
    const client = makeClient({ members: [member('u1', ['g'], null)] });
    const snap = await fetchGuildSnapshot(client, 'g', { memberIds: ['u1'] });
    expect(snap.members).toEqual([{ userId: 'u1', roleIds: [] }]);
  });
});
