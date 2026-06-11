import { describe, expect, it } from 'vitest';
import { fromFlagNames, NONE, PermissionFlagsBits } from '../../src/domain/permissions.js';
import { parseDesired } from '../../src/operate/desired.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const VC = PermissionFlagsBits.ViewChannel;
const SM = PermissionFlagsBits.SendMessages;
const MM = PermissionFlagsBits.ManageMessages;

// ---------------------------------------------------------------------------
// Normal cases
// ---------------------------------------------------------------------------

describe('parseDesired — normal cases', () => {
  it('preserves guildId and converts role permissions to bigint PermissionSet', () => {
    const raw = {
      guildId: 'G1',
      roles: [{ id: 'R1', permissions: ['ViewChannel', 'ManageMessages'] }],
      channels: [],
    };
    const result = parseDesired(raw);
    expect(result.guildId).toBe('G1');
    expect(result.roles).toHaveLength(1);
    expect(result.roles[0]!.id).toBe('R1');
    expect(result.roles[0]!.permissions).toBe(fromFlagNames(['ViewChannel', 'ManageMessages']));
  });

  it('converts overwrite allow/deny to bigint PermissionSet matching fromFlagNames', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [
            {
              id: 'R1',
              type: 'role',
              allow: ['ViewChannel'],
              deny: ['SendMessages'],
            },
          ],
        },
      ],
    };
    const result = parseDesired(raw);
    expect(result.channels).toHaveLength(1);
    const ow = result.channels[0]!.overwrites[0]!;
    expect(ow.id).toBe('R1');
    expect(ow.type).toBe('role');
    expect(ow.allow).toBe(VC);
    expect(ow.deny).toBe(SM);
  });

  it('accepts multiple roles and channels with correct conversion', () => {
    const raw = {
      guildId: 'GX',
      roles: [
        { id: 'R1', permissions: ['ViewChannel'] },
        { id: 'R2', permissions: ['ManageMessages', 'SendMessages'] },
      ],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'R1', type: 'role', allow: ['ViewChannel'], deny: [] }],
        },
        { id: 'C2', overwrites: [] },
      ],
    };
    const result = parseDesired(raw);
    expect(result.roles).toHaveLength(2);
    expect(result.roles[1]!.permissions).toBe(fromFlagNames(['ManageMessages', 'SendMessages']));
    expect(result.channels).toHaveLength(2);
    expect(result.channels[0]!.id).toBe('C1');
    expect(result.channels[1]!.id).toBe('C2');
  });

  it('missing optional roles key yields empty roles array', () => {
    const raw = { guildId: 'G1', channels: [] };
    const result = parseDesired(raw);
    expect(result.roles).toEqual([]);
  });

  it('missing optional channels key yields empty channels array', () => {
    const raw = { guildId: 'G1', roles: [] };
    const result = parseDesired(raw);
    expect(result.channels).toEqual([]);
  });

  it('empty permissions array on a role produces NONE (0n)', () => {
    const raw = {
      guildId: 'G1',
      roles: [{ id: 'R1', permissions: [] }],
      channels: [],
    };
    const result = parseDesired(raw);
    expect(result.roles[0]!.permissions).toBe(NONE);
  });

  it('member-type overwrite is accepted (allow and deny correctly converted)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'U1', type: 'member', allow: ['ManageMessages'], deny: [] }],
        },
      ],
    };
    const result = parseDesired(raw);
    expect(result.channels[0]!.overwrites[0]!.type).toBe('member');
    expect(result.channels[0]!.overwrites[0]!.allow).toBe(MM);
    expect(result.channels[0]!.overwrites[0]!.deny).toBe(NONE);
  });
});

// ---------------------------------------------------------------------------
// Boundary cases
// ---------------------------------------------------------------------------

describe('parseDesired — boundary cases', () => {
  it('fully empty object (only guildId) produces ParsedDesired with empty arrays', () => {
    const result = parseDesired({ guildId: 'G' });
    expect(result.guildId).toBe('G');
    expect(result.roles).toEqual([]);
    expect(result.channels).toEqual([]);
  });

  it('overwrite with both allow:[] and deny:[] is accepted — NONE/NONE is valid', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'R1', type: 'role', allow: [], deny: [] }],
        },
      ],
    };
    const result = parseDesired(raw);
    const ow = result.channels[0]!.overwrites[0]!;
    expect(ow.allow).toBe(NONE);
    expect(ow.deny).toBe(NONE);
  });

  it('channel with no overwrites key (omitted) yields empty overwrites array', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [{ id: 'C1' }],
    };
    // If the spec mandates overwrites to be present, this may throw — but if
    // omission is treated as empty (same as roles/channels omission), it should pass.
    // Either outcome (empty array OR throw) is a meaningful assertion; we assert the
    // "empty array" path here in line with the explicit-subset lenient approach.
    // NOTE: adjust if the spec mandates strict presence of overwrites.
    const result = parseDesired(raw);
    expect(result.channels[0]!.overwrites).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Error cases — raw not a plain object
// ---------------------------------------------------------------------------

describe('parseDesired — error: non-plain-object input', () => {
  it.each([null, undefined, 'string', 42, true, [1, 2]])('throws for raw = %o', (raw) => {
    expect(() => parseDesired(raw)).toThrow();
  });

  it('throws for an array (even if it looks like a collection)', () => {
    expect(() => parseDesired([{ guildId: 'G' }])).toThrow();
  });

  // Tighten message assertions to kill L161/L163 ConditionalExpression + StringLiteral survivors.
  // L161: !isPlainObject(raw) condition; L163: raw === null ? 'null' : Array.isArray ? 'array' : typeof
  it('[L161/L163] throws with message containing "got null" when raw is null', () => {
    expect(() => parseDesired(null)).toThrow(/got null/);
  });

  it('[L161/L163] throws with message containing "got array" when raw is an array', () => {
    expect(() => parseDesired([])).toThrow(/got array/);
  });

  it('[L161/L163] throws with message containing "got string" when raw is a string', () => {
    expect(() => parseDesired('oops')).toThrow(/got string/);
  });
});

// ---------------------------------------------------------------------------
// Error cases — missing or empty guildId
// ---------------------------------------------------------------------------

describe('parseDesired — error: missing or empty guildId', () => {
  it('throws when guildId is absent', () => {
    expect(() => parseDesired({ roles: [], channels: [] })).toThrow();
  });

  it('[L171] throws with message "got undefined" when guildId is absent', () => {
    // L171: guildId === undefined ? 'undefined' : JSON.stringify(guildId)
    // Pins the ternary: if condition flips, message becomes JSON.stringify(undefined) = undefined → "got undefined" fails
    expect(() => parseDesired({ roles: [], channels: [] })).toThrow(/got undefined/);
  });

  it('[L171] throws with message containing JSON representation when guildId is a number', () => {
    // When guildId is 123, message should include JSON.stringify(123) = "123"
    expect(() => parseDesired({ guildId: 123, roles: [], channels: [] })).toThrow(/got 123/);
  });

  it('throws when guildId is an empty string', () => {
    expect(() => parseDesired({ guildId: '', roles: [], channels: [] })).toThrow();
  });

  it('throws when guildId is not a string (number)', () => {
    expect(() => parseDesired({ guildId: 123, roles: [], channels: [] })).toThrow();
  });
});

// ---------------------------------------------------------------------------
// Error cases — unknown permission name
// ---------------------------------------------------------------------------

describe('parseDesired — error: unknown permission name', () => {
  it('[L69/L70] throws with message naming the unknown permission when a role lists it', () => {
    // L69: !(item in PermissionFlagsBits) condition; L70: `"${item}"` StringLiteral
    // Regex includes the quoted name to pin both the condition and the string interpolation.
    const raw = {
      guildId: 'G1',
      roles: [{ id: 'R1', permissions: ['NotAPerm'] }],
      channels: [],
    };
    expect(() => parseDesired(raw)).toThrow(/unknown permission name "NotAPerm"/);
  });

  it('[L69/L70] throws with quoted name when overwrite allow contains an unknown permission', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'R1', type: 'role', allow: ['TOTALLY_FAKE'], deny: [] }],
        },
      ],
    };
    expect(() => parseDesired(raw)).toThrow(/unknown permission name "TOTALLY_FAKE"/);
  });

  it('[L69/L70] throws with quoted name when overwrite deny contains an unknown permission', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'R1', type: 'role', allow: [], deny: ['AlsoFake'] }],
        },
      ],
    };
    expect(() => parseDesired(raw)).toThrow(/unknown permission name "AlsoFake"/);
  });
});

// ---------------------------------------------------------------------------
// Error cases — allow ∩ deny ≠ ∅
// ---------------------------------------------------------------------------

describe('parseDesired — error: allow ∩ deny ≠ ∅', () => {
  it('throws when ViewChannel appears in both allow and deny', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [
            {
              id: 'R1',
              type: 'role',
              allow: ['ViewChannel', 'SendMessages'],
              deny: ['ViewChannel'],
            },
          ],
        },
      ],
    };
    expect(() => parseDesired(raw)).toThrow();
  });

  it('throws when multiple bits overlap between allow and deny', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [
            {
              id: 'R1',
              type: 'role',
              allow: ['ViewChannel', 'SendMessages'],
              deny: ['SendMessages', 'ManageMessages'],
            },
          ],
        },
      ],
    };
    expect(() => parseDesired(raw)).toThrow();
  });
});

// ---------------------------------------------------------------------------
// Error cases — validatePermNames: not an array / non-string entry  (lines 62, 67)
// ---------------------------------------------------------------------------

describe('parseDesired — error: permissions field not an array', () => {
  it('[L62] throws with "got string" when role permissions is a string', () => {
    // L62 StringLiteral: `got ${typeof names}` — pins the typeof interpolation.
    const raw = {
      guildId: 'G1',
      roles: [{ id: 'R1', permissions: 'ViewChannel' }],
      channels: [],
    };
    expect(() => parseDesired(raw)).toThrow(/must be an array of permission names, got string/i);
  });

  it('[L62] throws with "got object" when role permissions is a plain object', () => {
    const raw = {
      guildId: 'G1',
      roles: [{ id: 'R1', permissions: { ViewChannel: true } }],
      channels: [],
    };
    expect(() => parseDesired(raw)).toThrow(/must be an array of permission names, got object/i);
  });

  it('[L62] throws with "got number" when overwrite allow is a number', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'R1', type: 'role', allow: 42, deny: [] }],
        },
      ],
    };
    expect(() => parseDesired(raw)).toThrow(/must be an array of permission names, got number/i);
  });

  it('[L62] throws with "got object" when overwrite deny is a plain object', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'R1', type: 'role', allow: [], deny: {} }],
        },
      ],
    };
    expect(() => parseDesired(raw)).toThrow(/must be an array of permission names, got object/i);
  });

  it('[L67] throws with the entry value when role permissions contains a numeric entry', () => {
    // L67 StringLiteral: `${String(item)}` — pins the item interpolation.
    const raw = {
      guildId: 'G1',
      roles: [{ id: 'R1', permissions: [123] }],
      channels: [],
    };
    expect(() => parseDesired(raw)).toThrow(/contains a non-string entry: 123/i);
  });

  it('[L67] throws with the entry value when overwrite allow contains a boolean entry', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'R1', type: 'role', allow: [true], deny: [] }],
        },
      ],
    };
    expect(() => parseDesired(raw)).toThrow(/contains a non-string entry: true/i);
  });
});

// ---------------------------------------------------------------------------
// Error cases — parseRole: non-object / missing or empty id  (lines 81, 85)
// ---------------------------------------------------------------------------

describe('parseDesired — error: invalid role entry shape', () => {
  it('throws when a role entry is a string, not a plain object (line 81)', () => {
    const raw = {
      guildId: 'G1',
      roles: ['R1'],
      channels: [],
    };
    expect(() => parseDesired(raw)).toThrow(/must be a plain object/i);
  });

  it('throws when a role entry is null (line 81)', () => {
    const raw = {
      guildId: 'G1',
      roles: [null],
      channels: [],
    };
    expect(() => parseDesired(raw)).toThrow(/must be a plain object/i);
  });

  it('throws when role id is missing (undefined) (line 85)', () => {
    const raw = {
      guildId: 'G1',
      roles: [{ permissions: ['ViewChannel'] }],
      channels: [],
    };
    expect(() => parseDesired(raw)).toThrow(/\.id must be a non-empty string/i);
  });

  it('throws when role id is an empty string (line 85)', () => {
    const raw = {
      guildId: 'G1',
      roles: [{ id: '', permissions: ['ViewChannel'] }],
      channels: [],
    };
    expect(() => parseDesired(raw)).toThrow(/\.id must be a non-empty string/i);
  });

  it('throws when role id is a number (line 85)', () => {
    const raw = {
      guildId: 'G1',
      roles: [{ id: 99, permissions: [] }],
      channels: [],
    };
    expect(() => parseDesired(raw)).toThrow(/\.id must be a non-empty string/i);
  });
});

// ---------------------------------------------------------------------------
// Error cases — parseOverwrite: non-object / bad id / bad type  (lines 95, 99, 102)
// ---------------------------------------------------------------------------

describe('parseDesired — error: invalid overwrite entry shape', () => {
  it('throws when an overwrite entry is a string, not a plain object (line 95)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [{ id: 'C1', overwrites: ['R1'] }],
    };
    expect(() => parseDesired(raw)).toThrow(/must be a plain object/i);
  });

  it('throws when an overwrite entry is a number (line 95)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [{ id: 'C1', overwrites: [42] }],
    };
    expect(() => parseDesired(raw)).toThrow(/must be a plain object/i);
  });

  it('throws when overwrite id is missing (line 99)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ type: 'role', allow: [], deny: [] }],
        },
      ],
    };
    expect(() => parseDesired(raw)).toThrow(/\.id must be a non-empty string/i);
  });

  it('throws when overwrite id is empty string (line 99)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: '', type: 'role', allow: [], deny: [] }],
        },
      ],
    };
    expect(() => parseDesired(raw)).toThrow(/\.id must be a non-empty string/i);
  });

  it('throws when overwrite id is a number (line 99)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 77, type: 'role', allow: [], deny: [] }],
        },
      ],
    };
    expect(() => parseDesired(raw)).toThrow(/\.id must be a non-empty string/i);
  });

  it('throws when overwrite type is "guild" (neither role nor member) (line 102)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'R1', type: 'guild', allow: [], deny: [] }],
        },
      ],
    };
    expect(() => parseDesired(raw)).toThrow(/type must be "role" or "member"/i);
  });

  it('throws when overwrite type is undefined (line 102)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'R1', allow: [], deny: [] }],
        },
      ],
    };
    expect(() => parseDesired(raw)).toThrow(/type must be "role" or "member"/i);
  });

  it('throws when overwrite type is a number (line 102)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [{ id: 'R1', type: 0, allow: [], deny: [] }],
        },
      ],
    };
    expect(() => parseDesired(raw)).toThrow(/type must be "role" or "member"/i);
  });
});

// ---------------------------------------------------------------------------
// Error cases — parseChannel: non-object / bad id / overwrites not array  (lines 120, 124, 129)
// ---------------------------------------------------------------------------

describe('parseDesired — error: invalid channel entry shape', () => {
  it('throws when a channel entry is a string (line 120)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: ['C1'],
    };
    expect(() => parseDesired(raw)).toThrow(/must be a plain object/i);
  });

  it('throws when a channel entry is null (line 120)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [null],
    };
    expect(() => parseDesired(raw)).toThrow(/must be a plain object/i);
  });

  it('throws when channel id is missing (line 124)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [{ overwrites: [] }],
    };
    expect(() => parseDesired(raw)).toThrow(/\.id must be a non-empty string/i);
  });

  it('throws when channel id is empty string (line 124)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [{ id: '', overwrites: [] }],
    };
    expect(() => parseDesired(raw)).toThrow(/\.id must be a non-empty string/i);
  });

  it('throws when channel id is a number (line 124)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [{ id: 42, overwrites: [] }],
    };
    expect(() => parseDesired(raw)).toThrow(/\.id must be a non-empty string/i);
  });

  it('throws when channel overwrites is a string, not an array (line 129)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [{ id: 'C1', overwrites: 'bad' }],
    };
    expect(() => parseDesired(raw)).toThrow(/\.overwrites must be an array/i);
  });

  it('throws when channel overwrites is a plain object, not an array (line 129)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [{ id: 'C1', overwrites: { 0: { id: 'R1', type: 'role', allow: [], deny: [] } } }],
    };
    expect(() => parseDesired(raw)).toThrow(/\.overwrites must be an array/i);
  });
});

// ---------------------------------------------------------------------------
// Error cases — top-level roles/channels not an array  (lines 178, 194)
// ---------------------------------------------------------------------------

describe('parseDesired — error: top-level roles/channels not an array', () => {
  it('throws when roles is a string, not an array (line 178)', () => {
    const raw = {
      guildId: 'G1',
      roles: 'admin',
      channels: [],
    };
    expect(() => parseDesired(raw)).toThrow(/roles must be an array/i);
  });

  it('throws when roles is a plain object, not an array (line 178)', () => {
    const raw = {
      guildId: 'G1',
      roles: { id: 'R1', permissions: [] },
      channels: [],
    };
    expect(() => parseDesired(raw)).toThrow(/roles must be an array/i);
  });

  it('throws when channels is a string, not an array (line 194)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: 'general',
    };
    expect(() => parseDesired(raw)).toThrow(/channels must be an array/i);
  });

  it('throws when channels is a number, not an array (line 194)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: 1,
    };
    expect(() => parseDesired(raw)).toThrow(/channels must be an array/i);
  });
});

// ---------------------------------------------------------------------------
// Error cases — duplicate ids
// ---------------------------------------------------------------------------

describe('parseDesired — error: duplicate ids', () => {
  it('throws on duplicate role id (line 185)', () => {
    const raw = {
      guildId: 'G1',
      roles: [
        { id: 'R1', permissions: ['ViewChannel'] },
        { id: 'R1', permissions: ['SendMessages'] },
      ],
      channels: [],
    };
    expect(() => parseDesired(raw)).toThrow(/duplicate role id/i);
  });

  it('throws on duplicate channel id (line 201)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        { id: 'C1', overwrites: [] },
        { id: 'C1', overwrites: [] },
      ],
    };
    expect(() => parseDesired(raw)).toThrow(/duplicate channel id/i);
  });

  it('throws on duplicate overwrite (id,type) within one channel (line 137)', () => {
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [
            { id: 'R1', type: 'role', allow: ['ViewChannel'], deny: [] },
            { id: 'R1', type: 'role', allow: [], deny: ['SendMessages'] },
          ],
        },
      ],
    };
    expect(() => parseDesired(raw)).toThrow(/duplicate overwrite/i);
  });

  it('does NOT throw when same id appears with different type (role vs member)', () => {
    // (id,type) pair must be unique — same id but different type is distinct
    const raw = {
      guildId: 'G1',
      roles: [],
      channels: [
        {
          id: 'C1',
          overwrites: [
            { id: 'X1', type: 'role', allow: ['ViewChannel'], deny: [] },
            { id: 'X1', type: 'member', allow: [], deny: ['SendMessages'] },
          ],
        },
      ],
    };
    // This should succeed — different (id,type) tuples
    const result = parseDesired(raw);
    expect(result.channels[0]!.overwrites).toHaveLength(2);
  });
});
