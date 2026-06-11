import { describe, expect, it } from 'vitest';
import { pseudonymize } from '../../src/ai-audit/pseudonymize.js';
import {
  parseMapping,
  serializeAuditPayload,
  serializeMapping,
} from '../../src/ai-audit/serialize.js';
import { guild, member, perms, role } from '../support/builders.js';

const sample = guild({
  ownerId: 'u1',
  everyone: perms('ViewChannel'),
  roles: [role('r1', perms('ManageRoles'), 1)],
  members: [member('u1', ['r1'])],
  channels: [],
});

describe('serializeAuditPayload', () => {
  it('emits valid JSON carrying note, graph, and knownFindings', () => {
    const { graph, findings } = pseudonymize(sample, []);
    const payload = serializeAuditPayload({ graph, findings });
    const parsed: unknown = JSON.parse(payload) as Record<string, unknown>;
    expect(parsed).toHaveProperty('graph');
    expect(parsed).toHaveProperty('knownFindings');
    // The note must actually instruct the reader about pseudonyms (kills empty/garbled-string mutants).
    expect((parsed as { note: string }).note).toContain('pseudonym');
  });

  it('is deterministic for identical input', () => {
    const a = pseudonymize(sample, []);
    const b = pseudonymize(sample, []);
    expect(serializeAuditPayload({ graph: a.graph, findings: a.findings })).toBe(
      serializeAuditPayload({ graph: b.graph, findings: b.findings }),
    );
  });
});

describe('parseMapping — round-trip', () => {
  it('round-trips a real mapping (including realName entries)', () => {
    const { mapping } = pseudonymize(
      guild({
        ownerId: 'u1',
        everyone: 0n,
        members: [{ userId: 'u1', roleIds: [], displayName: 'Alice' }],
        channels: [],
      }),
      [],
    );
    expect(parseMapping(JSON.parse(serializeMapping(mapping)))).toEqual(mapping);
  });
});

describe('parseMapping — fail loud', () => {
  it.each([
    ['non-object', 42, /plain object/],
    ['entries not array', { entries: 'x' }, /entries must be an array/],
    ['entry not object', { entries: [1] }, /must be a plain object/],
    ['missing pseudonym', { entries: [{ realId: 'g', kind: 'role' }] }, /pseudonym/],
    ['empty pseudonym', { entries: [{ pseudonym: '', realId: 'g', kind: 'role' }] }, /pseudonym/],
    ['missing realId', { entries: [{ pseudonym: 'Role_1', kind: 'role' }] }, /realId/],
    ['bad kind', { entries: [{ pseudonym: 'Role_1', realId: 'g', kind: 'wat' }] }, /kind/],
    [
      'non-string realName',
      { entries: [{ pseudonym: 'Role_1', realId: 'g', kind: 'role', realName: 7 }] },
      /realName/,
    ],
    [
      'duplicate pseudonym',
      {
        entries: [
          { pseudonym: 'Role_1', realId: 'a', kind: 'role' },
          { pseudonym: 'Role_1', realId: 'b', kind: 'role' },
        ],
      },
      /duplicate pseudonym/,
    ],
    [
      'duplicate realId',
      {
        entries: [
          { pseudonym: 'Role_1', realId: 'a', kind: 'role' },
          { pseudonym: 'Role_2', realId: 'a', kind: 'role' },
        ],
      },
      /duplicate realId/,
    ],
  ])('rejects %s', (_label, input, pattern) => {
    expect(() => parseMapping(input)).toThrow(pattern);
  });

  it('accepts a valid entry with realName', () => {
    const m = parseMapping({
      entries: [{ pseudonym: 'Member_1', realId: 'u1', kind: 'member', realName: 'Alice' }],
    });
    expect(m.entries[0]?.realName).toBe('Alice');
  });
});
