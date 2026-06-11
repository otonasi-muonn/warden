import { Client, Events, GatewayIntentBits, PermissionFlagsBits } from 'discord.js';

/**
 * One-off OBSERVATION (warden 接地): does `role.setPermissions(bits)` write the ABSOLUTE
 * value (replace), or merge/OR into the existing perms? apply-source passes the full desired
 * bitfield, so it relies on REPLACE semantics. BOUNDED: creates a throwaway role, flips its
 * perms, reads back, then DELETES the role — touches no existing role/member/channel.
 *
 *   npx tsx scripts/observe-role-setperms.ts
 */

async function main(): Promise<number> {
  process.loadEnvFile();
  const token = process.env['DISCORD_TOKEN'];
  const guildId = process.env['GUILD_ID'];
  if (token === undefined || token === '' || guildId === undefined || guildId === '') {
    console.error('DISCORD_TOKEN / GUILD_ID missing in .env');
    return 1;
  }

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  await client.login(token);
  await new Promise<void>((resolve) => {
    client.once(Events.ClientReady, () => {
      resolve();
    });
  });

  const guild = await client.guilds.fetch(guildId);
  let roleId: string | undefined;
  try {
    // Create with AddReactions ONLY.
    const role = await guild.roles.create({
      name: 'warden-smoke-setperms',
      permissions: [PermissionFlagsBits.AddReactions],
    });
    roleId = role.id;
    console.log(`temp role created: ${role.id}`);
    console.log(
      `initial: AddReactions=${String(role.permissions.has(PermissionFlagsBits.AddReactions))} ViewChannel=${String(role.permissions.has(PermissionFlagsBits.ViewChannel))}`,
    );

    // Absolutely set to ViewChannel ONLY. If REPLACE: AddReactions should be GONE.
    await role.setPermissions([PermissionFlagsBits.ViewChannel]);
    const fresh = await guild.roles.fetch(role.id, { force: true });
    const hasView = fresh?.permissions.has(PermissionFlagsBits.ViewChannel) ?? false;
    const hasAdd = fresh?.permissions.has(PermissionFlagsBits.AddReactions) ?? false;
    console.log(
      `after setPermissions([ViewChannel]): ViewChannel=${String(hasView)} AddReactions=${String(hasAdd)}`,
    );

    console.log(
      hasView && !hasAdd
        ? 'VERDICT: setPermissions = REPLACE（絶対値・AddReactions が消えた）→ apply-source の前提どおり。接地 OK。'
        : 'VERDICT: setPermissions が REPLACE でない（AddReactions が残存 or ViewChannel 未反映）→ apply-source 要修正。',
    );
    return 0;
  } finally {
    if (roleId !== undefined) {
      await guild.roles.delete(roleId, 'warden smoke cleanup').catch((e: unknown) => {
        console.error(`cleanup failed (delete temp role ${roleId} manually):`, e);
      });
      console.log(`temp role deleted: ${roleId}`);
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
