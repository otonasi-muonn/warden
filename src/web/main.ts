import type { Client } from 'discord.js';
import type { GuildDataSource } from './data-source.js';
import { startDashboard } from './server.js';

/**
 * `npm run web` entry point. Chooses the data source from the environment and starts
 * the loopback-only dashboard:
 *   - `WEB_FIXTURE=<dir>`  → deterministic fixture source (no token/network; used by E2E).
 *   - otherwise            → live discord.js source (needs `DISCORD_TOKEN` in `.env`).
 * discord.js is imported dynamically so fixture/E2E runs never load the runtime.
 * Entry point (IO) — coverage-excluded, verified by Gate B smoke + Gate C E2E.
 */

const DEFAULT_PORT = 8787;

function resolvePort(): number {
  const raw = process.env['WEB_PORT'];
  if (raw === undefined) return DEFAULT_PORT;
  const n = Number.parseInt(raw, 10);
  return Number.isNaN(n) ? DEFAULT_PORT : n;
}

/**
 * Log in, declaring the GUILD_MEMBERS privileged intent. If that intent is not
 * enabled in the developer portal the gateway REJECTS the connection outright — so on
 * failure we retry WITHOUT it and run in degrade mode (the dashboard then shows the
 * "members unavailable" banner instead of failing to start).
 */
async function loginClient(token: string): Promise<Client> {
  const { Client, Events, GatewayIntentBits } = await import('discord.js');
  const tryLogin = async (intents: number[]): Promise<Client> => {
    const client = new Client({ intents });
    try {
      await client.login(token);
      await new Promise<void>((resolve) => {
        client.once(Events.ClientReady, () => {
          resolve();
        });
      });
      return client;
    } catch (e) {
      await client.destroy();
      throw e;
    }
  };
  try {
    return await tryLogin([GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers]);
  } catch {
    process.stderr.write('warden: GUILD_MEMBERS が無効のため degrade モードで起動します。\n');
    return tryLogin([GatewayIntentBits.Guilds]);
  }
}

async function buildSource(): Promise<GuildDataSource> {
  const fixtureDir = process.env['WEB_FIXTURE'];
  if (fixtureDir !== undefined && fixtureDir !== '') {
    const { fixtureDataSource } = await import('./fixture-source.js');
    process.stderr.write(`warden web: fixture モード (${fixtureDir})\n`);
    return fixtureDataSource(fixtureDir);
  }
  const token = process.env['DISCORD_TOKEN'];
  if (token === undefined || token === '') {
    process.stderr.write('DISCORD_TOKEN missing in .env\n');
    process.exit(1);
  }
  const client = await loginClient(token);
  const { discordDataSource } = await import('./discord-source.js');
  return discordDataSource(client);
}

async function main(): Promise<void> {
  try {
    process.loadEnvFile();
  } catch {
    // No .env (e.g. CI fixture/E2E run) — fine; fixture mode needs no secrets.
  }
  const port = resolvePort();
  const source = await buildSource();
  await startDashboard(source, { port });
  process.stdout.write(`warden dashboard: http://127.0.0.1:${String(port)}/\n`);
}

main().catch((e: unknown) => {
  process.stderr.write(`${String(e)}\n`);
  process.exit(1);
});
