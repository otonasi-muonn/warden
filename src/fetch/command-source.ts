import type { Client } from 'discord.js';
import { mapCommand, mapCommandPermission, type DjsCommandPermission } from './command-map.js';
import type { CommandPermissionsEntry, CommandsSnapshot } from './command-snapshot.js';

/**
 * discord.js → {@link CommandsSnapshot} orchestration. The `Client` is injected (type-only
 * import — no discord.js runtime here), so this is unit-testable with a stub client AND
 * validated live by Gate 3 smoke. Reads with the BOT token (no OAuth2 — `permissions.fetch`
 * needs no token, confirmed live; OAuth2 is only for writes). The error-prone per-entity
 * mapping lives in (and is contract-tested via) `command-map.ts`.
 */

/** No permissions configured surfaces as an empty collection (observed) or a 404 — both ⇒ empty. */
function isNoPermissionsConfigured(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  if ('code' in e && e.code === 10066) return true; // Unknown application command permissions
  return 'status' in e && e.status === 404;
}

export async function fetchGuildCommands(
  client: Client,
  guildId: string,
): Promise<CommandsSnapshot> {
  const application = client.application;
  if (application === null) {
    throw new Error('warden: client.application is not ready — log in first');
  }

  const guildCommands = await application.commands.fetch({ guildId });
  const commands = [...guildCommands.values()].map(mapCommand);

  const permsCollection: ReadonlyMap<string, readonly DjsCommandPermission[]> =
    await application.commands.permissions.fetch({ guild: guildId }).catch((cause: unknown) => {
      if (isNoPermissionsConfigured(cause))
        return new Map<string, readonly DjsCommandPermission[]>();
      throw cause;
    });
  const permissions: CommandPermissionsEntry[] = [...permsCollection].map(([commandId, ows]) => ({
    commandId,
    overwrites: ows.map(mapCommandPermission),
  }));

  return {
    applicationId: application.id,
    commands,
    permissions,
    fetchedAt: new Date().toISOString(),
  };
}
