/**
 * Gate 1 setup for M-cmd: register the test commands AND create the entities needed for
 * the O1–O8 conflict-pair observation (docs/spec/command-permissions.md). The bot (admin
 * on the test server) registers commands, creates roles cmd-A/cmd-B, assigns both to the
 * given member M, and ensures a text channel cmd-test + a thread cmd-thread. The bot
 * CANNOT set permission OVERWRITES (OAuth2/UI only) — do that in the Discord UI afterward,
 * then observe with sub-accounts.
 *
 *   npm run setup-commands -- <guildId> <memberId>   register commands + create/assign entities (M = memberId)
 *   npm run setup-commands -- <guildId>               register commands only
 *   npm run setup-commands -- <guildId> clear         remove all guild commands
 *
 * `default_member_permissions`: 0n → "0" (admins only by default); null → everyone (default).
 * Verify with `npm run observe-commands` afterward.
 */
import { ApplicationCommandType, ChannelType, Client, Events, GatewayIntentBits } from 'discord.js';

process.loadEnvFile();
const TOKEN = process.env.DISCORD_TOKEN;
if (!TOKEN) {
  console.error('DISCORD_TOKEN missing — copy .env.example to .env and fill it in.');
  process.exit(1);
}

const slash = (name, description, defaultMemberPermissions = null) => ({
  name,
  description,
  type: ApplicationCommandType.ChatInput,
  defaultMemberPermissions,
});

// One command per independent overwrite configuration (overwrites are per-command).
const COMMANDS = [
  slash('o1a', 'O1a: set USER=allow, ROLE-A=deny'),
  slash('o1b', 'O1b: set USER=deny, ROLE-A=allow'),
  slash('o15', 'O1.5: set ROLE-A=allow, ROLE-B=deny'),
  slash('o2', 'O2: command-specific @everyone=allow (vs app-default @everyone=deny)'),
  slash('o3a', 'O3a: set USER=allow, CHANNEL-C=deny'),
  slash('o3b', 'O3b: set USER=deny, CHANNEL-C=allow'),
  slash('o4', 'O4: set AllChannels(guild_id-1)=deny, CHANNEL-C=allow'),
  slash('o5', 'O5: default=0; set @everyone=allow', 0n), // dmp "0"
  slash('o6', 'O6: set @everyone=deny (admin should bypass)'),
  slash('o7', 'O7: set CHANNEL-C=deny; run inside a thread under C'),
  // O8: context-menu (USER) command, hidden by default (dmp "0") → force-invoke via right-click.
  { name: 'O8 Context Probe', type: ApplicationCommandType.User, defaultMemberPermissions: 0n },
];

async function ensureRole(guild, name) {
  const existing = (await guild.roles.fetch()).find((r) => r.name === name);
  if (existing) return existing;
  return guild.roles.create({ name, reason: 'M-cmd Gate 1 observation' });
}

async function ensureTextChannel(guild, name) {
  const existing = (await guild.channels.fetch()).find(
    (c) => c && c.name === name && c.type === ChannelType.GuildText,
  );
  if (existing) return existing;
  return guild.channels.create({ name, type: ChannelType.GuildText });
}

async function ensureThread(channel, name) {
  const active = await channel.threads.fetchActive();
  const existing = active.threads.find((t) => t.name === name);
  if (existing) return existing;
  return channel.threads.create({ name });
}

async function setupEntities(guild, memberId) {
  const roleA = await ensureRole(guild, 'cmd-A');
  const roleB = await ensureRole(guild, 'cmd-B');
  const member = await guild.members.fetch(memberId);
  await member.roles.add([roleA.id, roleB.id], 'M-cmd Gate 1: assign A+B to M');
  const channelC = await ensureTextChannel(guild, 'cmd-test');
  const threadT = await ensureThread(channelC, 'cmd-thread');
  return { roleA, roleB, member, channelC, threadT };
}

async function main() {
  const guildId = process.argv[2] ?? process.env.GUILD_ID;
  const arg = process.argv[3];
  if (!guildId) throw new Error('usage: setup-commands -- <guildId> [<memberId> | clear]');

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  await client.login(TOKEN);
  await new Promise((resolve) => {
    client.once(Events.ClientReady, () => {
      resolve(undefined);
    });
  });

  try {
    if (arg === 'clear') {
      await client.application.commands.set([], guildId);
      console.log('cleared all guild commands. (roles/channels left intact)');
      return;
    }

    const set = await client.application.commands.set(COMMANDS, guildId);
    console.log(`registered ${set.size} guild commands:`);
    for (const c of set.values()) {
      const dmp = c.defaultMemberPermissions;
      console.log(
        `  /${c.name} (id=${c.id}, type=${c.type}) dmp=${
          dmp === null
            ? 'everyone'
            : dmp.bitfield === 0n
              ? '"0"(admins only)'
              : dmp.toArray().join('|')
        }`,
      );
    }

    const memberId = arg;
    if (memberId) {
      const guild = await client.guilds.fetch(guildId);
      const { roleA, roleB, member, channelC, threadT } = await setupEntities(guild, memberId);
      console.log('\nentities ready (use these names in the Discord UI overwrite editor):');
      console.log(`  @everyone   = ${guild.id}`);
      console.log(`  All Channels= ${BigInt(guild.id) - 1n}`);
      console.log(`  application = ${client.application.id}  (app-default overwrites)`);
      console.log(`  ROLE A      = ${roleA.name} (${roleA.id})`);
      console.log(`  ROLE B      = ${roleB.name} (${roleB.id})`);
      console.log(`  USER M      = ${member.user.tag} (${member.id})  [holds A+B]`);
      console.log(`  CHANNEL C   = #${channelC.name} (${channelC.id})`);
      console.log(`  THREAD T    = ${threadT.name} (${threadT.id}) under #${channelC.name}`);
    }

    console.log('\nNEXT: set per-command overwrites in the Discord UI per the O1–O8 checklist,');
    console.log('then run the commands as M (O6=admin, O8=right-click) and record pass/block.');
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
