import { describe, expect, it } from 'vitest';
import { PermissionFlagsBits } from 'discord-api-types/v10';

/**
 * Toolchain smoke test (Gate 0).
 *
 * Verifies the foundation is wired: TypeScript (strict) + ESM + Vitest run, and
 * the chosen permission-bit source (`discord-api-types`, pure constants — no
 * `discord.js` runtime) is importable and shaped as we expect. Delete once the
 * engine's real tests exist; until then it proves the pipeline is green.
 */
describe('toolchain smoke', () => {
  it('runs TypeScript + ESM under Vitest', () => {
    expect(1 + 1).toBe(2);
  });

  it('exposes discord-api-types permission flags as bigint constants', () => {
    expect(typeof PermissionFlagsBits.Administrator).toBe('bigint');
    expect(typeof PermissionFlagsBits.ViewChannel).toBe('bigint');
  });
});
