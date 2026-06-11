import type { PermissionSet } from './permissions.js';

/** A Discord snowflake id, kept as a string (ids exceed 2^53). */
export type Snowflake = string;

/** A guild role. `position` is unused by §5.2 but required by §5.4/§5.5 (kept now to avoid migration). */
export interface Role {
  readonly id: Snowflake;
  readonly permissions: PermissionSet;
  readonly position: number;
  /**
   * True for Discord-managed roles: integration/bot-owned roles and the premium-subscriber
   * (booster) role. These CANNOT be manually assigned or removed via the API. Read ONLY by the
   * operation layer's feasibility guard (M5/ADR-005) — the engine/analysis never read it
   * (it is irrelevant to permission CALCULATION, only to whether a role ASSIGNMENT is possible).
   */
  readonly managed: boolean;
  /** Display name (e.g. "Moderator"). DISPLAY-ONLY — the engine never reads it; absent ⇒ UI falls back to id. */
  readonly name?: string;
}

/** Whether a channel overwrite targets a role or a specific member. */
export type OverwriteType = 'role' | 'member';

/** A per-channel permission overwrite (Discord overwrite object). */
export interface ChannelOverwrite {
  /** Role id or member (user) id, depending on {@link type}. */
  readonly id: Snowflake;
  readonly type: OverwriteType;
  readonly allow: PermissionSet;
  readonly deny: PermissionSet;
}

/**
 * Channel kinds that change which permissions are meaningful. Threads carry no
 * overwrites of their own — they inherit the parent's (see `EP-THREAD-INHERIT`).
 */
export type ChannelType = 'text' | 'voice' | 'stage' | 'forum' | 'thread';

export interface Channel {
  readonly id: Snowflake;
  readonly type: ChannelType;
  readonly overwrites: readonly ChannelOverwrite[];
  /** Parent channel id. Present (and required) for threads. */
  readonly parentId?: Snowflake;
  /** Display name (e.g. "general"). DISPLAY-ONLY — the engine never reads it; absent ⇒ UI falls back to id. */
  readonly name?: string;
}

export interface Member {
  readonly userId: Snowflake;
  /** Roles held, excluding the implicit `@everyone` role (matches Discord's member object). */
  readonly roleIds: readonly Snowflake[];
  /** ISO-8601 timestamp; the member is timed out while this is in the future. */
  readonly communicationDisabledUntil?: string;
  /** Display name (nickname ?? global ?? username). DISPLAY-ONLY — engine ignores it; absent ⇒ UI falls back to id. */
  readonly displayName?: string;
}

/**
 * A live, in-memory snapshot of a guild. Not persisted (design principle §3.2);
 * built fresh from the state-fetch layer. The `@everyone` role has `id === guild.id`.
 */
export interface Guild {
  readonly id: Snowflake;
  readonly ownerId: Snowflake;
  readonly roles: readonly Role[];
  readonly members: readonly Member[];
  readonly channels: readonly Channel[];
}
