import { describe, expect, it } from 'vitest';
import { analyzeGuild } from '../../src/analysis/analyze.js';
import { pseudonymize } from '../../src/ai-audit/pseudonymize.js';
import type { PseudonymMapping } from '../../src/ai-audit/pseudonymize.js';
import { parseAiFindings, restoreFindings, type AiFinding } from '../../src/ai-audit/restore.js';
import { guild, member, perms } from '../support/builders.js';

const mapping: PseudonymMapping = {
  entries: [
    { pseudonym: 'Role_1', realId: 'rid1', kind: 'role', realName: 'Mods' },
    { pseudonym: 'Role_12', realId: 'rid12', kind: 'role', realName: 'Admins' },
    { pseudonym: 'Member_1', realId: 'uid1', kind: 'member' }, // nameless
  ],
};

describe('restoreFindings', () => {
  it('resolves evidence pseudonyms to real id + name', () => {
    const f: AiFinding = {
      title: 'x',
      severity: 'medium',
      evidenceIds: ['Role_1', 'Member_1'],
      rationale: 'y',
      steps: [],
    };
    const [r] = restoreFindings(mapping, [f]);
    expect(r?.evidence[0]).toEqual({
      pseudonym: 'Role_1',
      known: true,
      realId: 'rid1',
      realName: 'Mods',
    });
    // nameless → no realName
    expect(r?.evidence[1]).toEqual({ pseudonym: 'Member_1', known: true, realId: 'uid1' });
  });

  it('flags an unknown pseudonym (LLM hallucination) as known:false instead of dropping it', () => {
    const f: AiFinding = {
      title: 'x',
      severity: 'low',
      evidenceIds: ['Role_999'],
      rationale: 'y',
      steps: [],
    };
    const [r] = restoreFindings(mapping, [f]);
    expect(r?.evidence[0]).toEqual({ pseudonym: 'Role_999', known: false });
  });

  it('replaces pseudonym tokens in free text with "name (id)" form', () => {
    const f: AiFinding = {
      title: 'Role_1 has too much',
      severity: 'high',
      evidenceIds: [],
      rationale: 'Member_1 is in Role_1',
      steps: ['check Role_1'],
    };
    const [r] = restoreFindings(mapping, [f]);
    expect(r?.title).toBe('Mods (rid1) has too much');
    expect(r?.rationale).toBe('uid1 is in Mods (rid1)'); // nameless member → bare id
    expect(r?.steps[0]).toBe('check Mods (rid1)');
  });

  it('matches the full number greedily (Role_12 is not clobbered by Role_1)', () => {
    const f: AiFinding = {
      title: 'Role_12 escalates via Role_1',
      severity: 'high',
      evidenceIds: [],
      rationale: '',
      steps: [],
    };
    const [r] = restoreFindings(mapping, [f]);
    expect(r?.title).toBe('Admins (rid12) escalates via Mods (rid1)');
  });

  it('leaves an unknown pseudonym-shaped token in text literal (LLM hallucination in prose)', () => {
    const f: AiFinding = {
      title: 'Role_999 looks off',
      severity: 'low',
      evidenceIds: [],
      rationale: 'compare with Role_1',
      steps: [],
    };
    const [r] = restoreFindings(mapping, [f]);
    expect(r?.title).toBe('Role_999 looks off'); // not in mapping → kept literal
    expect(r?.rationale).toBe('compare with Mods (rid1)'); // known one still restored
  });

  it('does NOT double-replace: a real name that contains a pseudonym token is left intact', () => {
    // Member_1's real name literally contains "Role_1"; one-pass restore must not re-expand it.
    const m: PseudonymMapping = {
      entries: [
        { pseudonym: 'Member_1', realId: 'uid1', kind: 'member', realName: 'owner of Role_1' },
        { pseudonym: 'Role_1', realId: 'rid1', kind: 'role', realName: 'Mods' },
      ],
    };
    const f: AiFinding = {
      title: 'Member_1 is risky',
      severity: 'high',
      evidenceIds: [],
      rationale: '',
      steps: [],
    };
    const [r] = restoreFindings(m, [f]);
    // The injected "Role_1" inside the member's name stays literal (NOT "Mods (rid1)").
    expect(r?.title).toBe('owner of Role_1 (uid1) is risky');
  });
});

describe('parseAiFindings', () => {
  it('accepts a bare array', () => {
    const out = parseAiFindings([
      { title: 't', severity: 's', evidenceIds: ['Role_1'], rationale: 'r', steps: ['a'] },
    ]);
    expect(out).toHaveLength(1);
  });

  it('accepts { findings: [...] } wrapper', () => {
    const out = parseAiFindings({
      findings: [{ title: 't', severity: 's', evidenceIds: [], rationale: '', steps: [] }],
    });
    expect(out).toHaveLength(1);
  });

  it.each([
    ['not array/object', 5, /must be an array/],
    ['findings not array', { findings: 'x' }, /must be an array/],
    ['entry not object', [1], /plain object/],
    ['missing title', [{ severity: 's', evidenceIds: [], rationale: '', steps: [] }], /title/],
    [
      'empty title',
      [{ title: '', severity: 's', evidenceIds: [], rationale: '', steps: [] }],
      /title/,
    ],
    ['missing severity', [{ title: 't', evidenceIds: [], rationale: '', steps: [] }], /severity/],
    [
      'empty severity',
      [{ title: 't', severity: '', evidenceIds: [], rationale: '', steps: [] }],
      /severity/,
    ],
    [
      'rationale not string',
      [{ title: 't', severity: 's', evidenceIds: [], rationale: 1, steps: [] }],
      /rationale/,
    ],
    [
      'evidenceIds not array',
      [{ title: 't', severity: 's', evidenceIds: 'x', rationale: '', steps: [] }],
      /evidenceIds/,
    ],
    [
      'evidenceIds entry not string',
      [{ title: 't', severity: 's', evidenceIds: [1], rationale: '', steps: [] }],
      /evidenceIds/,
    ],
    [
      'steps not array',
      [{ title: 't', severity: 's', evidenceIds: [], rationale: '', steps: 'x' }],
      /steps/,
    ],
  ])('rejects %s', (_label, input, pattern) => {
    expect(() => parseAiFindings(input)).toThrow(pattern);
  });
});

describe('restore — round trip with pseudonymize', () => {
  it('an AI finding citing real pseudonyms restores to the original real ids', () => {
    const g = guild({
      ownerId: 'u1',
      everyone: perms('Administrator'),
      members: [member('u1')],
      channels: [],
    });
    const { findings } = analyzeGuild(g, { complete: true });
    const { findings: pf, mapping: m } = pseudonymize(g, findings);
    const cited = pf[0]?.targetIds[0];
    expect(cited).toBeDefined();

    const ai: AiFinding = {
      title: `concern about ${cited ?? ''}`,
      severity: 'high',
      evidenceIds: cited === undefined ? [] : [cited],
      rationale: '',
      steps: [],
    };
    const [restored] = restoreFindings(m, [ai]);
    // The cited pseudonym maps back to @everyone's real id ('g').
    expect(restored?.evidence[0]?.realId).toBe('g');
    expect(restored?.evidence[0]?.known).toBe(true);
  });
});
