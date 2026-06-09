/**
 * Gate 1 read-only probe for M-cmd (application command permissions v2).
 *
 * Settles the pivotal feasibility question BEFORE any server changes: can warden's
 * BOT token read application commands and their permission overwrites, or does the
 * v2 permissions endpoint demand an OAuth2 bearer token (401)? discord.js's
 * `permissions.fetch()` takes no token (suggesting bot-token reads work), but the
 * Discord docs are ambiguous — so we confirm live. Does NOT modify the server.
 *
 *   npm run observe-commands -- [guildId]      (defaults to GUILD_ID in .env)
 *
 * Interpreting the permissions fetch:
 *   - returns data / throws 404 (Unknown ... / nothing configured)  → bot token CAN read (favorable)
 *   - throws 401 Unauthorized (OAuth2 scope required)               → bot token CANNOT read (redesign scope)
 */
import { Client, Events, GatewayIntentBits } from 'discord.js';

process.loadEnvFile();
const TOKEN = process.env.DISCORD_TOKEN;
if (!TOKEN) {
  console.error('DISCORD_TOKEN missing — copy .env.example to .env and fill it in.');
  process.exit(1);
}

function describeError(e) {
  // discord.js DiscordAPIError: .status (HTTP), .code (Discord error code), .rawError
  const status = e?.status ?? e?.httpStatus;
  const code = e?.code;
  return { status, code, message: e?.message ?? String(e) };
}

async function main() {
  const guildId = process.argv[2] ?? process.env.GUILD_ID;
  if (!guildId) throw new Error('usage: observe-commands -- <guildId>  (or set GUILD_ID in .env)');

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  await client.login(TOKEN);
  await new Promise((resolve) => {
    client.once(Events.ClientReady, () => {
      resolve(undefined);
    });
  });

  try {
    console.log(`application id: ${client.application.id}`);
    const guild = await client.guilds.fetch(guildId);
    console.log(`guild: ${guild.id} ${guild.name}\n`);

    // 1) Guild-scoped application commands (carry default_member_permissions — bot-readable).
    try {
      const guildCmds = await client.application.commands.fetch({ guildId });
      console.log(`GUILD commands (${guildCmds.size}):`);
      for (const c of guildCmds.values()) {
        const dmp = c.defaultMemberPermissions;
        console.log(
          `  ${c.id}  /${c.name}  type=${c.type}  default_member_permissions=${
            dmp === null
              ? 'null(everyone)'
              : dmp.bitfield === 0n
                ? '"0"(admins only)'
                : dmp.toArray().join('|')
          }`,
        );
      }
    } catch (e) {
      console.error('  GUILD commands fetch FAILED:', describeError(e));
    }

    // 2) Global application commands.
    try {
      const globalCmds = await client.application.commands.fetch();
      console.log(`\nGLOBAL commands (${globalCmds.size}):`);
      for (const c of globalCmds.values()) console.log(`  ${c.id}  /${c.name}  type=${c.type}`);
    } catch (e) {
      console.error('  GLOBAL commands fetch FAILED:', describeError(e));
    }

    // 3) THE LANDMINE: command permission overwrites with the bot token.
    console.log('\n--- permissions.fetch() with BOT token (the feasibility check) ---');
    try {
      const all = await guild.commands.permissions.fetch({});
      console.log(`OK — bot token READ command permissions. entries: ${all.size}`);
      for (const [cmdId, perms] of all) {
        console.log(`  command ${cmdId}:`);
        for (const p of perms)
          console.log(`    {id:${p.id} type:${p.type} permission:${p.permission}}`);
      }
      if (all.size === 0)
        console.log('  (none configured yet — but the READ itself succeeded = bot token works)');
    } catch (e) {
      const info = describeError(e);
      if (info.status === 404 || info.code === 10066) {
        console.log(
          'OK(404) — no permissions configured yet, but the READ is permitted with the bot token.',
        );
        console.log('   →', info);
      } else if (info.status === 401) {
        console.error(
          'BLOCKED(401) — bot token CANNOT read command permissions; OAuth2 bearer required.',
        );
        console.error('   →', info);
      } else {
        console.error('UNEXPECTED error on permissions.fetch():', info);
      }
    }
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
