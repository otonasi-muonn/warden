import { readFileSync } from 'node:fs';
import { fromFlagNames, type PermissionName } from '../../src/domain/permissions.js';
import type {
  Channel,
  ChannelOverwrite,
  ChannelType,
  Guild,
  Member,
  Role,
} from '../../src/domain/types.js';

/**
 * JSON snapshot shapes. Permissions are stored as arrays of flag NAMES (not
 * decimal numbers) so fixtures are readable and free of numeric transcription
 * errors — the loader converts names to bigint via the official constants.
 */
export interface JsonRole {
  id: string;
  permissions: PermissionName[];
  position: number;
}
export interface JsonOverwrite {
  id: string;
  type: 'role' | 'member';
  allow: PermissionName[];
  deny: PermissionName[];
}
export interface JsonChannel {
  id: string;
  type: ChannelType;
  overwrites: JsonOverwrite[];
  parentId?: string;
}
export interface JsonMember {
  userId: string;
  roleIds: string[];
  communicationDisabledUntil?: string;
}
export interface JsonGuild {
  id: string;
  ownerId: string;
  roles: JsonRole[];
  members: JsonMember[];
  channels: JsonChannel[];
}

/** Expected outputs for an observed-behavior case, as flag-name arrays. */
export interface JsonExpected {
  raw: PermissionName[];
  effective: PermissionName[];
}

export interface ObservedCase {
  id: string;
  ruleIds: string[];
  description: string;
  guild: JsonGuild;
  memberId: string;
  channelId: string;
  /** `null` until the truth value is observed in a real Discord client (then pending). */
  expected: JsonExpected | null;
}

export interface ObservedFile {
  cases: ObservedCase[];
}

const parseOverwrite = (o: JsonOverwrite): ChannelOverwrite => ({
  id: o.id,
  type: o.type,
  allow: fromFlagNames(o.allow),
  deny: fromFlagNames(o.deny),
});

const parseChannel = (c: JsonChannel): Channel =>
  c.parentId === undefined
    ? { id: c.id, type: c.type, overwrites: c.overwrites.map(parseOverwrite) }
    : {
        id: c.id,
        type: c.type,
        overwrites: c.overwrites.map(parseOverwrite),
        parentId: c.parentId,
      };

const parseMember = (m: JsonMember): Member =>
  m.communicationDisabledUntil === undefined
    ? { userId: m.userId, roleIds: m.roleIds }
    : {
        userId: m.userId,
        roleIds: m.roleIds,
        communicationDisabledUntil: m.communicationDisabledUntil,
      };

const parseRole = (r: JsonRole): Role => ({
  id: r.id,
  permissions: fromFlagNames(r.permissions),
  position: r.position,
});

/** Convert a JSON guild snapshot (flag-name permissions) into a domain {@link Guild}. */
export const parseGuild = (j: JsonGuild): Guild => ({
  id: j.id,
  ownerId: j.ownerId,
  roles: j.roles.map(parseRole),
  members: j.members.map(parseMember),
  channels: j.channels.map(parseChannel),
});

/** Load and parse an observed-behavior golden file from disk. */
export const loadObservedFile = (url: URL): ObservedFile =>
  JSON.parse(readFileSync(url, 'utf8')) as ObservedFile;
