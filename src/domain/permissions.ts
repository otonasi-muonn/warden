import { PermissionFlagsBits } from 'discord-api-types/v10';

/**
 * Permission bit constants come from `discord-api-types` (pure constants, no
 * `discord.js` runtime). We never hand-transcribe the 40+ bit values — that
 * class of error is designed out by sourcing them from the official package.
 */
export { PermissionFlagsBits };

/** A canonical permission name, e.g. `'ViewChannel'`. */
export type PermissionName = keyof typeof PermissionFlagsBits;

/** A set of Discord permissions held as a bitfield. */
export type PermissionSet = bigint;

/** The empty permission set. */
export const NONE: PermissionSet = 0n;

/** Every known permission bit OR'd together (the "all permissions" value). */
export const ALL: PermissionSet = Object.values(PermissionFlagsBits).reduce<PermissionSet>(
  (acc, bit) => acc | bit,
  NONE,
);

/** True iff every bit in `flags` is present in `set`. */
export const has = (set: PermissionSet, flags: PermissionSet): boolean => (set & flags) === flags;

/** Union (logical OR) of two sets. */
export const union = (a: PermissionSet, b: PermissionSet): PermissionSet => a | b;

/** Intersection (logical AND) of two sets. */
export const intersect = (a: PermissionSet, b: PermissionSet): PermissionSet => a & b;

/** `a` with every bit in `b` removed (`a AND NOT b`). */
export const subtract = (a: PermissionSet, b: PermissionSet): PermissionSet => a & ~b;

/** True iff every bit in `sub` is also in `sup` (`sub ⊆ sup`). */
export const isSubsetOf = (sub: PermissionSet, sup: PermissionSet): boolean =>
  (sub & ~sup) === NONE;

/** Build a set from permission names (handy for authoring tests/goldens). */
export const fromFlagNames = (names: Iterable<PermissionName>): PermissionSet => {
  let set = NONE;
  for (const name of names) set |= PermissionFlagsBits[name];
  return set;
};

/** List the permission names present in `set` (inverse of {@link fromFlagNames}). */
export const toFlagNames = (set: PermissionSet): PermissionName[] =>
  (Object.keys(PermissionFlagsBits) as PermissionName[]).filter((name) =>
    has(set, PermissionFlagsBits[name]),
  );
