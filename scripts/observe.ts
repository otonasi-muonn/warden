/**
 * Observation helper for grounding the engine against a REAL Discord server.
 *
 * Reads the bot token from `.env` (gitignored) and connects read-only. It does
 * NOT modify the server.
 *
 *   npm run observe -- list
 *       List the guilds the bot is in (id + name).
 *
 *   npm run observe -- snapshot <guildId>
 *       Print the guild as a warden JSON snapshot (roles/channels/overwrites/
 *       members, permissions as flag-name arrays) — paste into a fixture.
 *
 *   npm run observe -- perms <guildId> <memberId> <channelId>
 *       Print Discord's own `raw` permissions (no implicit denies) for a member
 *       in a channel, as a flag-name array — the value for an observed golden's
 *       `raw`. (`effective` still comes from trying the action as a real user.)
 *
 * Needs the "Server Members Intent" enabled in the Developer Portal for member
 * data; without it, list/snapshot still work (members are skipped with a warning).
 */
import { ChannelType, Client, Events, GatewayIntentBits, OverwriteType } from 'discord.js';

// Only the non-privileged Guilds intent. Single-member lookups (`perms`) use REST
// and need no privileged intent; bulk member fetch (`snapshot`) needs the
// "Server Members Intent" and is skipped with a warning when unavailable.

process.loadEnvFile();
const TOKEN = process.env.DISCORD_TOKEN;
if (!TOKEN) {
  console.error('DISCORD_TOKEN missing — copy .env.example to .env and fill it in.');
  process.exit(1);
}

const CHANNEL_KIND = new Map([
  [ChannelType.GuildText, 'text'],
  [ChannelType.GuildAnnouncement, 'text'],
  [ChannelType.GuildVoice, 'voice'],
  [ChannelType.GuildStageVoice, 'stage'],
  [ChannelType.GuildForum, 'forum'],
  [ChannelType.PublicThread, 'thread'],
  [ChannelType.PrivateThread, 'thread'],
  [ChannelType.AnnouncementThread, 'thread'],
]);

function mapChannel(ch) {
  const kind = CHANNEL_KIND.get(ch.type);
  if (!kind) return null;
  const owManager = ch.permissionOverwrites; // undefined on threads (they inherit)
  const overwrites = owManager
    ? [...owManager.cache.values()].map((o) => ({
        id: o.id,
        type: o.type === OverwriteType.Role ? 'role' : 'member',
        allow: o.allow.toArray(),
        deny: o.deny.toArray(),
      }))
    : [];
  const out = { id: ch.id, type: kind, overwrites };
  if (kind === 'thread' && ch.parentId) out.parentId = ch.parentId;
  return out;
}

async function snapshot(client, guildId) {
  if (!guildId) throw new Error('usage: snapshot <guildId>');
  const guild = await client.guilds.fetch(guildId);

  let members = [];
  try {
    let timer;
    const fetched = await Promise.race([
      guild.members.fetch(),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('member fetch timed out (Server Members Intent likely off)'));
        }, 8000);
      }),
    ]).finally(() => {
      clearTimeout(timer);
    });
    members = fetched.map((m) => {
      const roleIds = [...m.roles.cache.keys()].filter((id) => id !== guild.id);
      const ts = m.communicationDisabledUntilTimestamp;
      return ts
        ? { userId: m.id, roleIds, communicationDisabledUntil: new Date(ts).toISOString() }
        : { userId: m.id, roleIds };
    });
  } catch (e) {
    console.error(
      'WARN: could not fetch members (enable "Server Members Intent"):',
      e?.message ?? e,
    );
  }

  const roles = [...guild.roles.cache.values()].map((r) => ({
    id: r.id,
    position: r.position,
    permissions: r.permissions.toArray(),
  }));
  const channels = [...guild.channels.cache.values()].map(mapChannel).filter((c) => c !== null);

  console.log(
    JSON.stringify({ id: guild.id, ownerId: guild.ownerId, roles, members, channels }, null, 2),
  );
}

async function perms(client, guildId, memberId, channelId) {
  if (!guildId || !memberId || !channelId)
    throw new Error('usage: perms <guildId> <memberId> <channelId>');
  const guild = await client.guilds.fetch(guildId);
  const channel = await guild.channels.fetch(channelId);
  const member = await guild.members.fetch(memberId);
  if (!channel) throw new Error(`channel not found: ${channelId}`);
  const raw = channel.permissionsFor(member); // Discord's own raw computation
  console.log(JSON.stringify({ memberId, channelId, raw: raw ? raw.toArray() : null }, null, 2));
}

function list(client) {
  if (client.guilds.cache.size === 0) console.log('(bot is in no guilds)');
  for (const g of client.guilds.cache.values()) console.log(`${g.id}  ${g.name}`);
}

async function main() {
  const [mode, ...rest] = process.argv.slice(2);
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  await client.login(TOKEN);
  await new Promise((resolve) => {
    client.once(Events.ClientReady, () => {
      resolve(undefined);
    });
  });

  try {
    if (mode === 'list') list(client);
    else if (mode === 'snapshot') await snapshot(client, rest[0]);
    else if (mode === 'perms') await perms(client, rest[0], rest[1], rest[2]);
    else
      console.log(
        'usage: npm run observe -- <list | snapshot <guildId> | perms <guildId> <memberId> <channelId>>',
      );
  } finally {
    await client.destroy();
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
