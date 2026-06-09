import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { computeCommandUsable } from '../../../src/engine/command-permissions.js';
import type {
  ApplicationCommand,
  CommandPermission,
  CommandPermissionType,
  GuildCommands,
} from '../../../src/domain/command.js';
import type { Guild } from '../../../src/domain/types.js';
import { channel, guild, member, perms, role } from '../../support/builders.js';

/**
 * Engine tests for application command usability. The precedence has NO official
 * pseudocode (no differential oracle) — so these are OBSERVED goldens: each O-row
 * mirrors a real-server observation (docs/spec/command-permissions.md §3, 2026-06-05),
 * cross-checked there against the actual overwrites read back with the bot token.
 */

const NONE = 0n;
const G = '1000'; // numeric guild id so All Channels (= guild_id − 1 = '999') is computable
const EVERYONE = G;
const ALL_CHANNELS = '999';

const baseGuild = (): Guild =>
  guild({
    id: G,
    ownerId: 'owner',
    everyone: perms('ViewChannel'),
    roles: [
      role('roleA', NONE, 1),
      role('roleB', NONE, 2),
      role('adminRole', perms('Administrator'), 3),
    ],
    members: [member('M', ['roleA', 'roleB']), member('ADM', ['adminRole']), member('owner', [])],
    channels: [channel('c1', 'text'), channel('c2', 'text'), channel('t1', 'thread', [], 'c1')],
  });

const cmd = (id: string, dmp: bigint | null = null): ApplicationCommand => ({
  id,
  name: id,
  defaultMemberPermissions: dmp,
});
const ow = (id: string, type: CommandPermissionType, allow: boolean): CommandPermission => ({
  id,
  type,
  allow,
});
const commands = (
  cmds: ApplicationCommand[],
  entries: [string, CommandPermission[]][],
  applicationId = 'app',
): GuildCommands => ({ applicationId, commands: cmds, permissions: new Map(entries) });

const usable = (
  g: Guild,
  gc: GuildCommands,
  cmdId: string,
  memberId: string,
  channelId: string,
): boolean => computeCommandUsable(g, gc, cmdId, memberId, channelId).usable;

describe('O1 — USER overwrite beats ROLE overwrite (both directions)', () => {
  const g = baseGuild();
  const gc = commands(
    [cmd('o1a'), cmd('o1b')],
    [
      ['o1a', [ow('M', 'user', true), ow('roleA', 'role', false)]],
      ['o1b', [ow('M', 'user', false), ow('roleB', 'role', true)]],
    ],
  );
  it('USER allow wins over ROLE deny', () => {
    expect(usable(g, gc, 'o1a', 'M', 'c1')).toBe(true);
  });
  it('USER deny wins over ROLE allow', () => {
    expect(usable(g, gc, 'o1b', 'M', 'c1')).toBe(false);
  });
});

describe('O1.5 — among same-level ROLE overwrites, allow wins', () => {
  it('roleA=allow + roleB=deny on a member holding both → usable', () => {
    const g = baseGuild();
    const gc = commands(
      [cmd('o15')],
      [['o15', [ow('roleA', 'role', true), ow('roleB', 'role', false)]]],
    );
    expect(usable(g, gc, 'o15', 'M', 'c1')).toBe(true);
  });
});

describe('O2 / O2.5 — app-default overwrites apply PER-TARGET (P, observed 2026-06-05)', () => {
  const g = baseGuild();
  const gc = commands(
    [cmd('o2'), cmd('plain'), cmd('chanOnly')],
    [
      ['o2', [ow(EVERYONE, 'role', true)]], // command-specific @everyone=allow
      ['chanOnly', [ow('c1', 'channel', true)]], // own overwrite, but on a CHANNEL — not @everyone
      ['app', [ow(EVERYONE, 'role', false)]], // app-default @everyone=deny
    ],
  );
  it('command-specific @everyone=allow beats the app-default @everyone=deny (same target)', () => {
    expect(usable(g, gc, 'o2', 'M', 'c1')).toBe(true);
  });
  it('a command with NO own overwrites inherits the app-default (deny)', () => {
    expect(usable(g, gc, 'plain', 'M', 'c1')).toBe(false);
  });
  it('O2.5 [P]: an own overwrite on a DIFFERENT target does NOT shield the app-default @everyone', () => {
    // `chanOnly` allows channel c1 but specifies nothing for @everyone, so the app-default
    // @everyone=deny still applies on the member axis → blocked, despite the channel axis allowing.
    // (Live-observed: /o4 — channel-only overwrites — went blocked under an app-default @everyone deny.)
    const r = computeCommandUsable(g, gc, 'chanOnly', 'M', 'c1');
    expect(r.usable).toBe(false);
    expect(r.memberAllows).toBe(false); // app-default @everyone deny applies per-target
    expect(r.channelAllows).toBe(true); // own c1 allow
  });
});

describe('O3 — member axis AND channel axis (two independent gates)', () => {
  const g = baseGuild();
  const gc = commands(
    [cmd('o3a'), cmd('o3b')],
    [
      ['o3a', [ow('M', 'user', true), ow('c1', 'channel', false)]],
      ['o3b', [ow('c1', 'channel', true), ow('M', 'user', false)]],
    ],
  );
  it('member allow but channel deny → blocked (the channel axis is what denies)', () => {
    const r = computeCommandUsable(g, gc, 'o3a', 'M', 'c1');
    expect(r.usable).toBe(false);
    expect(r.memberAllows).toBe(true);
    expect(r.channelAllows).toBe(false);
  });
  it('channel allow but member deny → blocked (the member axis is what denies)', () => {
    const r = computeCommandUsable(g, gc, 'o3b', 'M', 'c1');
    expect(r.usable).toBe(false);
    expect(r.memberAllows).toBe(false);
    expect(r.channelAllows).toBe(true);
  });
});

describe('O4 — specific channel overrides All Channels', () => {
  const g = baseGuild();
  const gc = commands(
    [cmd('o4')],
    [['o4', [ow(ALL_CHANNELS, 'channel', false), ow('c1', 'channel', true)]]],
  );
  it('in the specifically-allowed channel → usable (overrides All-Channels deny)', () => {
    expect(usable(g, gc, 'o4', 'M', 'c1')).toBe(true);
  });
  it('in a channel with no specific overwrite → All-Channels deny applies', () => {
    expect(usable(g, gc, 'o4', 'M', 'c2')).toBe(false);
  });
  it('an All-Channels ALLOW applies where there is no specific overwrite', () => {
    const gcAllow = commands([cmd('ac')], [['ac', [ow(ALL_CHANNELS, 'channel', true)]]]);
    expect(usable(g, gcAllow, 'ac', 'M', 'c2')).toBe(true);
  });
});

describe('O5 — an allow overwrite opens a default_member_permissions="0" gate', () => {
  const g = baseGuild();
  it('dmp="0" + @everyone=allow → usable, though byDefault is false', () => {
    const gc = commands([cmd('o5', NONE)], [['o5', [ow(EVERYONE, 'role', true)]]]);
    const r = computeCommandUsable(g, gc, 'o5', 'M', 'c1');
    expect(r.usable).toBe(true);
    expect(r.memberAllows).toBe(true);
    expect(r.channelAllows).toBe(true);
    expect(r.byDefault).toBe(false);
  });
  it('dmp="0" with no overwrite → blocked (and byDefault false)', () => {
    const gc = commands([cmd('o5', NONE)], []);
    const r = computeCommandUsable(g, gc, 'o5', 'M', 'c1');
    expect(r.usable).toBe(false);
    expect(r.memberAllows).toBe(false);
    expect(r.byDefault).toBe(false);
  });
});

describe('O6 — owner / Administrator bypass everything', () => {
  const g = baseGuild();
  const gc = commands([cmd('o6')], [['o6', [ow(EVERYONE, 'role', false)]]]);
  it('non-admin is blocked by @everyone=deny', () => {
    expect(usable(g, gc, 'o6', 'M', 'c1')).toBe(false);
  });
  it('Administrator bypasses the deny', () => {
    const r = computeCommandUsable(g, gc, 'o6', 'ADM', 'c1');
    expect(r.usable).toBe(true);
    expect(r.memberAllows).toBe(true);
    expect(r.channelAllows).toBe(true);
    expect(r.byDefault).toBe(true);
  });
  it('owner bypasses the deny', () => {
    expect(usable(g, gc, 'o6', 'owner', 'c1')).toBe(true);
  });
});

describe('O7 — a thread inherits its parent channel command permission', () => {
  const g = baseGuild();
  const gc = commands([cmd('o7')], [['o7', [ow('c1', 'channel', false)]]]);
  it('blocked inside a thread whose parent (c1) is denied', () => {
    expect(usable(g, gc, 'o7', 'M', 't1')).toBe(false);
  });
  it('blocked directly in the denied parent channel too', () => {
    expect(usable(g, gc, 'o7', 'M', 'c1')).toBe(false);
  });
  it('unaffected in an unrelated channel', () => {
    expect(usable(g, gc, 'o7', 'M', 'c2')).toBe(true);
  });
});

describe('O8 — visibility = usability (a dmp="0" command is simply unusable for non-admin)', () => {
  it('hidden ⇔ not usable', () => {
    const g = baseGuild();
    const gc = commands([cmd('o8', NONE)], []);
    expect(usable(g, gc, 'o8', 'M', 'c1')).toBe(false);
  });
});

describe('default_member_permissions gate (non-"0")', () => {
  const g: Guild = {
    id: G,
    ownerId: 'owner',
    roles: [role(G, perms('ViewChannel'), 0), role('mod', perms('ManageGuild'), 1)],
    members: [member('hasMod', ['mod']), member('noMod', [])],
    channels: [channel('c1', 'text')],
  };
  const gc = commands([cmd('cnull', null), cmd('cperm', perms('ManageGuild'))], []);
  it('null = everyone', () => {
    expect(usable(g, gc, 'cnull', 'noMod', 'c1')).toBe(true);
  });
  it('requires the member to hold the gated guild permission', () => {
    expect(usable(g, gc, 'cperm', 'hasMod', 'c1')).toBe(true);
    expect(usable(g, gc, 'cperm', 'noMod', 'c1')).toBe(false);
  });
});

describe('axis booleans + byDefault surfaces', () => {
  it('a USER deny blocks via the member axis, yet byDefault (dmp=null) stays true', () => {
    const g = baseGuild();
    const gc = commands([cmd('x', null)], [['x', [ow('M', 'user', false)]]]);
    const r = computeCommandUsable(g, gc, 'x', 'M', 'c1');
    expect(r.usable).toBe(false);
    expect(r.memberAllows).toBe(false);
    expect(r.channelAllows).toBe(true);
    expect(r.byDefault).toBe(true); // dmp=null → usable by default; the overwrite is what blocks
  });
});

describe('correct-entity lookup (not the first / by type AND id)', () => {
  it('resolves the named member, not merely the first in the list', () => {
    const g: Guild = {
      id: G,
      ownerId: 'owner',
      roles: [role(G, perms('ViewChannel'), 0), role('rx', NONE, 1)],
      members: [member('decoy', []), member('target', ['rx'])], // target is NOT first
      channels: [channel('c1', 'text')],
    };
    const gc = commands([cmd('c')], [['c', [ow('rx', 'role', false)]]]);
    // target holds rx (deny) → blocked; 'decoy' (first) would be allowed, so this pins the lookup.
    expect(usable(g, gc, 'c', 'target', 'c1')).toBe(false);
  });

  it('matches an overwrite by BOTH type and id (USER vs ROLE sharing an id)', () => {
    const g: Guild = {
      id: G,
      ownerId: 'owner',
      roles: [role(G, perms('ViewChannel'), 0), role('shared', NONE, 1)],
      members: [member('shared', [])], // user id 'shared'; does NOT hold the role 'shared'
      channels: [channel('c1', 'text')],
    };
    const gc = commands(
      [cmd('c')],
      [['c', [ow('shared', 'role', false), ow('shared', 'user', true)]]],
    );
    // The USER overwrite (allow) must win; the ROLE 'shared' overwrite must NOT match (member lacks it).
    expect(usable(g, gc, 'c', 'shared', 'c1')).toBe(true);
  });
});

describe('robustness', () => {
  it('does not crash on a non-numeric guild id (no All-Channels sentinel)', () => {
    const g = guild({
      id: 'demo', // non-numeric → BigInt(guild.id) would throw without the guard
      ownerId: 'owner',
      everyone: perms('ViewChannel'),
      members: [member('m', [])],
      channels: [channel('c1', 'text')],
    });
    expect(usable(g, commands([cmd('c')], []), 'c', 'm', 'c1')).toBe(true);
  });
});

describe('malformed input throws (fail-loud)', () => {
  const g = baseGuild();
  it('unknown command / member / channel', () => {
    expect(() => computeCommandUsable(g, commands([], []), 'nope', 'M', 'c1')).toThrow(
      /command not found/,
    );
    expect(() => computeCommandUsable(g, commands([cmd('x')], []), 'x', 'ghost', 'c1')).toThrow(
      /member not found/,
    );
    expect(() => computeCommandUsable(g, commands([cmd('x')], []), 'x', 'M', 'noch')).toThrow(
      /channel not found/,
    );
  });
  it('a thread without a parent', () => {
    const gBad: Guild = {
      id: G,
      ownerId: 'owner',
      roles: [role(G, perms('ViewChannel'), 0)],
      members: [member('M', [])],
      channels: [{ id: 'torphan', type: 'thread', overwrites: [] }],
    };
    expect(() => computeCommandUsable(gBad, commands([cmd('x')], []), 'x', 'M', 'torphan')).toThrow(
      /thread without parent/,
    );
  });
});

describe('property — Administrator is ALWAYS usable (O6 invariant)', () => {
  it('regardless of overwrites or default_member_permissions', () => {
    fc.assert(
      fc.property(
        fc.record({
          dmp: fc.constantFrom<bigint | null>(null, NONE, perms('ManageGuild')),
          everyoneDeny: fc.boolean(),
          channelDeny: fc.boolean(),
        }),
        ({ dmp, everyoneDeny, channelDeny }) => {
          const g = baseGuild();
          const entries: [string, CommandPermission[]][] = [];
          const owsX: CommandPermission[] = [];
          if (everyoneDeny) owsX.push(ow(EVERYONE, 'role', false));
          if (channelDeny) owsX.push(ow('c1', 'channel', false));
          if (owsX.length > 0) entries.push(['x', owsX]);
          const gc = commands([cmd('x', dmp)], entries);
          return computeCommandUsable(g, gc, 'x', 'ADM', 'c1').usable;
        },
      ),
    );
  });
});
