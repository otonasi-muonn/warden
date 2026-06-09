import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright E2E config. Boots the real dashboard against the deterministic FIXTURE
 * data source (no token, no network) and drives it in a browser — exercising the
 * actual rendered pages, the danger-filter links, the visible-only drilldown, and the
 * intent-off degrade banner. The M2 deferral of E2E is collected here.
 */
const PORT = 8799;
const HOST = `127.0.0.1:${String(PORT)}`;
const isCI = process.env['CI'] !== undefined;

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  reporter: isCI ? [['line'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://${HOST}` },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'tsx src/web/main.ts',
    // Fixture mode → deterministic, secret-free; binds loopback-only like the live server.
    env: { WEB_FIXTURE: 'tests/fixtures/web', WEB_PORT: String(PORT) },
    url: `http://${HOST}/`,
    reuseExistingServer: !isCI,
    timeout: 30_000,
  },
});
