import {
  fromFlagNames,
  type PermissionName,
  type PermissionSet,
} from '../../src/domain/permissions.js';
import type {
  Channel,
  ChannelOverwrite,
  ChannelType,
  Guild,
  Member,
  OverwriteType,
  Role,
  Snowflake,
} from '../../src/domain/types.js';

/** A far-future timestamp used to mark a member as currently timed out. */
export const TIMED_OUT_UNTIL = '2999-01-01T00:00:00.000Z';

/** Build a permission set from flag names, e.g. `perms('ViewChannel', 'SendMessages')`. */
export const perms = (...names: PermissionName[]): PermissionSet => fromFlagNames(names);

export const role = (
  id: Snowflake,
  permissions: PermissionSet,
  position = 0,
  managed = false,
): Role => ({
  id,
  permissions,
  position,
  managed,
});

export const overwrite = (
  id: Snowflake,
  type: OverwriteType,
  allow: PermissionSet,
  deny: PermissionSet,
): ChannelOverwrite => ({ id, type, allow, deny });

export const channel = (
  id: Snowflake,
  type: ChannelType,
  overwrites: readonly ChannelOverwrite[] = [],
  parentId?: Snowflake,
): Channel =>
  parentId === undefined ? { id, type, overwrites } : { id, type, overwrites, parentId };

export const member = (
  userId: Snowflake,
  roleIds: readonly Snowflake[] = [],
  communicationDisabledUntil?: string,
): Member =>
  communicationDisabledUntil === undefined
    ? { userId, roleIds }
    : { userId, roleIds, communicationDisabledUntil };

/**
 * Assemble a guild, auto-creating the `@everyone` role (id === guild id) from
 * `everyone` permissions so tests don't have to spell it out each time.
 */
export const guild = (args: {
  readonly id?: Snowflake;
  readonly ownerId: Snowflake;
  readonly everyone: PermissionSet;
  readonly roles?: readonly Role[];
  readonly members: readonly Member[];
  readonly channels: readonly Channel[];
}): Guild => {
  const id = args.id ?? 'g';
  return {
    id,
    ownerId: args.ownerId,
    roles: [role(id, args.everyone, 0), ...(args.roles ?? [])],
    members: args.members,
    channels: args.channels,
  };
};
