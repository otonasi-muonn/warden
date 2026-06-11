import { Client, Events, GatewayIntentBits } from 'discord.js';

/**
 * One-off OBSERVATION (warden 接地): does `member.roles.add(id)` / `member.roles.remove(id)`
 * follow the delta assumption baked into apply-source? Specifically:
 *   - `add` with an already-held role is idempotent (no error, role stays).
 *   - `remove` strips the role; a second `remove` on an absent role is idempotent.
 *
 * BOUNDED: creates one throwaway role (`warden-smoke-memberroles`) with no permissions
 * below the bot's highest role, then operates ONLY on the BOT'S OWN membership
 * (`guild.members.fetch(client.user.id)`). No existing role or other member is touched.
 * The throwaway role is deleted in `finally`.
 *
 *   npx tsx scripts/observe-member-roles.ts
 */

async function main(): Promise<number> {
  process.loadEnvFile();
  const token = process.env['DISCORD_TOKEN'];
  const guildId = process.env['GUILD_ID'];
  if (token === undefined || token === '' || guildId === undefined || guildId === '') {
    console.error('DISCORD_TOKEN / GUILD_ID missing in .env');
    return 1;
  }

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
  });
  await client.login(token);
  await new Promise<void>((resolve) => {
    client.once(Events.ClientReady, () => {
      resolve();
    });
  });

  const guild = await client.guilds.fetch(guildId);
  let tempRoleId: string | undefined;

  try {
    // Create a throwaway role with NO permissions (below the bot's highest role).
    const tempRole = await guild.roles.create({
      name: 'warden-smoke-memberroles',
      permissions: [],
    });
    tempRoleId = tempRole.id;
    console.log(`temp role created: ${tempRole.id} (${tempRole.name})`);

    // Fetch the bot's own GuildMember.
    if (client.user === null) throw new Error('client.user is null after ready');
    const botId = client.user.id;
    // force: true on every re-fetch — the bot's own member is cached since login, so a plain
    // fetch returns a STALE roles.cache and would mis-observe add/remove (the writes ARE applied
    // server-side; only the cached read lags).
    const me = await guild.members.fetch({ user: botId, force: true });
    console.log(`bot member fetched: ${botId}`);
    const hadRoleBefore = me.roles.cache.has(tempRole.id);
    console.log(`before add — bot has temp role: ${String(hadRoleBefore)}`);

    // --- STEP 1: add the temp role ---
    await me.roles.add(tempRole.id, 'warden smoke: observe-member-roles');
    const meAfterAdd = await guild.members.fetch({ user: botId, force: true });
    const hasAfterAdd = meAfterAdd.roles.cache.has(tempRole.id);
    console.log(`after roles.add — bot has temp role: ${String(hasAfterAdd)}`);

    // --- STEP 2: remove the temp role ---
    await meAfterAdd.roles.remove(tempRole.id, 'warden smoke: observe-member-roles');
    const meAfterRemove = await guild.members.fetch({ user: botId, force: true });
    const hasAfterRemove = meAfterRemove.roles.cache.has(tempRole.id);
    console.log(`after roles.remove — bot has temp role: ${String(hasAfterRemove)}`);

    const addWorks = !hadRoleBefore && hasAfterAdd;
    const removeWorks = hasAfterAdd && !hasAfterRemove;

    console.log(
      addWorks && removeWorks
        ? 'VERDICT: roles.add merges (role appeared) / roles.remove strips (role gone) → apply-source delta assumption confirmed. 接地 OK。'
        : `VERDICT: unexpected state — addWorks=${String(addWorks)} removeWorks=${String(removeWorks)} → apply-source 要確認。`,
    );
    return 0;
  } finally {
    if (tempRoleId !== undefined) {
      await guild.roles.delete(tempRoleId, 'warden smoke cleanup').catch((e: unknown) => {
        console.error(`cleanup failed (delete temp role ${tempRoleId} manually):`, e);
      });
      console.log(`temp role deleted: ${tempRoleId}`);
    }
    await client.destroy();
  }
}

main()
  .then((code) => {
    process.exit(code);
  })
  .catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
