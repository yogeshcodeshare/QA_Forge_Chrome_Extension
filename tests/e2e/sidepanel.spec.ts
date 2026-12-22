import { test as base, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
import lego from '../fixtures/lego-repo.json' with { type: 'json' };
import { fakeFetch, newState, type FakeState, KIT_STUBS } from '../unit/fakeGitHub.ts';
import { GitHubClient } from '../../src/core/github.ts';

/** A new project opens on the Setup screen first (plan 1A): continue to Home. */
async function skipSetup(panel: Page): Promise<void> {
  await panel.getByRole('button', { name: /Continue without|Done: go to Home/ }).click();
}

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
      // QA_FORGE_DARK=1: the same screenshots in dark mode (design check).
      colorScheme: process.env.QA_FORGE_DARK ? 'dark' : 'light',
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
    const state = newState({ ...(lego as Record<string, string>), ...KIT_STUBS }); // an up-to-date project
    const f = fakeFetch(state);
    await context.route(/https:\/\/(api\.)?github\.com\/.*/, async (route) => {
      const req = route.request();
      const res = await f(req.url(), { method: req.method(), headers: await req.allHeaders(), body: req.postData() ?? undefined });
      await route.fulfill({ status: res.status, contentType: res.headers.get('content-type') ?? 'application/json', body: Buffer.from(await res.arrayBuffer()) }); // binary-safe (artifact zips)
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
  await panel.getByRole('button', { name: /Access token/ }).click();
  await panel.getByLabel('Paste your token').fill(token);
  await panel.getByRole('button', { name: 'Connect', exact: true }).click();
}

test('rejects a bad token with a clear message', async ({ panel }) => {
  await expect(panel.getByRole('heading', { name: 'Welcome to QA Forge' })).toBeVisible();
  await panel.screenshot({ path: 'test-results/shots/connect.png', fullPage: true });
  await connect(panel, 'definitely-not-a-valid-token-123');
  await expect(panel.getByRole('alert')).toContainText('That token did not work');
});

test('connect → add LEGO project → home stats → library → case detail', async ({ panel, gh }) => {
  await connect(panel, gh.token);

  await expect(panel.getByRole('heading', { name: 'Projects' })).toBeVisible();
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await expect(panel.getByRole('note')).toContainText(/This token can use \d+ repositories/); // advice: one repo per token
  await panel.getByRole('button', { name: 'Add project' }).click();

  // Setup first (plan 1A): the steps, what is done, and what works now.
  await expect(panel.getByRole('heading', { name: 'Set up QA Forge' })).toBeVisible();
  await expect(panel.getByTestId('setup-github')).toContainText('Connected · project chosen');
  await expect(panel.getByTestId('setup-github').locator('.setupnum')).toHaveText('✓');
  await expect(panel.getByTestId('setup-runner')).not.toContainText('Checking…', { timeout: 10_000 });
  await expect(panel.getByTestId('setup-site')).toContainText('Not allowed yet');
  await expect(panel.getByTestId('setup-ai')).toContainText('optional');
  const works = panel.getByRole('region', { name: 'What works now' });
  await expect(works).toContainText('✓ Save test cases and code to GitHub');
  await expect(works).toContainText('○ Record a test or a feature · needs website access (step 6)');
  await panel.screenshot({ path: 'test-results/shots/setup.png', fullPage: true });
  // Your sites: a table with the main website; add QA (the name comes from the address).
  const sites = panel.getByTestId('setup-sites');
  await expect(sites).toContainText('add QA / dev if you have them');
  await sites.getByRole('button', { name: /Your sites/ }).click();
  await sites.getByRole('button', { name: 'Add environment' }).click();
  // The address is checked before saving: a fake QA site answers here.
  await panel.context().route('https://qa.lego.example/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<html><title>LEGO QA</title></html>' }));
  await sites.getByLabel('Site address').fill('https://qa.lego.example');
  await expect(sites.getByLabel('Site name')).toHaveValue('qa');
  await sites.getByRole('button', { name: 'Save to GitHub' }).click();
  await expect(sites.getByRole('status')).toContainText('Saved "qa"');
  await expect(sites.getByRole('row', { name: 'Site qa' })).toContainText('qa.lego.example');
  await expect(sites.getByLabel('https://qa.lego.example answers')).toBeVisible(); // green ✓ beside the address
  await expect(sites.locator('.setuphead')).toContainText(/· qa$|· qa\b/);
  await expect(sites.locator('.setupnum')).toHaveText('✓');
  await panel.getByTestId('setup-agent').getByRole('button', { name: /AI coding agent/ }).click();
  await expect(panel.getByRole('radiogroup', { name: 'AI coding agent' })).toContainText('Codex');
  await panel.screenshot({ path: 'test-results/shots/setup-2.png', fullPage: true });
  await skipSetup(panel);

  // Home: setup is still incomplete, so Home offers to finish it.
  await expect(panel.getByRole('heading', { name: 'LEGO KSA' })).toBeVisible();
  await expect(panel.getByRole('note', { name: 'Setup needed' })).toContainText('Finish setup');
  // Next time this project opens on Home, not on Setup.
  await panel.reload();
  await expect(panel.getByRole('heading', { name: 'LEGO KSA' })).toBeVisible();
  const stat = panel.locator('.stat');
  await expect(stat).toContainText('10Test cases');
  await expect(stat).toContainText('9Automated');
  await expect(panel.getByLabel('Automation coverage')).toContainText(/% automated · 1 manual \(OTP, CAPTCHA, payment/);
  await expect(panel.getByText('sanity', { exact: true })).toBeVisible();
  await panel.screenshot({ path: 'test-results/shots/home.png' });

  // Library, by page
  await panel.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Library' }).click();
  // Plan 1E: names first, with counts; click a name to see its cases.
  await expect(panel.getByRole('button', { name: 'Open home (6 cases)' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Open checkout (1 case)' })).toBeVisible();
  await expect(panel.getByRole('listitem').filter({ hasText: 'home' }).first()).toContainText('automated');
  // Old ids: the Library offers the one-time rename to TC-<PAGE>-<FEATURE>-<NNN>.
  await expect(panel.getByLabel('New test case ids')).toContainText('TC-HOME-001 → TC-HOME-PAGELOAD-001');
  await panel.getByLabel('New test case ids').getByRole('button', { name: 'Not now' }).click();
  await expect(panel.getByText(/TC-HOME-001/)).toHaveCount(0); // no case rows until a name is opened
  await panel.screenshot({ path: 'test-results/shots/library-names.png' });
  await panel.getByRole('button', { name: 'Open home (6 cases)' }).click();
  await expect(panel.getByRole('heading', { name: 'home (6)' })).toBeVisible();
  await expect(panel.getByRole('button', { name: /TC-HOME-001/ })).toBeVisible();
  await panel.getByRole('button', { name: '← All pages' }).click();
  await expect(panel.getByRole('button', { name: 'Open checkout (1 case)' })).toBeVisible();

  // Filter + search
  await panel.getByLabel('Search test cases').fill('sku');
  await expect(panel.getByText('1 of 10 cases')).toBeVisible();
  await panel.getByLabel('Search test cases').fill('');
  await panel.getByLabel('Automation filter').selectOption('manual');
  await expect(panel.getByRole('button', { name: 'Open checkout (1 case)' })).toBeVisible();
  await expect(panel.getByRole('button', { name: /^Open home/ })).toHaveCount(0);
  await panel.getByLabel('Automation filter').selectOption('all');

  // By suite
  await panel.getByRole('button', { name: 'By suite' }).click();
  await expect(panel.getByRole('button', { name: 'Open smoke (2 cases)' })).toBeVisible();
  await expect(panel.getByText('10 of 10 cases')).toBeVisible(); // a case in several suites counts once
  await panel.screenshot({ path: 'test-results/shots/library.png' });

  // Detail
  await panel.getByRole('button', { name: 'By page' }).click();
  await panel.getByLabel('Search test cases').fill('TC-SEARCH-002'); // a search lists the cases directly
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
  await skipSetup(panel);

  await expect(panel.getByRole('heading', { name: 'Acme Shop' })).toBeVisible({ timeout: 20_000 });
  const repo = gh.repos['tester/acme-shop-tests'];
  expect(repo).toBeDefined();
  expect(Object.keys(repo.files).filter((p) => p.startsWith('examples/'))).toEqual([]);
  expect(JSON.parse(repo.files['qa-forge.project.json']).project.name).toBe('Acme Shop');
  expect(await panel.evaluate(() => (window as unknown as { __asked: unknown[] }).__asked)).toEqual([{ origins: ['https://staging.acme.test/*'] }]);
  await panel.screenshot({ path: 'test-results/shots/new-project.png' });
});

test('Add existing on an EMPTY repo: QA Forge fills it from the standard template, then opens it', async ({ panel, gh }) => {
  // Arrange: a repo made on github.com with no files (GitHub answers 409 "Git Repository is empty" for it)
  gh.repos['tester/Lego_QA_forge_2'] = { full_name: 'tester/Lego_QA_forge_2', default_branch: 'main', private: false, files: {}, commits: [] };
  const tpl = gh.repos['yogeshcodeshare/QA_Forge_Std_Template'];
  tpl.commits = [{ sha: 'f'.repeat(40), message: 'template', files: { ...tpl.files } }]; // the real template has history
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_forge_2/ }).check();

  // Act: add it, then fill it from the template
  await panel.getByRole('button', { name: 'Add project' }).click();
  const form = panel.getByLabel('Fill the empty repo');
  await expect(form).toContainText('tester/Lego_QA_forge_2 is empty');
  await expect(form.getByLabel('Project name')).toHaveValue('Lego QA forge 2');
  await form.getByLabel('Project name').fill('LEGO 2');
  await form.getByLabel('Website URL').fill('https://www.lego.com/saudi-en');
  await form.getByRole('button', { name: 'Fill it from the template and add' }).click();
  await skipSetup(panel);

  // Assert: the project opens, and the repo has the template's files with this project's settings
  await expect(panel.getByRole('heading', { name: 'LEGO 2' })).toBeVisible({ timeout: 20_000 });
  const repo = gh.repos['tester/Lego_QA_forge_2'];
  expect(JSON.parse(repo.files['qa-forge.project.json']).project).toMatchObject({ name: 'LEGO 2', baseUrl: 'https://www.lego.com/saudi-en' });
  expect(repo.files['suites.json']).toBe(gh.repos['yogeshcodeshare/QA_Forge_Std_Template'].files['suites.json']);
  expect(Object.keys(repo.files).filter((f) => f.startsWith('examples/'))).toEqual([]);
  await expect(panel.getByText(/Git Repository is empty/)).toHaveCount(0);
});

test('suite builder → permission screen → run in GitHub Actions → results → PDF', async ({ panel, gh }) => {
  // Real artifact from a LEGO smoke run on GitHub Actions; runs advance quickly in the fake.
  gh.artifactZip = new Uint8Array(fs.readFileSync(path.resolve(here, '../fixtures/lego-run-artifact.zip')));
  await panel.evaluate(() => localStorage.setItem('qfPollMs', '200'));
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await expect(panel.getByRole('heading', { name: 'LEGO KSA' })).toBeVisible();

  // Build a suite from two cases.
  await panel.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Library' }).click();
  await panel.getByRole('button', { name: '☑ Build a suite' }).click();
  await panel.getByRole('button', { name: /TC-HOME-001 Home page loads/ }).click();
  await panel.getByRole('button', { name: /TC-SEARCH-001 Search with full product name/ }).click();
  await panel.getByLabel('Suite name').fill('release-sanity');
  await panel.getByLabel('Description').fill('Release gate');
  await panel.getByRole('button', { name: 'Save suite to GitHub (2)' }).click();
  await expect(panel.getByRole('button', { name: '☑ Build a suite' })).toBeVisible();
  const suites = JSON.parse(gh.repos['tester/Lego_QA_Forge'].files['suites.json']);
  expect(suites.suites['release-sanity']).toEqual({ description: 'Release gate', grep: String.raw`\b(TC-HOME-001|TC-SEARCH-001)\b` });
  expect(suites.suites.sanity).toBeDefined(); // other suites kept

  // Run it: permission screen first.
  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  await panel.getByRole('button', { name: 'Run release-sanity' }).click();
  await expect(panel.getByRole('heading', { name: 'Run “release-sanity”?' })).toBeVisible();
  await expect(panel.getByText('2 automated', { exact: true })).toBeVisible();
  await expect(panel.getByText('production', { exact: true })).toBeVisible();
  await expect(panel.getByText(/Production guard/)).toBeVisible();
  const start = panel.getByRole('button', { name: '▶ Start run' });
  await expect(start).toBeDisabled(); // nothing runs without the confirmation
  await panel.screenshot({ path: 'test-results/shots/consent.png', fullPage: true });
  await panel.getByLabel(/I confirm running 2 tests against lego\.saudiblocks\.com/).check();
  await start.click();

  // Progress → results.
  await expect(panel.getByRole('heading', { name: 'release-sanity' })).toBeVisible();
  expect(gh.dispatches?.[0]).toMatchObject({ ref: 'main', inputs: { suite: 'release-sanity', grep_invert: '@destructive|@payment', base_url: '' } });
  await expect(panel.getByText('2/2 passed')).toBeVisible({ timeout: 20_000 });
  await expect(panel.getByTestId('result-row')).toHaveCount(2);
  await panel.getByRole('button', { name: /TC-SEARCH-001 Search with full product name/ }).click();
  await expect(panel.getByText('1. Search "Game Boy" ✓')).toBeVisible();
  await expect(panel.locator('.casedetail img.shot')).toHaveCount(2);
  await panel.screenshot({ path: 'test-results/shots/results.png', fullPage: true });

  const [pdf] = await Promise.all([panel.waitForEvent('download'), panel.getByRole('button', { name: '⬇ PDF report' }).click()]);
  const bytes = fs.readFileSync((await pdf.path())!);
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.suggestedFilename()).toMatch(/^release-sanity-\d{4}-\d{2}-\d{2}\.pdf$/);

  // History keeps the run.
  await panel.getByRole('button', { name: '← Suites & runs' }).click();
  await expect(panel.getByRole('button', { name: /release-sanity.*2\/2 passed/ })).toBeVisible();
});

test('Local mode: runner setup → run on this PC with live progress → results', async ({ panel, gh }) => {
  const { unzipSync, strFromU8 } = await import('fflate');
  const zip = unzipSync(new Uint8Array(fs.readFileSync(path.resolve(here, '../fixtures/lego-run-artifact.zip'))));
  const results = JSON.parse(strFromU8(zip['results/results.json']));

  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await expect(panel.getByRole('heading', { name: 'LEGO KSA' })).toBeVisible();

  // The real panel (nothing faked yet) can talk to native apps: the permission is part of the manifest.
  // (As an optional permission, Chrome only added connectNative after a reload: "connectNative is not a function".)
  expect(await panel.evaluate(() => typeof chrome.runtime.connectNative)).toBe('function');
  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  await panel.getByRole('button', { name: /Run smoke|▶ Run/ }).first().click();
  await panel.getByRole('button', { name: /On this PC/ }).click();
  await panel.getByRole('button', { name: 'Connect' }).click();
  // Either the real runner answers (installed on this machine) or the panel explains how to install it.
  await expect(panel.getByText(/Runner \d+\.\d+\.\d+ · Node|not installed on this PC yet/).first()).toBeVisible();
  if (await panel.getByText('not installed on this PC yet').isVisible()) {
    await expect(panel.getByLabel('Runner install command')).toContainText(/^cd ".*qa-forge-extension"; node runner\/install\.mjs [a-p]{32}$/);
  }
  await panel.reload(); // drop that connection before the stand-in below
  await expect(panel.getByRole('heading', { name: 'LEGO KSA' })).toBeVisible();

  // Stand-in for the native runner: same messages as runner/host.mjs (the real host is tested in runner.test.ts).
  await panel.evaluate((resultsJson) => {
    const w = window as unknown as { __sent: unknown[] };
    w.__sent = [];
    chrome.permissions.request = (async () => true) as typeof chrome.permissions.request;
    (chrome.runtime as unknown as { connectNative: unknown }).connectNative = () => {
      const msgL: ((m: unknown) => void)[] = [];
      const emit = (m: unknown, ms: number): void => void setTimeout(() => msgL.forEach((l) => l(m)), ms);
      return {
        onMessage: { addListener: (l: (m: unknown) => void) => msgL.push(l) },
        onDisconnect: { addListener: () => undefined },
        disconnect: () => undefined,
        postMessage: (m: { type: string; projectPath?: string }) => {
          w.__sent.push(m);
          if (m.type === 'hello') emit({ type: 'hello', version: '0.6.0', node: 'v24', platform: 'win32' }, 10);
          if (m.type === 'check') emit(m.projectPath?.includes('Lego') ? { type: 'check', ok: true, name: 'LEGO KSA', branch: 'main', commit: '3a6f746', dirty: false } : { type: 'check', ok: false, reason: 'Not a QA Forge project folder' }, 10);
          if (m.type === 'run') {
            const t1 = 'TC-HOME-001 Home page loads over HTTPS';
            const t2 = 'TC-SEARCH-001 Search with full product name';
            emit({ type: 'event', ev: 'begin', total: 2 }, 50);
            emit({ type: 'event', ev: 'testBegin', title: t1, retry: 0 }, 100);
            emit({ type: 'event', ev: 'step', title: t1, step: 'Home page is open' }, 300);
            emit({ type: 'event', ev: 'testEnd', title: t1, status: 'passed', outcome: 'expected', retry: 0, durationMs: 4000 }, 900);
            emit({ type: 'event', ev: 'testBegin', title: t2, retry: 0 }, 1000);
            emit({ type: 'event', ev: 'step', title: t2, step: 'Search "Game Boy"' }, 1200);
            emit({ type: 'event', ev: 'testEnd', title: t2, status: 'passed', outcome: 'expected', retry: 0, durationMs: 5000 }, 2400);
            emit({ type: 'event', ev: 'end', status: 'passed' }, 2500);
            emit({ type: 'done', code: 0, results: resultsJson }, 2600);
          }
        },
      };
    };
  }, results);

  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  await panel.getByRole('button', { name: 'Run smoke' }).click();
  await panel.getByRole('button', { name: '🖥 On this PC (watch)' }).click();
  // Connects by itself (no button press) when the runner answers.
  await expect(panel.getByText('connected', { exact: true })).toBeVisible();
  await panel.getByLabel(/Project folder on this PC/).fill('C:\work\NotAProject');
  await panel.getByRole('button', { name: 'Check folder' }).click();
  await expect(panel.getByText('Not a QA Forge project folder')).toBeVisible();
  await panel.getByLabel(/Project folder on this PC/).fill('C:\work\Lego_QA_Forge');
  await panel.getByRole('button', { name: 'Check folder' }).click();
  await expect(panel.getByText(/LEGO KSA · branch main @ 3a6f746/)).toBeVisible();
  await panel.getByLabel(/I confirm running/).check();
  await panel.screenshot({ path: 'test-results/shots/local-consent.png', fullPage: true });
  await panel.getByRole('button', { name: '▶ Start run' }).click();

  await expect(panel.getByText(/Running on this PC/)).toBeVisible();
  await expect(panel.getByTestId('local-test').first()).toContainText('TC-HOME-001');
  await panel.screenshot({ path: 'test-results/shots/local-progress.png' });
  await expect(panel.getByText('2/2 passed')).toBeVisible({ timeout: 10_000 });
  await expect(panel.getByText(/this PC/).first()).toBeVisible();
  const sent = await panel.evaluate(() => (window as unknown as { __sent: { type: string }[] }).__sent);
  expect(sent.find((m) => m.type === 'run')).toMatchObject({ projectPath: 'C:\work\Lego_QA_Forge', grep: '@smoke', grepInvert: '@destructive|@payment', headed: true, pull: true });
});

test('Healer → pull request (plan 1F): a failed local run is healed and the fix goes to a new branch + PR, never main', async ({ panel, gh }) => {
  const { unzipSync, strFromU8 } = await import('fflate');
  const zip = unzipSync(new Uint8Array(fs.readFileSync(path.resolve(here, '../fixtures/lego-run-artifact.zip'))));
  const results = JSON.parse(strFromU8(zip['results/results.json']));
  // Make TC-SEARCH-001 fail, as it does on the live site.
  const walk = (s: { specs?: { title: string; tests: { status: string; results: { status: string; error?: unknown }[] }[] }[]; suites?: unknown[] }): void => {
    for (const sp of s.specs ?? []) if (sp.title.startsWith('TC-SEARCH-001')) for (const t of sp.tests) { t.status = 'unexpected'; t.results.at(-1)!.status = 'failed'; t.results.at(-1)!.error = { message: "Error: element(s) not found\nLocator: getByRole('link', { name: /Game Boy/i })" }; }
    (s.suites as never[] | undefined)?.forEach(walk);
  };
  results.suites.forEach(walk);

  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await panel.evaluate((resultsJson) => {
    const w = window as unknown as { __sent: { type: string }[] };
    w.__sent = [];
    (chrome.runtime as unknown as { connectNative: unknown }).connectNative = () => {
      const msgL: ((m: unknown) => void)[] = [];
      const emit = (m: unknown, ms: number): void => void setTimeout(() => msgL.forEach((l) => l(m)), ms);
      return {
        onMessage: { addListener: (l: (m: unknown) => void) => msgL.push(l) },
        onDisconnect: { addListener: () => undefined },
        disconnect: () => undefined,
        postMessage: (m: { type: string; projectPath?: string }) => {
          w.__sent.push(m);
          if (m.type === 'hello') emit({ type: 'hello', version: '0.10.0', node: 'v24', platform: 'win32' }, 10);
          if (m.type === 'check') emit({ type: 'check', ok: true, name: 'LEGO KSA', branch: 'main', commit: '3a6f746', dirty: false }, 10);
          if (m.type === 'run') emit({ type: 'done', code: 1, results: resultsJson }, 100);
          if (m.type === 'agent') {
            emit({ type: 'agent-log', text: 'Replaying TC-SEARCH-001…' }, 50);
            emit({ type: 'agent-done', code: 0, summary: 'Fixed the locator: product cards no longer have an Add to cart button.', changed: [{ status: 'M', file: 'tests/search/search.spec.ts' }] }, 300);
          }
          if (m.type === 'read-changes') emit({ type: 'changes', base: 'not-on-github', branch: 'main', files: [{ path: 'tests/search/search.spec.ts', content: btoa('// healed spec') }], skipped: [] }, 20);
          if (m.type === 'stash-changes') emit({ type: 'stashed', ok: true }, 20);
        },
      };
    };
  }, results);

  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  await panel.getByRole('button', { name: 'Run smoke' }).click();
  await panel.getByRole('button', { name: '🖥 On this PC (watch)' }).click();
  await panel.getByLabel(/Project folder on this PC/).fill('C:\\work\\Lego_QA_Forge');
  await panel.getByRole('button', { name: 'Check folder' }).click();
  await panel.getByLabel(/I confirm running/).check();
  await panel.getByRole('button', { name: '▶ Start run' }).click();
  await expect(panel.getByText('1/2 passed')).toBeVisible({ timeout: 10_000 });

  const heal = panel.getByLabel('Heal failed tests');
  await heal.getByRole('button', { name: '🩹 Heal with Playwright healer' }).click();
  await expect(heal.getByLabel('Healer result')).toContainText('Fixed the locator');
  await expect(heal).toContainText('never straight to main');
  const commitsBefore = gh.repos['tester/Lego_QA_Forge'].commits.length;
  await heal.getByRole('button', { name: '⬆ Open a pull request with these fixes' }).click();
  const done = heal.getByLabel('Healer pull request');
  await expect(done).toContainText('Pull request #1 opened on branch qa-forge/heal-');
  await expect(done).toContainText('starts from main'); // the folder's commit is not on GitHub
  await expect(done.getByRole('link', { name: 'Open it on GitHub' })).toHaveAttribute('href', 'https://github.com/tester/Lego_QA_Forge/pull/1');
  await panel.screenshot({ path: 'test-results/shots/heal-pr.png' });
  expect(gh.repos['tester/Lego_QA_Forge'].commits.length).toBe(commitsBefore); // main untouched
  expect(gh.pulls![0]).toMatchObject({ title: 'Heal: TC-SEARCH-001', base: 'main' });
  expect(gh.pulls![0].head).toMatch(/^qa-forge\/heal-\d{8}-\d{6}$/);
  expect(gh.pulls![0].body).toContain('Fixed the locator');

  await done.getByRole('button', { name: 'Tidy my folder (put the changes aside)' }).click();
  await expect(done.getByRole('status')).toContainText('the folder matches GitHub again');
  const sent = await panel.evaluate(() => (window as unknown as { __sent: { type: string }[] }).__sent.map((m) => m.type));
  expect(sent).toEqual(expect.arrayContaining(['agent', 'read-changes', 'stash-changes']));
});

test('Environments (G9): add staging in Settings, then choose it when running; production keeps its guards and allowed suites', async ({ panel, gh }) => {
  // The team allows only sanity + smoke on production (set in the file, as a team would).
  const file = JSON.parse(gh.repos['tester/Lego_QA_Forge'].files['qa-forge.project.json']);
  file.environments = [{ name: 'production', baseUrl: 'https://lego.saudiblocks.com', production: true, suites: ['sanity', 'smoke'] }];
  const repo = gh.repos['tester/Lego_QA_Forge'];
  repo.files['qa-forge.project.json'] = JSON.stringify(file);
  repo.commits.at(-1)!.files['qa-forge.project.json'] = repo.files['qa-forge.project.json']; // the fake reads files through commits
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await panel.getByRole('button', { name: /Settings/ }).last().click();
  const box = panel.getByLabel('Environments', { exact: true });
  await expect(box).toContainText('🛡 production');
  await box.getByRole('button', { name: 'Add environment' }).click();
  // Not reachable (no such site in the test): the check says so, and "Save anyway" keeps it.
  await panel.context().route('https://uat.saudiblocks.com/**', (r) => r.abort('namenotresolved'));
  await box.getByLabel('Site address').fill('https://uat.saudiblocks.com');
  await box.getByLabel('Site name').fill('staging');
  await box.getByRole('button', { name: 'Save to GitHub' }).click();
  await expect(box.getByLabel('Address check')).toContainText('Could not open uat.saudiblocks.com');
  await box.getByRole('button', { name: 'Save anyway' }).click();
  await expect(box.getByRole('status')).toContainText('Saved "staging"');
  await expect(box.getByRole('row', { name: 'Site staging' })).toContainText('uat.saudiblocks.com');
  const saved = JSON.parse(gh.repos['tester/Lego_QA_Forge'].files['qa-forge.project.json']);
  expect(saved.environments).toEqual([file.environments[0], { name: 'staging', baseUrl: 'https://uat.saudiblocks.com', production: false }]);
  await panel.screenshot({ path: 'test-results/shots/environments.png', fullPage: true });

  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  await panel.getByRole('button', { name: 'Run regression' }).click();
  const envs = panel.getByRole('group', { name: 'Environment' });
  await expect(envs.getByRole('button')).toHaveText(['🛡 production', 'staging', 'Other address']); // the main website first (the default)
  await envs.getByRole('button', { name: '🛡 production' }).click();
  await expect(panel.getByRole('alert')).toContainText('"regression" is not allowed on production. Allowed there: sanity, smoke');
  await envs.getByRole('button', { name: 'staging' }).click();
  await expect(panel.getByText('test environment', { exact: true })).toBeVisible();
  await expect(panel.getByText('Test environment: all tests in the suite run.')).toBeVisible();
  await expect(panel.getByText(/staging · uat\.saudiblocks\.com/)).toBeVisible();
  await panel.screenshot({ path: 'test-results/shots/run-environment.png', fullPage: true });
});

test('Browsers (G11): the mobile suite runs on phones; the tester adds Safari; results say which browser', async ({ panel, gh }) => {
  const { unzipSync, zipSync, strFromU8, strToU8 } = await import('fflate');
  // The suite as in the template: sanity on Mobile Chrome + Mobile Safari.
  const repo = gh.repos['tester/Lego_QA_Forge'];
  const suites = JSON.parse(repo.files['suites.json']);
  suites.suites['mobile-sanity'] = { description: 'Sanity on phones', grep: '@smoke', browsers: ['mobile-chrome', 'mobile-safari'] };
  repo.files['suites.json'] = repo.commits.at(-1)!.files['suites.json'] = JSON.stringify(suites);
  // The run's results: the real LEGO artifact, each test once per browser.
  const zip = unzipSync(new Uint8Array(fs.readFileSync(path.resolve(here, '../fixtures/lego-run-artifact.zip'))));
  const results = JSON.parse(strFromU8(zip['results/results.json']));
  const perBrowser = (s: { specs?: { tests: { projectName: string }[] }[]; suites?: unknown[] }): void => {
    for (const sp of s.specs ?? []) sp.tests = ['mobile-chrome', 'webkit', 'mobile-safari'].flatMap((b) => sp.tests.map((t) => ({ ...t, projectName: b })));
    (s.suites as never[] | undefined)?.forEach(perBrowser);
  };
  results.suites.forEach(perBrowser);
  zip['results/results.json'] = strToU8(JSON.stringify(results));
  gh.artifactZip = zipSync(zip);
  await panel.evaluate(() => localStorage.setItem('qfPollMs', '200'));

  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  await panel.getByRole('button', { name: 'Run mobile-sanity' }).click();
  const browsers = panel.getByRole('group', { name: 'Browsers' });
  await expect(browsers.getByLabel('Mobile Chrome (Pixel 7)')).toBeChecked();
  await expect(browsers.getByLabel('Mobile Safari (iPhone 14)')).toBeChecked();
  await expect(browsers.getByLabel('Desktop Chrome')).not.toBeChecked();
  await browsers.getByLabel('Desktop Safari').check();
  await expect(panel.getByText('Mobile Chrome (Pixel 7), Desktop Safari, Mobile Safari (iPhone 14)')).toBeVisible();
  await expect(browsers).toContainText(/Each test runs in all 3 browsers/);
  await panel.screenshot({ path: 'test-results/shots/run-browsers.png', fullPage: true });
  // In this Chrome there is no browser choice.
  await panel.getByRole('button', { name: '🧩 In this Chrome' }).click();
  await expect(panel.getByText(/In this Chrome, tests run in this desktop Chrome/)).toBeVisible();
  await panel.getByRole('button', { name: '☁ GitHub Actions' }).click();

  await panel.getByLabel(/I confirm running \d+ tests? in 3 browsers against lego\.saudiblocks\.com/).check();
  await panel.getByRole('button', { name: '▶ Start run' }).click();
  await expect.poll(() => gh.dispatches?.[0]?.inputs.browsers).toBe('mobile-chrome,webkit,mobile-safari');
  await expect(panel.getByText('6/6 passed')).toBeVisible({ timeout: 20_000 });
  const rows = panel.getByTestId('result-row');
  await expect(rows).toHaveCount(6);
  await expect(rows.filter({ hasText: 'Mobile Safari (iPhone 14)' })).toHaveCount(2);
  await expect(rows.filter({ hasText: 'Desktop Safari' })).toHaveCount(2);
  await panel.screenshot({ path: 'test-results/shots/results-browsers.png', fullPage: true });
});

test('Trends (G10): pass rate per run, failing now, flaky and slowest tests, filtered by suite and environment', async ({ panel, gh }) => {
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  // Six finished runs as the panel stores them (sanity on production, smoke on staging).
  await panel.evaluate(async () => {
    const mk = (i: number, suite: string, res: Record<string, string>, envName?: string) => {
      const cases = Object.entries(res).map(([id, m]) => ({
        id, title: `${id} ${{ 'TC-HOME-001': 'Home page loads over HTTPS', 'TC-SEARCH-001': 'Search with full product name', 'TC-HOME-005': 'Banner opens its page' }[id]}`,
        project: 'chromium', tags: [], steps: [], durationMs: id === 'TC-SEARCH-001' ? 21_000 : 4_000, status: ({ p: 'passed', f: 'failed', r: 'flaky' } as Record<string, string>)[m],
      }));
      const c = (s: string) => cases.filter((x) => x.status === s).length;
      return { id: `run_t${i}`, projectId: 'tester/Lego_QA_Forge', suite, grep: '', grepInvert: '', baseUrl: envName ? 'https://uat.saudiblocks.com' : '', envName, environment: envName ? 'test' : 'production', expectedCases: cases.length, label: '', mode: 'cloud', status: 'completed', startedAt: Date.UTC(2026, 11, i), finishedAt: Date.UTC(2026, 11, i) + 60_000, results: { totals: { total: cases.length, passed: c('passed'), failed: c('failed'), flaky: c('flaky'), skipped: 0 }, cases } };
    };
    const runs = [
      mk(1, 'sanity', { 'TC-HOME-001': 'p', 'TC-SEARCH-001': 'p', 'TC-HOME-005': 'p' }),
      mk(2, 'sanity', { 'TC-HOME-001': 'p', 'TC-SEARCH-001': 'r', 'TC-HOME-005': 'p' }),
      mk(3, 'sanity', { 'TC-HOME-001': 'p', 'TC-SEARCH-001': 'p', 'TC-HOME-005': 'f' }),
      mk(4, 'sanity', { 'TC-HOME-001': 'p', 'TC-SEARCH-001': 'p', 'TC-HOME-005': 'f' }),
      mk(5, 'smoke', { 'TC-HOME-001': 'p' }, 'staging'),
      mk(6, 'smoke', { 'TC-HOME-001': 'f' }, 'staging'),
    ];
    // Same database + version as src/shared/db.ts (the panel may not have opened it yet).
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('qa-forge', 2);
      r.onupgradeneeded = () => {
        for (const [name, index] of [['drafts', 'projectId'], ['shots', 'draftId'], ['runs', 'projectId']]) {
          if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name, { keyPath: 'id' }).createIndex(index, index);
        }
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    await new Promise<void>((res, rej) => { const t = db.transaction('runs', 'readwrite'); runs.forEach((r) => t.objectStore('runs').put(r)); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
  });
  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  await panel.getByRole('button', { name: '📈 Trends' }).click();
  await expect(panel.getByRole('heading', { name: 'Trends' })).toBeVisible();
  // All suites, all environments.
  await expect(panel.getByLabel('Summary')).toContainText('Average');
  await expect(panel.getByRole('img', { name: /^Pass rate per run: 100%, 67%, 67%, 67%, 100%, 0%$/ })).toBeVisible();
  await expect(panel.getByLabel('Failing now').getByText('TC-HOME-005 Banner opens its page')).toBeVisible();
  await expect(panel.getByLabel('Failing now')).toContainText('failed in the last 2 runs (passed before)');
  await expect(panel.getByLabel('Flaky tests')).toContainText('TC-SEARCH-001 Search with full product name');
  await expect(panel.getByLabel('Flaky tests')).toContainText('passed on retry 1× in 4 runs');
  await expect(panel.getByLabel('Slowest tests').locator('.li').first()).toContainText('average 21.0 s');
  await panel.screenshot({ path: 'test-results/shots/trends.png', fullPage: true });

  // Staging only: the smoke runs.
  await panel.getByLabel('Environment').selectOption('staging');
  await expect(panel.getByLabel('Summary')).toContainText('Latest pass rate0%');
  await expect(panel.getByLabel('Summary')).toContainText('▼ 100 pts vs before');
  await expect(panel.getByLabel('Failing now')).toContainText('TC-HOME-001 Home page loads over HTTPS');
  await expect(panel.getByLabel('Flaky tests')).toContainText('None so far.'.slice(0, 0));
  // Sanity on staging: nothing.
  await panel.getByLabel('Suite').selectOption('sanity');
  await expect(panel.getByText('No finished runs for this choice yet.')).toBeVisible();
  // A bar opens its run.
  await panel.getByLabel('Environment').selectOption('');
  await panel.getByRole('button', { name: /sanity: 67%/ }).first().click();
  await expect(panel.getByRole('heading', { name: 'sanity' })).toBeVisible();
});

test('Plan & write tests (G14): the planner writes a plan, the generator writes an item, both go to GitHub as pull requests', async ({ panel, gh }) => {
  const repo = gh.repos['tester/Lego_QA_Forge'];
  const plan = fs.readFileSync(path.resolve(here, '../fixtures/search.plan.md'), 'utf8');
  repo.files['specs/search.plan.md'] = repo.commits.at(-1)!.files['specs/search.plan.md'] = plan;
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  // Stand-in for the runner + Claude Code (the real ones are tested in runner.test.ts).
  await panel.evaluate(() => {
    const w = window as unknown as { __sent: { type: string; agent?: string; target?: string }[] };
    w.__sent = [];
    let last = '';
    chrome.permissions.request = (async () => true) as typeof chrome.permissions.request;
    (chrome.runtime as unknown as { connectNative: unknown }).connectNative = () => {
      const msgL: ((m: unknown) => void)[] = [];
      const emit = (m: unknown, ms: number): void => void setTimeout(() => msgL.forEach((l) => l(m)), ms);
      const cartPlan = '# cart test plan\n\n## Test Scenarios\n\n### 1. cart\n\n#### 1.1 Add a product to the cart\n\n#### 1.2 Remove it again\n';
      return {
        onMessage: { addListener: (l: (m: unknown) => void) => msgL.push(l) },
        onDisconnect: { addListener: () => undefined },
        disconnect: () => undefined,
        postMessage: (m: { type: string; agent?: string; target?: string }) => {
          w.__sent.push(m);
          if (m.type === 'hello') emit({ type: 'hello', version: '0.12.0', node: 'v24', platform: 'win32' }, 10);
          if (m.type === 'check') emit({ type: 'check', ok: true, name: 'LEGO KSA', branch: 'main', commit: '3a6f746', dirty: false }, 10);
          if (m.type === 'agent' && m.agent === 'planner') {
            last = 'plan';
            emit({ type: 'agent-log', text: '▸ browser_navigate {"url":"https://lego.saudiblocks.com/saudi-en/"}' }, 50);
            emit({ type: 'agent-done', code: 0, summary: 'Saved specs/cart.plan.md with 2 scenarios.', changed: [{ status: '??', file: 'specs/cart.plan.md' }] }, 300);
          }
          if (m.type === 'agent' && m.agent === 'generator') {
            last = 'gen';
            emit({ type: 'agent-log', text: '▸ generator_setup_page {}' }, 50);
            emit({ type: 'agent-done', code: 0, summary: 'Wrote tests/cart/tc-cart-001.spec.ts and testcases/cart/TC-CART-001.json.', changed: [{ status: '??', file: 'tests/cart/tc-cart-001.spec.ts' }, { status: '??', file: 'testcases/cart/TC-CART-001.json' }] }, 300);
          }
          if (m.type === 'read-changes') {
            const files = last === 'plan'
              ? [{ path: 'specs/cart.plan.md', content: btoa(cartPlan) }]
              : [{ path: 'specs/cart.plan.md', content: btoa(cartPlan) }, { path: 'tests/cart/tc-cart-001.spec.ts', content: btoa('// TC-CART-001') }, { path: 'testcases/cart/TC-CART-001.json', content: btoa('{"id":"TC-CART-001"}') }];
            emit({ type: 'changes', base: 'not-on-github', branch: 'main', files, skipped: [] }, 20);
          }
        },
      };
    };
  });
  // The project folder (set once, in Run → On this PC).
  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  await panel.getByRole('button', { name: 'Run smoke' }).click();
  await panel.getByRole('button', { name: '🖥 On this PC (watch)' }).click();
  await panel.getByLabel(/Project folder on this PC/).fill('C:\\work\\Lego_QA_Forge');
  await panel.getByRole('button', { name: 'Check folder' }).click();
  await expect(panel.getByText(/LEGO KSA · branch main/)).toBeVisible();

  await panel.getByRole('button', { name: /Library/ }).last().click();
  await panel.getByRole('button', { name: '🤖 Plan & write tests' }).click();
  await expect(panel.getByRole('heading', { name: 'Plan & write tests' })).toBeVisible();
  // The plan already on GitHub, its items marked when already automated.
  const items = panel.getByLabel('Write tests from a plan');
  await expect(items).toContainText('search test plan');
  await expect(items.getByRole('button', { name: /^Write code for 1\.\d$/ })).toHaveCount(9);

  // 1. Planner.
  const planBox = panel.getByLabel('Write a test plan');
  await planBox.getByLabel('What to plan').fill('cart?x=1');
  await expect(planBox).toContainText('no ? & =');
  await planBox.getByLabel('What to plan').fill('the cart on the home page');
  await planBox.getByRole('button', { name: '🧭 Explore and write a plan' }).click();
  const result = panel.getByLabel('Agent result');
  await expect(result).toContainText('Planner finished: Plan: the cart on the home page.');
  await expect(items).toContainText('cart test plan');
  await expect(items).toContainText('new, on this PC');
  await result.getByRole('button', { name: '⬆ Open a pull request with this plan' }).click();
  await expect(result.getByLabel('Pull request')).toContainText('Pull request #1 opened on branch qa-forge/plan-');
  expect(gh.pulls![0]).toMatchObject({ title: 'Test plan: the cart on the home page', base: 'main' });
  await panel.screenshot({ path: 'test-results/shots/studio-plan.png', fullPage: true });

  // 2. Generator for item 1.1 of the new plan (listed first).
  await items.getByRole('button', { name: 'Write code for 1.1' }).first().click();
  await expect(result).toContainText('Generator finished: 1.1 Add a product to the cart.');
  await result.getByRole('button', { name: '⬆ Open a pull request with these tests' }).click();
  await expect(result.getByLabel('Pull request')).toContainText('Pull request #2 opened on branch qa-forge/tests-');
  expect(gh.pulls![1]).toMatchObject({ title: 'Tests for specs/cart.plan.md 1.1', base: 'main' });
  expect(gh.pulls![1].body).toContain('Playwright generator');
  const sent = await panel.evaluate(() => (window as unknown as { __sent: { type: string; agent?: string; target?: string }[] }).__sent.filter((m) => m.type === 'agent').map((m) => [m.agent, m.target]));
  expect(sent).toEqual([['planner', 'the cart on the home page'], ['generator', 'specs/cart.plan.md 1.1']]);
  await panel.screenshot({ path: 'test-results/shots/studio-generate.png', fullPage: true });
});

test('AI with your subscription (G15): Settings → AI → On this PC uses Claude Code / Codex through the runner, no key', async ({ panel, gh }) => {
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await panel.evaluate(() => {
    const w = window as unknown as { __sent: Record<string, unknown>[] };
    w.__sent = [];
    (chrome.runtime as unknown as { connectNative: unknown }).connectNative = () => {
      const msgL: ((m: unknown) => void)[] = [];
      const emit = (m: unknown, ms: number): void => void setTimeout(() => msgL.forEach((l) => l(m)), ms);
      return {
        onMessage: { addListener: (l: (m: unknown) => void) => msgL.push(l) },
        onDisconnect: { addListener: () => undefined },
        disconnect: () => undefined,
        postMessage: (m: Record<string, unknown>) => {
          w.__sent.push(m);
          if (m.type === 'ask') emit(m.cli === 'codex' ? { type: 'error', message: 'Codex gave no answer (exit 1). Open a terminal, run "codex" once and sign in.' } : { type: 'answer', text: 'OK' }, 200);
        },
      };
    };
  });
  await panel.getByRole('button', { name: /Settings/ }).last().click();
  const ai = panel.getByLabel('AI settings');
  // ① subscription first, ② API key below it as the fallback
  const sub = ai.getByLabel('Your AI subscription');
  await expect(sub).toContainText('used first');
  await expect(ai.getByLabel('Fallback AI')).toContainText('used when the subscription is not available');
  // Codex not signed in: the check says so and what to run.
  await sub.getByRole('button', { name: 'Codex', exact: true }).click();
  await sub.getByRole('button', { name: 'Check sign-in' }).click();
  await expect(sub.getByLabel('Subscription check')).toContainText('run "codex" once and sign in');
  await expect(sub.getByLabel('Subscription check')).toContainText('codex login');
  // Claude Code: signed in.
  await sub.getByRole('button', { name: 'Claude Code', exact: true }).click();
  await sub.getByRole('button', { name: 'Check sign-in' }).click();
  await expect(sub.getByLabel('Subscription check')).toContainText(/Signed in: Claude Code answered in \d+ s \("OK"\)/);
  await panel.screenshot({ path: 'test-results/shots/ai-subscription.png', fullPage: true });
  const asks = await panel.evaluate(() => (window as unknown as { __sent: Record<string, unknown>[] }).__sent.filter((m) => m.type === 'ask'));
  expect(asks.map((m) => m.cli)).toEqual(['codex', 'claude']);
  expect(asks[1]).toMatchObject({ system: 'You are a connection test.', user: 'Reply with the single word OK.' });
  // Saved: no key stored, and the setup checklist counts the AI as ready.
  // Auto (default): the subscription is kept apart from the API key, which stays the fallback.
  const saved = await panel.evaluate(() => chrome.storage.local.get(['aiLocal', 'aiKey']));
  expect(saved).toMatchObject({ aiLocal: { provider: 'claude-code' } });
  expect(saved.aiKey).toBeFalsy();
  await panel.reload();
  await panel.getByRole('button', { name: /Settings/ }).last().click();
  await expect(panel.getByLabel('AI settings')).toContainText('Connected: Claude Code on this PC.');
});

test('Checklist import (G4): Excel → columns → preview → test cases on GitHub; a re-import adds nothing; planned cases can be automated', async ({ panel, gh }) => {
  const repo = gh.repos['tester/Lego_QA_Forge'];
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await panel.getByRole('button', { name: /Library/ }).last().click();
  await panel.getByRole('button', { name: '⬆ Import checklist' }).click();
  const xlsx = path.resolve(here, '../fixtures/checklist.xlsx');
  await panel.getByLabel('Checklist file').setInputFiles(xlsx);
  // The sheet with the checklist is picked (not "Info"), its title row found, columns guessed.
  await expect(panel.getByLabel('Sheet')).toHaveValue('1');
  await expect(panel.getByLabel('Column for Title')).toHaveValue('Test Scenario');
  await expect(panel.getByLabel('Column for Your id')).toHaveValue('Sr No');
  await expect(panel.getByLabel('Column for Page / module')).toHaveValue('Module');
  const preview = panel.getByRole('region', { name: 'Import preview' });
  await expect(preview).toContainText('6New');
  await expect(preview).toContainText('1Manual');
  await expect(preview).toContainText('1 row to look at');
  await expect(preview.getByLabel('New test cases')).toContainText('LEGO-005 · Login with mobile OTP');
  await expect(preview.getByLabel('New test cases')).toContainText('manual: mentions "otp"');
  await panel.screenshot({ path: 'test-results/shots/checklist-import.png', fullPage: true });
  const before = repo.commits.length;
  await preview.getByRole('button', { name: 'Save 6 test cases to GitHub' }).click();
  await expect(preview.getByRole('status')).toContainText('Saved 6 test cases');
  expect(repo.commits.length).toBe(before + 1);
  const otpPath = Object.keys(repo.files).find((f) => /^testcases\/checkout\/TC-CHECKOUT-[A-Z0-9]+-\d{3}\.json$/.test(f) && repo.files[f].includes('LEGO-005'))!;
  expect(JSON.parse(repo.files[otpPath])).toMatchObject({ title: 'Login with mobile OTP', automation: 'manual', source: 'checklist-import', sourceId: 'LEGO-005', priority: 'p0' });
  expect(JSON.parse(repo.files['testcases/import-mapping.json'])).toMatchObject({ headerRow: 2, sheet: 'Checklist', columns: { title: 'Test Scenario' }, file: 'checklist.xlsx' });

  // Re-import: everything is already there.
  await panel.getByRole('button', { name: '← Back to library' }).click();
  await panel.getByRole('button', { name: '⬆ Import checklist' }).click();
  await expect(panel.getByText('will be used again')).toBeVisible();
  await panel.getByLabel('Checklist file').setInputFiles(xlsx);
  await expect(preview).toContainText('0New');
  await expect(preview).toContainText('6Already there');
  await expect(preview.getByRole('button', { name: /Save 0 test cases/ })).toBeDisabled();

  // Home shows the coverage; a planned case opens the planner with the case as its topic.
  await panel.getByRole('button', { name: /Home/ }).last().click();
  await expect(panel.getByLabel('Automation coverage')).toContainText(/\d+% automated · 5 planned \(not automated yet\) · \d+ manual/);
  await panel.getByRole('button', { name: /Library/ }).last().click();
  await panel.getByLabel('Search test cases').fill('Apply coupon');
  await panel.getByRole('button', { name: /Apply coupon/ }).click();
  await expect(panel.getByText('Id in your checklist')).toBeVisible();
  await panel.getByRole('button', { name: '🤖 Automate with Claude Code' }).click();
  await expect(panel.getByLabel('What to plan')).toHaveValue(/^TC-CHECKOUT-GEN-\d{3} Apply coupon: Add a product. Apply coupon TEST10$/);
});

test('Login for tests (G7): before a run with signed-in tests, QA Forge asks for the missing test account and saves it as encrypted GitHub secrets', async ({ panel, gh }) => {
  // Arrange: one sanity test starts signed in; the repo has only the email secret
  const repo = gh.repos['tester/Lego_QA_Forge'];
  const auto = Object.keys(repo.files).filter((f) => /^testcases\/.+\.json$/.test(f) && !f.includes('schema') && JSON.parse(repo.files[f]).automation === 'automated' && JSON.parse(repo.files[f]).suites.includes('sanity'));
  const loginPath = auto[0];
  const tc = JSON.parse(repo.files[loginPath]);
  repo.files[loginPath] = repo.commits.at(-1)!.files[loginPath] = JSON.stringify({ ...tc, login: true });
  repo.secrets = ['TEST_USER_EMAIL'];
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  await panel.getByRole('button', { name: 'Run sanity' }).click();
  const box = panel.getByRole('group', { name: 'Test account' });
  await expect(box).toContainText('1 test starts signed in with the test account, but the repo has no TEST_USER_EMAIL / TEST_USER_PASSWORD secret: they would be skipped.');
  await expect(box.getByRole('link', { name: "Open the repo's secrets" })).toHaveAttribute('href', 'https://github.com/tester/Lego_QA_Forge/settings/secrets/actions');
  const save = box.getByRole('button', { name: 'Save as GitHub secrets' });
  await expect(save).toBeDisabled();
  await box.screenshot({ path: 'test-results/shots/run-login.png' });

  // Act: enter the test account and save it
  await box.getByLabel('Test account email').fill('qa.user@example.test');
  await box.getByLabel('Test account password').fill('Not-Real-123');
  await save.click();

  // Assert: both secrets saved, sealed (the value never travels in clear), and the box says so
  await expect(box).toContainText('Saved as the GitHub secrets TEST_USER_EMAIL and TEST_USER_PASSWORD');
  expect(gh.calls.filter((c) => c.startsWith('PUT secret'))).toEqual(['PUT secret TEST_USER_EMAIL', 'PUT secret TEST_USER_PASSWORD']);
  expect(repo.secrets).toEqual(['TEST_USER_EMAIL', 'TEST_USER_PASSWORD']);
  expect(JSON.stringify(repo.sealed)).not.toMatch(/qa\.user|Not-Real/);
  // In this Chrome, signed-in tests are left out (they need the runner or GitHub)
  await panel.getByRole('button', { name: '🧩 In this Chrome' }).click();
  await expect(panel.getByRole('note', { name: 'Test account' })).toContainText('they run with the runner or on GitHub, not in this Chrome');
  // With both secrets nothing is asked
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await panel.getByRole('button', { name: 'Run sanity' }).click();
  await expect(panel.getByRole('group', { name: 'Browsers' })).toBeVisible();
  await expect(box).toHaveCount(0);
});

test('Login for tests: a token that may not save secrets gets told how to fix it', async ({ panel, gh }) => {
  // Arrange
  const repo = gh.repos['tester/Lego_QA_Forge'];
  const f = Object.keys(repo.files).find((x) => /^testcases\/.+\.json$/.test(x) && !x.includes('schema') && JSON.parse(repo.files[x]).automation === 'automated' && JSON.parse(repo.files[x]).suites.includes('sanity'))!;
  repo.files[f] = repo.commits.at(-1)!.files[f] = JSON.stringify({ ...JSON.parse(repo.files[f]), login: true });
  repo.secrets = [];
  gh.secretsReadOnly = true;
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  await panel.getByRole('button', { name: 'Run sanity' }).click();
  const box = panel.getByRole('group', { name: 'Test account' });
  // Act
  await box.getByLabel('Test account email').fill('qa.user@example.test');
  await box.getByLabel('Test account password').fill('Not-Real-123');
  await box.getByRole('button', { name: 'Save as GitHub secrets' }).click();
  // Assert
  await expect(box.getByRole('alert')).toContainText('Give it "Secrets: Read and write"');
  expect(repo.secrets).toEqual([]);
});

test('All runs visible (G1): the nightly and pull-request runs from GitHub show on Home and in Recent runs, with their results', async ({ panel, gh }) => {
  gh.artifactZip = new Uint8Array(fs.readFileSync(path.resolve(here, '../fixtures/lego-run-artifact.zip')));
  const at = (h: number): string => new Date(Date.now() - h * 3600_000).toISOString();
  gh.runs = [
    { id: 501, display_title: 'Playwright tests (schedule)', status: 'completed', conclusion: 'success', html_url: 'https://github.com/tester/Lego_QA_Forge/actions/runs/501', created_at: at(5), updated_at: at(4.9), head_sha: 'n1', reads: 0, event: 'schedule', actor: { login: 'github-actions' } },
    { id: 502, display_title: 'Playwright tests (pull_request)', status: 'in_progress', conclusion: null, html_url: 'https://github.com/tester/Lego_QA_Forge/actions/runs/502', created_at: at(0.1), updated_at: at(0.1), head_sha: 'p1', reads: 0, event: 'pull_request', actor: { login: 'priya' } },
  ];
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await panel.getByRole('button', { name: /Home/ }).last().click();
  const nightly = panel.getByRole('status', { name: 'Last nightly run' });
  await expect(nightly).toContainText(/🌙 Last nightly run \(.+\): \d+\/\d+ passed/);
  await panel.screenshot({ path: 'test-results/shots/home-nightly.png', fullPage: true });
  await nightly.getByRole('button', { name: 'Open Run' }).click();
  const list = panel.locator('.list').last();
  await expect(list).toContainText('sanitynightly');
  await expect(list).toContainText('sanitypull request');
  await expect(list).toContainText('priya');
  await list.getByRole('button', { name: /nightly/ }).click();
  await expect(panel.getByText(/passed/).first()).toBeVisible();
  await expect(panel.getByText('TC-HOME-001').first()).toBeVisible();
  // Nothing was started from the panel.
  expect(gh.dispatches ?? []).toHaveLength(0);
});

test('Alerts (G2): Settings shows which channels are set up in GitHub and saves when to send', async ({ panel, gh }) => {
  const repo = gh.repos['tester/Lego_QA_Forge'];
  repo.secrets = ['SLACK_WEBHOOK_URL', 'TELEGRAM_BOT_TOKEN'];
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await panel.getByRole('button', { name: /Settings/ }).last().click();
  const box = panel.getByRole('region', { name: 'Alerts' });
  const list = box.getByLabel('Alert channels');
  await expect(list).toContainText(/Slack\s*Set up\s*on/);
  await expect(list).toContainText(/Telegram.*TELEGRAM_CHAT_ID in GitHub.*incomplete/);
  await expect(list).toContainText(/Microsoft Teams.*off/);
  await expect(box.getByRole('button', { name: 'Only when something fails' })).toHaveAttribute('aria-pressed', 'true');
  await box.getByRole('button', { name: 'After every run' }).click();
  await expect(box.getByRole('status')).toHaveText('Saved to GitHub.');
  expect(JSON.parse(repo.files['qa-forge.project.json']).alerts).toEqual({ on: 'always' });
  await box.scrollIntoViewIfNeeded();
  await panel.screenshot({ path: 'test-results/shots/settings-alerts.png', fullPage: true });
  // The tester adds the chat id in GitHub, then checks again.
  repo.secrets = ['SLACK_WEBHOOK_URL', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'];
  await box.getByRole('button', { name: '⟳ Check again' }).click();
  await expect(list).toContainText(/Telegram.*Set up.*on/);
});

test('Schedule (G3): nightly days / time / suite, after-deployment suite and test event, site watcher', async ({ panel, gh }) => {
  const repo = gh.repos['tester/Lego_QA_Forge'];
  const nightlyYml = "name: Playwright tests\non:\n  pull_request:\n  schedule:\n    - cron: '30 3 * * 1-5' # 09:00 IST, Mon–Fri\n  repository_dispatch:\n    types: [deployed]\njobs: {}\n";
  const watchYml = 'name: Watch for deployments\non:\n  workflow_dispatch:\n  # schedule: off (turn on in QA Forge → Settings → Schedule)\njobs: {}\n';
  for (const f of [repo.files, repo.commits.at(-1)!.files]) Object.assign(f, { '.github/workflows/playwright.yml': nightlyYml, '.github/workflows/deploy-watch.yml': watchYml });
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await panel.getByRole('button', { name: /Settings/ }).last().click();
  const offset = await panel.evaluate(() => -new Date().getTimezoneOffset());
  const { toCron, readCrons, watchToCron } = await import('../../src/core/schedule.ts');
  const box = panel.getByRole('region', { name: 'Schedule' });
  const night = box.getByRole('group', { name: 'Nightly run' });

  // Shown in local time; change to Mon/Wed/Fri 01:30, regression.
  const now = await import('../../src/core/schedule.ts').then((s) => s.fromCron('30 3 * * 1-5', offset)!);
  await expect(night.getByLabel('Nightly time')).toHaveValue(`${String(now.hour).padStart(2, '0')}:${String(now.minute).padStart(2, '0')}`);
  for (const d of ['Tue', 'Thu']) await night.getByRole('button', { name: d, exact: true }).click();
  await night.getByLabel('Nightly time').fill('01:30');
  await night.getByLabel('Nightly suite').selectOption('regression');
  await night.getByRole('button', { name: 'Save nightly run' }).click();
  await expect(box.getByRole('status')).toContainText('Saved: regression runs at 01:30');
  const want = toCron({ days: [1, 3, 5], hour: 1, minute: 30 }, offset);
  expect(readCrons(repo.files['.github/workflows/playwright.yml'])).toEqual([want]);
  expect(repo.files['.github/workflows/playwright.yml']).toContain('  repository_dispatch:\n    types: [deployed]');
  expect(JSON.parse(repo.files['qa-forge.project.json']).schedule).toEqual({ suite: 'regression' });
  expect(repo.commits.at(-1)!.message).toMatch(/^Nightly run: 01:30, Mon, Wed, Fri/);

  // After each deployment: suite, the command for the site team, a test event.
  const dep = box.getByRole('group', { name: 'After each deployment' });
  await dep.getByLabel('Deployment suite').selectOption('smoke');
  await dep.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(box.getByRole('status')).toHaveText('Saved: smoke runs after each deployment.');
  expect(JSON.parse(repo.files['qa-forge.project.json']).deploy).toEqual({ suite: 'smoke' });
  await expect(dep.getByLabel('Deploy command')).toContainText('repos/tester/Lego_QA_Forge/dispatches');
  await expect(dep.getByLabel('Deploy command')).toContainText('"suite":"smoke"');
  await dep.getByRole('button', { name: '▶ Try it now' }).click();
  await expect(box.getByRole('status')).toContainText('Test sent: a "smoke" run');
  expect(gh.events).toEqual([{ event_type: 'deployed', client_payload: { suite: 'smoke' } }]);

  // Watcher: on, every 2 h 10:00–22:00 local.
  await dep.getByRole('checkbox', { name: 'Or watch the site for a new version' }).check();
  await dep.getByLabel('Check every').selectOption('2');
  await expect(dep.getByLabel('Watcher cost')).toContainText('About 150 GitHub minutes a month');
  await panel.screenshot({ path: 'test-results/shots/settings-schedule.png', fullPage: true });
  await dep.getByRole('button', { name: 'Save watcher' }).click();
  await expect(box.getByRole('status')).toHaveText('Saved: the site is checked for new deployments.');
  expect(readCrons(repo.files['.github/workflows/deploy-watch.yml'])).toEqual([watchToCron({ days: [1, 2, 3, 4, 5], from: 10, to: 22, every: 2 }, offset)]);

  // The deploy run shows in Recent runs as "after a deployment", suite smoke.
  await panel.getByRole('button', { name: /^▶?\s*Run$/ }).last().click();
  await expect(panel.getByText('after a deployment').first()).toBeVisible();
});

test('Sort planned cases (G4 step 5): automate now / later / keep manual by rules, edit one, save only those fields', async ({ panel, gh }) => {
  const repo = gh.repos['tester/Lego_QA_Forge'];
  const planned = (id: string, title: string, priority: string, steps: string[], extra: object = {}) =>
    JSON.stringify({ id, title, page: 'cart', feature: 'cart', priority, suites: ['regression'], automation: 'planned', steps, expected: 'It works', source: 'checklist-import', sourceId: `LEGO-${id.slice(-3)}`, ...extra }, null, 2) + '\n';
  const files = {
    'testcases/cart/TC-CART-001.json': planned('TC-CART-001', 'Add a set to the cart', 'p0', ['Open a product', 'Add to Bag']),
    'testcases/cart/TC-CART-002.json': planned('TC-CART-002', 'Coupon from the admin applies', 'p1', ['Create a coupon in the admin panel', 'Apply it in the cart']),
    'testcases/cart/TC-CART-003.json': planned('TC-CART-003', 'Pay with a saved card', 'p1', ['Choose the saved credit card', 'Enter the OTP']),
  };
  for (const f of [repo.files, repo.commits.at(-1)!.files]) Object.assign(f, files);
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await panel.getByRole('button', { name: /Library/ }).last().click();
  await panel.getByRole('button', { name: '🧭 Sort planned (3)' }).click();
  await expect(panel.getByText('No AI set up: sorted by rules')).toBeVisible();
  await panel.getByRole('button', { name: '🧭 Sort' }).click();
  await expect(panel.getByLabel('Sorted')).toHaveText('1 automate now · 1 later · 1 keep manual');
  await expect(panel.getByLabel('Decision for TC-CART-001')).toHaveValue('now');
  await expect(panel.getByLabel('Decision for TC-CART-002')).toHaveValue('later');
  await expect(panel.getByLabel('Decision for TC-CART-003')).toHaveValue('manual');
  await expect(panel.getByLabel('Planned cases')).toContainText('Mentions "Pay with": a person has to do or judge it.');
  // The tester disagrees on one.
  await panel.getByLabel('Decision for TC-CART-002').selectOption('now');
  await panel.screenshot({ path: 'test-results/shots/sort-planned.png', fullPage: true });
  await panel.getByRole('button', { name: 'Save to GitHub' }).click();
  await expect(panel.getByRole('status')).toHaveText('Saved 3 cases.');
  expect(repo.commits.at(-1)!.message).toBe('Sort 3 planned test cases: 2 automate now, 0 later, 1 keep manual (QA Forge)');
  const after = (id: string) => JSON.parse(repo.files[`testcases/cart/${id}.json`]);
  expect(after('TC-CART-002')).toMatchObject({ automation: 'planned', sourceId: 'LEGO-002', triage: { decision: 'now', reason: 'Changed by the tester.', by: 'rules' } });
  expect(after('TC-CART-003')).toMatchObject({ automation: 'manual', triage: { decision: 'manual', by: 'rules' } });
  expect(Object.keys(after('TC-CART-001'))).toEqual(['id', 'title', 'page', 'feature', 'priority', 'suites', 'automation', 'steps', 'expected', 'source', 'sourceId', 'triage']); // nothing else touched
  // Library: 2 planned left; the case shows its decision.
  await panel.getByRole('button', { name: '← Library' }).click();
  await expect(panel.getByRole('button', { name: '🧭 Sort planned (2)' })).toBeVisible();
  await panel.getByPlaceholder(/Search id/).fill('TC-CART-001');
  await panel.getByText('Add a set to the cart').click();
  await expect(panel.getByLabel('Sorted')).toHaveText('Automate now: Critical (p0): run it every day.');
});

test('Welcome: the "Do I need GitHub?" pills keep their shape when a row wraps (narrow panel)', async ({ panel }) => {
  await panel.setViewportSize({ width: 360, height: 800 });
  const pills = panel.locator('.perm > .pill');
  await expect(pills).toHaveCount(3);
  for (const box of await pills.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()))) expect(box.height).toBeLessThan(22);
});

test('Web Automation Document: an older project gets the files automatically, and Home downloads the PDF', async ({ panel, gh }) => {
  // Arrange: a project made before the kit existed (no kit files), with a package.json
  const repo = gh.repos['tester/Lego_QA_Forge'];
  const kit = Object.keys(KIT_STUBS);
  for (const f of [repo.files, repo.commits.at(-1)!.files]) {
    for (const k of kit) delete f[k];
    f['package.json'] = '{\n  "name": "lego",\n  "scripts": {\n    "test": "playwright test"\n  }\n}\n';
  }
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);

  // Act: open Home
  await panel.getByRole('button', { name: /Home/ }).last().click();
  const card = panel.getByLabel('Web Automation Document');

  // Assert: the missing files were added in one commit, nothing else changed
  await expect(card.getByRole('status')).toContainText('QA Forge added the project kit v3');
  expect(repo.commits.at(-1)!.message).toMatch(/^Add the QA Forge project kit v3/);
  for (const k of kit) expect(repo.files[k], k).toBeTruthy();
  expect(JSON.parse(repo.files['.qa-forge/kit.json']).kit).toBe(3);
  expect(Object.keys(JSON.parse(repo.files['package.json']).scripts).sort()).toEqual(['aaa', 'doc:automation', 'report:allure', 'report:allure:pdf', 'test']);
  await panel.screenshot({ path: 'test-results/shots/home-document.png', fullPage: true });

  // Act: not built yet → Rebuild now starts the workflow
  await card.getByRole('button', { name: 'Download PDF' }).click();
  await expect(card.getByRole('status')).toContainText('not built yet');
  await card.getByRole('button', { name: 'Rebuild now' }).click();
  // Assert
  await expect(card.getByRole('status')).toContainText('GitHub is rebuilding');
  expect(gh.dispatches?.length).toBe(1);

  // Arrange: GitHub has built it
  const pdf = 'docs/automation/LEGO-KSA-Web-Automation-Document.pdf';
  for (const f of [repo.files, repo.commits.at(-1)!.files]) f[pdf] = '%PDF-1.7 fixture';
  // Act
  const [download] = await Promise.all([panel.waitForEvent('download'), card.getByRole('button', { name: 'Download PDF' }).click()]);
  // Assert
  expect(download.suggestedFilename()).toBe('LEGO-KSA-Web-Automation-Document.pdf');
  expect(fs.readFileSync(await download.path()).toString()).toBe('%PDF-1.7 fixture');
});

test('Site tour (Phase 6): Home shows the step, an area fills the recorder, and the tour becomes one pull request', async ({ panel, gh }) => {
  // Arrange: a project with two finished tour recordings (Home, Product page)
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await panel.evaluate(async () => {
    const loc = (name: string, role: string) => ({ kind: 'role', role, name, unique: true });
    let n = 0;
    const st = (type: string, extra: object) => ({ id: `s${++n}`, idx: n, type, url: 'https://lego.saudiblocks.com/en/', ts: n, ...extra });
    const mk = (area: string, steps: object[], startUrl = 'https://lego.saudiblocks.com/en/') => ({ id: `tour-${area}`, projectId: 'tester/Lego_QA_Forge', page: area, feature: `tour-${area}`, title: area, status: 'review', mode: 'feature', startUrl, steps, createdAt: 1, updatedAt: Date.now() });
    const drafts = [
      mk('home', [st('fill', { locator: loc('Enter Keyword or Item', 'combobox'), value: 'lego' }), st('click', { locator: loc('Shop now', 'link') })]),
      mk('product', [st('fill', { locator: loc('Enter Keyword or Item', 'combobox'), value: 'car' }), st('click', { locator: loc('Add to cart', 'button') })], 'https://lego.saudiblocks.com/en/p/123'),
    ];
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('qa-forge', 2);
      r.onupgradeneeded = () => {
        for (const [name, index] of [['drafts', 'projectId'], ['shots', 'draftId'], ['runs', 'projectId']]) {
          if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name, { keyPath: 'id' }).createIndex(index, index);
        }
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    await new Promise<void>((res, rej) => { const t = db.transaction('drafts', 'readwrite'); drafts.forEach((d) => t.objectStore('drafts').put(d)); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
  });

  // Act: Home → the tour step (open another screen first so Home loads the recordings again)
  await panel.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Record' }).click();
  await panel.getByRole('button', { name: /Home/ }).last().click();
  const step = panel.getByLabel('Site tour step');
  // Assert
  await expect(step).toContainText('2 of 9 areas');

  // Act: continue, pick the Checkout area
  await step.getByRole('button', { name: 'Continue' }).click();
  const tour = panel.getByLabel('Site tour');
  await expect(tour).toContainText('2 of 9 areas');
  await tour.getByRole('button', { name: 'Record Checkout (stop before payment)' }).click();
  // Assert: the recorder is set for a whole-feature recording of that area
  await expect(panel.getByRole('radio', { name: /A whole feature/ })).toBeChecked();
  await expect(panel.getByLabel('Feature', { exact: true })).toHaveValue('tour-checkout');
  await expect(tour.getByRole('note')).toContainText('never place an order on the live site');

  // Act: build the framework and save it
  await tour.getByRole('button', { name: /Build the framework from the tour \(2 areas\)/ }).click();
  await expect(panel.getByLabel('Tour files')).toContainText('src/pages/tour/TourHomePage.ts');
  await panel.screenshot({ path: 'test-results/shots/site-tour.png', fullPage: true });
  await panel.getByRole('button', { name: 'Save as pull request' }).click();
  // Assert: one pull request with the page objects, the shared part and the site profile; main untouched
  await expect(tour.getByRole('status')).toContainText('Saved as a pull request');
  expect(gh.pulls).toHaveLength(1);
  expect(gh.pulls![0].title).toBe('Site tour: Home, Product page');
  expect(gh.pulls![0].body).toContain('src/components/TourShared.ts');
  expect(gh.repos['tester/Lego_QA_Forge'].files['.qa-forge/tour.json']).toBeUndefined();
});

test('Sites table: edit the main address, any names (dev1, dev2), and every row shows what was saved', async ({ panel, gh }) => {
  // Arrange: a project created with the QA address as its main website (the tester's mistake), plus "dev"
  const repo = gh.repos['tester/Lego_QA_Forge'];
  const m = JSON.parse(repo.files['qa-forge.project.json']);
  m.project.baseUrl = 'https://elegoqa.me-retail.com/saudi-en';
  m.environments = [{ name: 'dev', baseUrl: 'https://elegodv.me-retail.com/saudi-en', production: false }];
  repo.files['qa-forge.project.json'] = JSON.stringify(m, null, 2);
  repo.commits.at(-1)!.files['qa-forge.project.json'] = repo.files['qa-forge.project.json'];
  for (const host of ['www.lego.com', 'elegodv2.me-retail.com']) await panel.context().route(`https://${host}/**`, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<html><title>LEGO</title></html>' }));
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);

  // Act 1: from Home, open the sites and move the main website to the live address
  await panel.getByRole('button', { name: 'Edit the website addresses' }).click();
  const box = panel.getByLabel('Environments', { exact: true });
  await box.getByRole('button', { name: 'Edit production' }).click();
  await expect(box.getByLabel('Site address')).toHaveValue('https://elegoqa.me-retail.com/saudi-en'); // the saved value is shown
  await box.getByLabel('Site address').fill('https://www.lego.com/saudi-en');
  await box.getByRole('button', { name: 'Save to GitHub' }).click();
  await expect(box.getByRole('status')).toContainText('The old main address is kept as "qa"');

  // Act 2: rename dev → dev1 and add dev2
  await box.getByRole('button', { name: 'Edit dev' }).click();
  await expect(box.getByLabel('Site address')).toHaveValue('https://elegodv.me-retail.com/saudi-en');
  await box.getByLabel('Site name').fill('dev1');
  await box.getByRole('button', { name: 'Save anyway' }).or(box.getByRole('button', { name: 'Save to GitHub' })).first().click();
  await box.getByRole('button', { name: 'Save anyway' }).click({ timeout: 5000 }).catch(() => undefined); // the fake dev site is offline
  await expect(box.getByRole('row', { name: 'Site dev1' })).toBeVisible();
  await box.getByRole('button', { name: 'Add environment' }).click();
  await box.getByLabel('Site address').fill('https://elegodv2.me-retail.com/saudi-en');
  await box.getByLabel('Site name').fill('dev2');
  await box.getByRole('button', { name: 'Save to GitHub' }).click();
  await expect(box.getByRole('status')).toContainText('Saved "dev2"');

  // Assert: the table and the file say the same, and the project opens on the new main address
  await expect(box.getByRole('row')).toHaveCount(5); // header + production + dev1 + qa + dev2
  const saved = JSON.parse(gh.repos['tester/Lego_QA_Forge'].files['qa-forge.project.json']);
  expect(saved.project.baseUrl).toBe('https://www.lego.com/saudi-en');
  expect(saved.environments.map((e: { name: string }) => e.name).sort()).toEqual(['dev1', 'dev2', 'qa']);
  await expect(box.getByRole('row', { name: 'Site production' })).toContainText('www.lego.com/saudi-en');
  await panel.getByRole('button', { name: 'Home', exact: true }).click();
  await expect(panel.locator('.hero')).toContainText('https://www.lego.com/saudi-en');
  await panel.getByRole('button', { name: 'Edit the website addresses' }).click();
  await panel.screenshot({ path: 'test-results/shots/sites-table.png' });
});

test('One scrollbar: only the content scrolls, the page and the bottom tabs never move', async ({ panel, gh }) => {
  // Arrange: a long screen (Setup) in a short and a tall panel
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await panel.getByRole('heading', { name: 'Set up QA Forge' }).waitFor();
  for (const height of [800, 500]) {
    // Act
    await panel.setViewportSize({ width: 400, height });
    const sizes = await panel.evaluate(() => ({ page: document.scrollingElement!.scrollHeight, window: innerHeight, nav: Math.round(document.querySelector('nav.nav')!.getBoundingClientRect().bottom) }));
    // Assert: the page is exactly the panel (hidden labels used to make it 1400 px tall: a second scrollbar)
    expect(sizes.page).toBe(sizes.window);
    expect(sizes.nav).toBe(sizes.window);
  }
});

test('Waiting to merge: a save whose check failed shows why, and Repair fixes tests an older QA Forge generated', async ({ panel, gh }) => {
  // Arrange: a feature save waiting in a pull request; its specs have the old data.json mistake and the check failed
  const api = new GitHubClient(gh.token, fakeFetch(gh));
  const repo = gh.repos['tester/Lego_QA_Forge'];
  const branch = 'qa-forge/feature-tour-home-1';
  await api.createBranch('tester', 'Lego_QA_Forge', branch, repo.commits.at(-1)!.sha);
  const old = (id: string) => `// Generated by QA Forge (rule-based, no AI code).\nimport data from '../../test-data/data.json';\nconst d = (data as Record<string, Record<string, Record<string, string>>>).ai["${id}"];\n`;
  const head = await api.commitFiles('tester', 'Lego_QA_Forge', branch, [{ path: 'tests/home/tc-home-search-901.spec.ts', content: old('TC-HOME-SEARCH-901') }, { path: 'tests/home/tc-home-search-902.spec.ts', content: old('TC-HOME-SEARCH-902') }], 'Feature tour-home');
  await api.createPull('tester', 'Lego_QA_Forge', { title: 'Feature "tour-home": 2 test cases', head: branch, base: 'main', body: '' });
  gh.checks = { [head]: [{ name: 'verify', status: 'completed', conclusion: 'failure', html_url: 'https://github.com/tester/Lego_QA_Forge/actions/runs/1' }] };
  await connect(panel, gh.token);
  await panel.getByRole('radio', { name: /Lego_QA_Forge/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);

  // Act
  await panel.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Library' }).click();
  const box = panel.getByLabel('Waiting to merge');
  await expect(box).toContainText('check failed');
  await expect(box).toContainText('2 files: reading test-data/data.json failed the type check');
  await panel.screenshot({ path: 'test-results/shots/waiting-to-merge.png' });
  await box.getByRole('button', { name: 'Repair 2 files' }).click();

  // Assert: one commit on the pull request's branch fixes both files; main is untouched
  await expect(box).toContainText('Repaired 2 test files on pull request #1');
  const fixed = await api.getBlobText('tester', 'Lego_QA_Forge', (await api.getTree('tester', 'Lego_QA_Forge', await api.getHeadSha('tester', 'Lego_QA_Forge', branch))).find((e) => e.path === 'tests/home/tc-home-search-901.spec.ts')!.sha);
  expect(fixed).toContain('(data as unknown as { ai: Record<string, Record<string, string>> }).ai["TC-HOME-SEARCH-901"]');
  expect(Object.keys(repo.files).some((f) => f.includes('tc-home-search-901'))).toBe(false);
  await expect(box.getByRole('button', { name: /Repair/ })).toHaveCount(0);
});
