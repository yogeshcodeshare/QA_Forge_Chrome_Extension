import { test as base, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import * as path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
import lego from '../fixtures/lego-repo.json' with { type: 'json' };
import { fakeFetch, newState, type FakeState } from '../unit/fakeGitHub.ts';

/**
 * Loads the built extension (dist/) into Chromium and drives the side panel page.
 * api.github.com is answered by the in-memory fake, so no real account or network is used.
 */
type Fixtures = { context: BrowserContext; extId: string; gh: FakeState; panel: Page };

const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const dist = path.resolve(here, '../../dist');
    // CHROMIUM_PATH: use a specific Chromium build when the bundled one can't start on this machine.
    const ctx = await chromium.launchPersistentContext('', {
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
      args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    });
    await use(ctx);
    await ctx.close();
  },
  extId: async ({ context }, use) => {
    let [sw] = context.serviceWorkers();
    sw ??= await context.waitForEvent('serviceworker');
    await use(new URL(sw.url()).host);
  },
  gh: async ({ context }, use) => {
    const state = newState(lego as Record<string, string>);
    const f = fakeFetch(state);
    await context.route(/https:\/\/(api\.)?github\.com\/.*/, async (route) => {
      const req = route.request();
      const res = await f(req.url(), { method: req.method(), headers: await req.allHeaders(), body: req.postData() ?? undefined });
      await route.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() });
    });
    await use(state);
  },
  panel: async ({ context, extId, gh: _gh }, use) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 400, height: 800 }); // ≈ side panel width
    await page.goto(`chrome-extension://${extId}/sidepanel.html`);
    await use(page);
  },
});

async function connect(panel: Page, token: string): Promise<void> {
  await panel.getByRole('button', { name: 'Access token' }).click();
  await panel.getByLabel('Personal access token').fill(token);
  await panel.getByRole('button', { name: 'Connect', exact: true }).click();
}

test('rejects a bad token with a clear message', async ({ panel }) => {
  await expect(panel.getByRole('heading', { name: 'Welcome to QA Forge' })).toBeVisible();
  await connect(panel, 'definitely-not-a-valid-token-123');
  await expect(panel.getByRole('alert')).toContainText('That token did not work');
});

test('connect → add LEGO project → home stats → library → case detail', async ({ panel, gh }) => {
  await connect(panel, gh.token);

  await expect(panel.getByRole('heading', { name: 'Projects' })).toBeVisible();
  await panel.getByLabel('Repository').fill('https://github.com/tester/Lego_QA_Forge');
  await panel.getByRole('button', { name: 'Add project' }).click();

  // Home
  await expect(panel.getByRole('heading', { name: 'LEGO KSA' })).toBeVisible();
  const stat = panel.locator('.stat');
  await expect(stat).toContainText('10Test cases');
  await expect(stat).toContainText('9Automated');
  await expect(panel.getByText('1 manual case')).toBeVisible();
  await expect(panel.getByText('sanity', { exact: true })).toBeVisible();
  await panel.screenshot({ path: 'test-results/shots/home.png' });

  // Library, by page
  await panel.getByRole('button', { name: /Open library/ }).click();
  await expect(panel.getByRole('heading', { name: 'home (6)' })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'checkout (1)' })).toBeVisible();

  // Filter + search
  await panel.getByLabel('Search test cases').fill('sku');
  await expect(panel.getByText('1 of 10 cases')).toBeVisible();
  await panel.getByLabel('Search test cases').fill('');
  await panel.getByLabel('Automation filter').selectOption('manual');
  await expect(panel.getByRole('heading', { name: 'checkout (1)' })).toBeVisible();
  await expect(panel.getByRole('heading', { name: /home/ })).toHaveCount(0);
  await panel.getByLabel('Automation filter').selectOption('all');

  // By suite
  await panel.getByRole('button', { name: 'By suite' }).click();
  await expect(panel.getByRole('heading', { name: 'smoke (2)' })).toBeVisible();
  await expect(panel.getByText('10 of 10 cases')).toBeVisible(); // a case in several suites counts once
  await panel.screenshot({ path: 'test-results/shots/library.png' });

  // Detail
  await panel.getByRole('button', { name: 'By page' }).click();
  await panel.getByRole('button', { name: /TC-SEARCH-002 Search with SKU/ }).click();
  await expect(panel.getByRole('heading', { name: /TC-SEARCH-002/ })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'tests/search/search.spec.ts' })).toHaveAttribute('href', 'https://github.com/tester/Lego_QA_Forge/blob/HEAD/tests/search/search.spec.ts');
  await panel.screenshot({ path: 'test-results/shots/detail.png' });

  // Reopen the panel: session restores to Home without signing in again.
  await panel.reload();
  await expect(panel.getByRole('heading', { name: 'LEGO KSA' })).toBeVisible();
});

test('new project from template writes manifest and removes examples', async ({ panel, gh }) => {
  await connect(panel, gh.token);
  await panel.getByRole('button', { name: '+ New' }).click();
  await panel.getByLabel('Project name').fill('Acme Shop');
  await panel.getByLabel('Website URL').fill('https://staging.acme.test');
  await expect(panel.getByText('tester/acme-shop-tests')).toBeVisible();
  // Chrome's own "Allow access to staging.acme.test?" dialog is native UI that automation can't click.
  // Simulate the user pressing Allow, and record that the extension asked for exactly this site.
  await panel.evaluate(() => {
    const w = window as unknown as { __asked: unknown[] };
    w.__asked = [];
    chrome.permissions.request = (async (p: chrome.permissions.Permissions) => { w.__asked.push(p); return true; }) as typeof chrome.permissions.request;
  });
  await panel.getByRole('button', { name: 'Create project repo' }).click();

  await expect(panel.getByRole('heading', { name: 'Acme Shop' })).toBeVisible({ timeout: 20_000 });
  const repo = gh.repos['tester/acme-shop-tests'];
  expect(repo).toBeDefined();
  expect(Object.keys(repo.files).filter((p) => p.startsWith('examples/'))).toEqual([]);
  expect(JSON.parse(repo.files['qa-forge.project.json']).project.name).toBe('Acme Shop');
  expect(await panel.evaluate(() => (window as unknown as { __asked: unknown[] }).__asked)).toEqual([{ origins: ['https://staging.acme.test/*'] }]);
  await panel.screenshot({ path: 'test-results/shots/new-project.png' });
});
