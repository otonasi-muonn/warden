import type { Client, Guild } from 'discord.js';
import { mapChannel, mapMember, mapRole } from './map.js';
import type { ChannelSnapshot, GuildSnapshot, MemberSnapshot } from './snapshot.js';

/**
 * discord.js → {@link GuildSnapshot} orchestration. The `Client` is injected
 * (type-only import — no discord.js runtime here), so this is unit-testable with a
 * stub client AND validated live by Gate C smoke. The error-prone per-entity
 * mapping lives in (and is contract-tested via) `map.ts`.
 */
export interface FetchOptions {
  /** Fetch only these members via REST (no privileged intent). Omit to enumerate all. */
  readonly memberIds?: readonly string[];
}

/**
 * Thrown when the full member list cannot be enumerated (GUILD_MEMBERS intent off,
 * or an empty result). A distinct class lets callers that CAN degrade — the web
 * dashboard's overview — catch precisely this case without string-matching messages,
 * while the CLI still fails loud. (Subclasses Error → existing `.toThrow(/.../)` holds.)
 */
export class MemberEnumerationError extends Error {
  constructor(message: string, options?: { readonly cause: unknown }) {
    super(message, options);
    this.name = 'MemberEnumerationError';
  }
}

async function fetchMembers(
  guild: Guild,
  everyoneId: string,
  memberIds?: readonly string[],
): Promise<MemberSnapshot[]> {
  if (memberIds) {
    const members: MemberSnapshot[] = [];
    for (const id of memberIds) {
      members.push(mapMember(await guild.members.fetch(id), everyoneId));
    }
    return members;
  }
  // Full enumeration needs the GUILD_MEMBERS intent. Fail loud — never emit an
  // incomplete snapshot that downstream would read as "0 members".
  const all = await guild.members.fetch().catch((cause: unknown) => {
    throw new MemberEnumerationError(
      'warden: member enumeration failed — enable the GUILD_MEMBERS intent',
      { cause },
    );
  });
  if (all.size === 0) {
    throw new MemberEnumerationError(
      'warden: member enumeration returned 0 — refusing to emit an incomplete snapshot',
    );
  }
  return [...all.values()].map((member) => mapMember(member, everyoneId));
}

export async function fetchGuildSnapshot(
  client: Client,
  guildId: string,
  options: FetchOptions = {},
): Promise<GuildSnapshot> {
  const guild = await client.guilds.fetch(guildId);
  const everyoneId = guild.id;

  const roles = [...guild.roles.cache.values()].map(mapRole);

  const channels: ChannelSnapshot[] = [];
  // `channels.fetch()` returns NON-thread channels only...
  for (const channel of (await guild.channels.fetch()).values()) {
    if (channel) {
      const mapped = mapChannel(channel);
      if (mapped) channels.push(mapped);
    }
  }
  // ...threads come from a separate call (active only; archived deferred to M3).
  for (const thread of (await guild.channels.fetchActiveThreads()).threads.values()) {
    const mapped = mapChannel(thread);
    if (mapped) channels.push(mapped);
  }

  return {
    id: guild.id,
    ownerId: guild.ownerId,
    roles,
    members: await fetchMembers(guild, everyoneId, options.memberIds),
    channels,
    fetchedAt: new Date().toISOString(),
  };
}
