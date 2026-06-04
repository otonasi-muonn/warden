import type { PermissionSet } from '../domain/permissions.js';
import type {
  Channel,
  ChannelOverwrite,
  ChannelType,
  Guild,
  Member,
  Role,
  Snowflake,
} from '../domain/types.js';

/**
 * A serializable, Discord-API-shaped snapshot of a guild's permission-relevant
 * state. Permissions are decimal strings (as Discord's REST API returns them and
 * because `bigint` is not JSON-serializable); `snapshotToGuild` parses them to the
 * domain's `bigint` form. The flag-NAME variant for human-authored fixtures lives
 * in `tests/support/load.ts`; this is the machine form produced by the fetch layer.
 */
export interface RoleSnapshot {
  readonly id: Snowflake;
  readonly permissions: string;
  readonly position: number;
}

export interface OverwriteSnapshot {
  readonly id: Snowflake;
  readonly type: 'role' | 'member';
  readonly allow: string;
  readonly deny: string;
}

export interface ChannelSnapshot {
  readonly id: Snowflake;
  readonly type: ChannelType;
  readonly overwrites: readonly OverwriteSnapshot[];
  readonly parentId?: Snowflake;
}

export interface MemberSnapshot {
  readonly userId: Snowflake;
  readonly roleIds: readonly Snowflake[];
  readonly communicationDisabledUntil?: string;
}

export interface GuildSnapshot {
  readonly id: Snowflake;
  readonly ownerId: Snowflake;
  readonly roles: readonly RoleSnapshot[];
  readonly members: readonly MemberSnapshot[];
  readonly channels: readonly ChannelSnapshot[];
  /** When this snapshot was read (ISO-8601). Not persisted — informational only. */
  readonly fetchedAt: string;
}

const toPermissionSet = (decimal: string): PermissionSet => BigInt(decimal);

const parseRole = (r: RoleSnapshot): Role => ({
  id: r.id,
  permissions: toPermissionSet(r.permissions),
  position: r.position,
});

const parseOverwrite = (o: OverwriteSnapshot): ChannelOverwrite => ({
  id: o.id,
  type: o.type,
  allow: toPermissionSet(o.allow),
  deny: toPermissionSet(o.deny),
});

const parseChannel = (c: ChannelSnapshot): Channel =>
  c.parentId === undefined
    ? { id: c.id, type: c.type, overwrites: c.overwrites.map(parseOverwrite) }
    : {
        id: c.id,
        type: c.type,
        overwrites: c.overwrites.map(parseOverwrite),
        parentId: c.parentId,
      };

const parseMember = (m: MemberSnapshot): Member =>
  m.communicationDisabledUntil === undefined
    ? { userId: m.userId, roleIds: m.roleIds }
    : {
        userId: m.userId,
        roleIds: m.roleIds,
        communicationDisabledUntil: m.communicationDisabledUntil,
      };

/** Parse a {@link GuildSnapshot} (decimal-string permissions) into a domain {@link Guild}. */
export const snapshotToGuild = (snapshot: GuildSnapshot): Guild => ({
  id: snapshot.id,
  ownerId: snapshot.ownerId,
  roles: snapshot.roles.map(parseRole),
  members: snapshot.members.map(parseMember),
  channels: snapshot.channels.map(parseChannel),
});
