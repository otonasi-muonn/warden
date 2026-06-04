import { describe, expect, it } from 'vitest';
import { toFlagNames } from '../../src/domain/permissions.js';
import { computeChannelPermissions } from '../../src/engine/effective-permissions.js';
import { loadObservedFile, parseGuild } from '../support/load.js';

/**
 * Grounding anchor: the truth values here come from observing a REAL Discord
 * client, not from reading the spec — that is what catches a shared spec
 * misreading the differential test cannot. Cases with `expected: null` are
 * surfaced as pending (`it.todo`) so an unobserved case never passes vacuously.
 */
const file = loadObservedFile(new URL('./observed-discord-behavior.json', import.meta.url));

describe('observed-behavior goldens', () => {
  for (const c of file.cases) {
    const label = `${c.id} [${c.ruleIds.join(', ')}] — ${c.description}`;
    const expected = c.expected;

    if (expected === null) {
      it.todo(`${label} (awaiting observed truth)`);
      continue;
    }

    it(label, () => {
      const g = parseGuild(c.guild);
      const { raw, effective } = computeChannelPermissions(g, c.memberId, c.channelId);
      expect(toFlagNames(raw).sort()).toEqual([...expected.raw].sort());
      expect(toFlagNames(effective).sort()).toEqual([...expected.effective].sort());
    });
  }
});
