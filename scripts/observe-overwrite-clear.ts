import { ChannelType, Client, Events, GatewayIntentBits, PermissionFlagsBits } from 'discord.js';

/**
 * One-off OBSERVATION (warden 接地): does `permissionOverwrites.edit(target, { Perm: null })`
 * actually CLEAR the bit on the live Discord overwrite, or leave it unchanged? This is the
 * HIGH unknown behind M5 Slice B's `apply` (apply-source's absolute-state write relies on
 * `null` = neutral). BOUNDED: creates a throwaway text channel, tests on @everyone, then
 * DELETES the channel — touches no existing role/member/channel.
 *
 *   npx tsx scripts/observe-overwrite-clear.ts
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
  let channelId: string | undefined;
  try {
    const channel = await guild.channels.create({
      name: 'warden-smoke-clear',
      type: ChannelType.GuildText,
    });
    channelId = channel.id;
    console.log(`temp channel created: ${channel.id}`);

    // 1) allow ViewChannel for @everyone
    await channel.permissionOverwrites.edit(guild.id, { ViewChannel: true });
    const afterSet = await guild.channels.fetch(channel.id, { force: true });
    const setOw =
      afterSet?.type === ChannelType.GuildText
        ? afterSet.permissionOverwrites.cache.get(guild.id)
        : undefined;
    const allowedAfterSet = setOw?.allow.has(PermissionFlagsBits.ViewChannel) ?? false;
    console.log(
      `after edit({ViewChannel:true}): allow.has(ViewChannel) = ${String(allowedAfterSet)}`,
    );

    // 2) the question: edit({ViewChannel: null}) — does it CLEAR the allow bit?
    await channel.permissionOverwrites.edit(guild.id, { ViewChannel: null });
    const afterNull = await guild.channels.fetch(channel.id, { force: true });
    const nullOw =
      afterNull?.type === ChannelType.GuildText
        ? afterNull.permissionOverwrites.cache.get(guild.id)
        : undefined;
    const stillAllowed = nullOw?.allow.has(PermissionFlagsBits.ViewChannel) ?? false;
    console.log(`after edit({ViewChannel:null}): allow.has(ViewChannel) = ${String(stillAllowed)}`);

    console.log(
      stillAllowed
        ? 'VERDICT: null = 無変更（ビットが残った）→ apply-source の絶対値クリアは破綻。修正必要。'
        : 'VERDICT: null = 中立化（ビットが消えた）→ apply-source の前提どおり。接地 OK。',
    );
    return 0;
  } finally {
    if (channelId !== undefined) {
      await guild.channels.delete(channelId, 'warden smoke cleanup').catch((e: unknown) => {
        console.error(`cleanup failed (delete temp channel ${channelId} manually):`, e);
      });
      console.log(`temp channel deleted: ${channelId}`);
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
