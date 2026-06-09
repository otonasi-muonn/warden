/**
 * Gate 1 observation responder for M-cmd. warden's product bot is read-only and has NO
 * interaction handler, so an allowed command shows "アプリケーションが応答しませんでした"
 * (the interaction reached the bot, it just didn't reply) — which is itself a PASS signal.
 * This throwaway listener makes the observation crisp: it ACKs every command it receives
 * with "✅ usable", and logs it bot-side. So during observation:
 *
 *   - command appears in picker AND you get "✅ usable: /name"  → PASS (通)
 *   - command does NOT appear / "you don't have permission"     → BLOCKED (弾)
 *
 * Stays connected until Ctrl+C. Does NOT modify the server.
 *
 *   npm run respond-commands
 */
import { Client, Events, GatewayIntentBits } from 'discord.js';

process.loadEnvFile();
const TOKEN = process.env.DISCORD_TOKEN;
if (!TOKEN) {
  console.error('DISCORD_TOKEN missing — copy .env.example to .env and fill it in.');
  process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, (c) => {
  console.log(`responder online as ${c.user.tag}. Invoke commands now; Ctrl+C to stop.`);
});

client.on(Events.InteractionCreate, (interaction) => {
  if (!interaction.isCommand()) return;
  const where = interaction.channel?.isThread?.()
    ? `thread #${interaction.channel.name}`
    : `#${interaction.channel?.name ?? '?'}`;
  const kind = interaction.isChatInputCommand() ? 'slash' : 'context';
  console.log(
    `[RECEIVED ${kind}] /${interaction.commandName} by ${interaction.user.tag} in ${where} → PASS`,
  );
  interaction
    .reply({ content: `✅ usable: /${interaction.commandName}`, ephemeral: true })
    .catch((e) => {
      console.error('  reply failed:', e?.message ?? e);
    });
});

client.login(TOKEN).catch((e) => {
  console.error(e);
  process.exit(1);
});
