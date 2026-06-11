import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: false,
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/**/*.ts'],
      // The CLI binary and the web server/data-source IO are app entry points —
      // verified by live smoke + Playwright E2E, not unit tests.
      exclude: [
        'src/cli/**',
        'src/web/main.ts',
        'src/web/server.ts',
        'src/web/discord-source.ts',
        'src/web/fixture-source.ts',
      ],
      // Global floor; the error-prone core engine is held to 100%.
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 80,
        statements: 80,
        'src/engine/**/*.ts': {
          lines: 100,
          functions: 100,
          branches: 100,
          statements: 100,
        },
        // Anomaly analysis is pure, error-prone logic — held to the same bar as the engine.
        'src/analysis/**/*.ts': {
          lines: 100,
          functions: 100,
          branches: 100,
          statements: 100,
        },
        // Operation layer (M5): the diff/guard/apply core is pure and safety-critical
        // (it decides whether a permission change is safe) → engine-grade. The `plan`
        // CLI is the IO entry point (coverage-excluded, smoke-tested).
        'src/operate/**/*.ts': {
          lines: 100,
          functions: 100,
          branches: 100,
          statements: 100,
        },
        // M6 privacy core — pseudonymize/serialize/restore are pure + privacy-critical → engine-grade.
        'src/ai-audit/**/*.ts': {
          lines: 100,
          functions: 100,
          branches: 100,
          statements: 100,
        },
        // Calibration by PROPERTY, not directory: `escapeHtml` is pure + security-critical
        // (the web layer's XSS defense) → engine-grade. The rest of src/web is decoration/IO
        // (contract-tested render/routes, smoke/E2E server) and rides the 80% global floor.
        'src/web/escape.ts': {
          lines: 100,
          functions: 100,
          branches: 100,
          statements: 100,
        },
      },
    },
  },
});
