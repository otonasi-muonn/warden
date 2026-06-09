import { expect, test } from '@playwright/test';

/**
 * Real-page E2E against the fixture data source (tests/fixtures/web). Asserts the
 * behaviours that pure contract tests cannot: navigation, the danger-filter links,
 * the visible-channels-only drilldown toggle, and the intent-off degrade banner —
 * on actually-rendered HTML in a browser.
 */

test('guild list links to the demo guilds', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'demo-guild' })).toBeVisible();
});

test('overview shows the anomaly report and danger-highlighted roles', async ({ page }) => {
  await page.goto('/guild/demo-guild');
  await expect(page.getByRole('heading', { name: '異常レポート' })).toBeVisible();
  await expect(page.getByText('AN-ESCALATION').first()).toBeVisible();
  await expect(page.locator('.danger-high').first()).toBeVisible();
});

test('danger=high filter narrows the role table (anomaly report stays)', async ({ page }) => {
  await page.goto('/guild/demo-guild');
  await page.getByRole('link', { name: 'HIGH のみ' }).click();
  await expect(page).toHaveURL(/danger=high/);
  await expect(page.locator('a[href$="/role/role-mod"]')).toBeVisible();
  await expect(page.locator('a[href$="/role/role-decor"]')).toHaveCount(0);
  await expect(page.getByText('AN-ESCALATION').first()).toBeVisible();
});

test('role page lists holders linking to their member pages', async ({ page }) => {
  await page.goto('/guild/demo-guild/role/role-mod');
  await expect(page.locator('a[href$="/member/user-alice"]')).toBeVisible();
});

test('member drilldown hides invisible channels by default; ?all=1 reveals them', async ({
  page,
}) => {
  await page.goto('/guild/demo-guild/member/user-carol');
  await expect(page.getByText('chan-general')).toBeVisible();
  await expect(page.getByText('chan-staff')).toHaveCount(0); // can't see it → hidden
  await page.getByRole('link', { name: /すべてのチャンネル/ }).click();
  await expect(page).toHaveURL(/all=1/);
  await expect(page.getByText('chan-staff')).toBeVisible();
});

test('degraded guild shows the intent-off banner (blank ≠ no anomalies)', async ({ page }) => {
  await page.goto('/guild/demo-degraded');
  await expect(page.getByText(/GUILD_MEMBERS/).first()).toBeVisible();
  await expect(page.getByText(/「異常なし」を意味しません/)).toBeVisible();
});

test('pages show human-readable names, not just ids (§2 readability)', async ({ page }) => {
  await page.goto('/guild/demo-guild');
  await expect(page.getByText('Moderator').first()).toBeVisible(); // role name, not just role-mod
  await page.goto('/guild/demo-guild/member/user-carol');
  await expect(page.getByText('Carol').first()).toBeVisible(); // member display name
  await expect(page.getByText('general').first()).toBeVisible(); // channel name
});

test('member drilldown surfaces command usability (overwrites + channel gating)', async ({
  page,
}) => {
  await page.goto('/guild/demo-guild/member/user-carol');
  await expect(page.getByRole('heading', { name: 'コマンド実行可否' })).toBeVisible();
  await expect(page.getByText('/everyone')).toBeVisible(); // dmp=null → usable
  await expect(page.getByText('一部の ch で可')).toBeVisible(); // /vote channel-gated
  await expect(page.getByText(/overwrite で拒否/).first()).toBeVisible(); // /mod-tools blocked despite default
});

test('unknown path returns 404', async ({ page }) => {
  const response = await page.goto('/no-such-page');
  expect(response?.status()).toBe(404);
});
