import type { GuildCommands } from '../domain/command.js';
import type { Guild, Snowflake } from '../domain/types.js';

/**
 * The dashboard's data-access contract (dependency injection seam). The server
 * depends only on this interface, so it runs identically against the live Discord
 * source (Gate B smoke) and the deterministic fixture source (Gate C Playwright E2E).
 * Implementations are IO and therefore coverage-excluded — validated by smoke/E2E.
 */

export interface GuildRef {
  readonly id: Snowflake;
  /** Human-readable guild name when the source knows it (live source); absent for id-only sources. */
  readonly name?: string;
}

/**
 * A fetched guild plus its completeness, mirroring the fetch/analysis fail-safe into
 * the UI: `complete=false` means member-dependent analysis was skipped, and
 * `membersUnavailable=true` distinguishes "GUILD_MEMBERS intent off" (degraded
 * overview) from a merely partial fetch. `notes` are human-readable degrade reasons.
 */
export interface GuildData {
  readonly guild: Guild;
  readonly complete: boolean;
  readonly membersUnavailable: boolean;
  readonly notes: readonly string[];
  /** Application commands + permissions (M-cmd). Absent when the source can't read them. */
  readonly commands?: GuildCommands;
}

export interface GuildDataSource {
  listGuilds(): Promise<readonly GuildRef[]>;
  /** Full guild (members enumerated) for the overview/role pages. May degrade if intent is off. */
  fetchGuild(guildId: Snowflake): Promise<GuildData>;
  /** Partial guild for one member's drilldown — a single-member REST fetch, no privileged intent. */
  fetchGuildForMember(guildId: Snowflake, memberId: Snowflake): Promise<GuildData>;
}
