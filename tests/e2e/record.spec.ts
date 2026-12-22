import { test as base, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath } from 'url';

/**
 * Records a real flow on a demo website with the built extension, local-only mode (no GitHub).
 * The demo site is served by Playwright routing. A test copy of dist/ pre-grants site access
 * for the demo origin, because Chrome's own permission dialog can't be clicked by automation.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const DEMO = 'https://demo.qa-forge.test';

let OFFERS_TITLE = 'Brick Friday offers';
const PAGES: Record<string, string | (() => string)> = {
  '/': `<!doctype html><html lang="en"><head><title>Demo Shop</title></head><body style="font-family:sans-serif">
    <header><a href="/">Demo Shop</a>
      <label>Search <input id="q" type="search"></label>
      <button type="button" data-testid="cookie-ok">Accept Necessary Cookies</button></header>
    <main><h1>Holiday picks</h1>
      <a href="/offers" class="cta">Shop now</a>
      <label>Store <select id="store"><option>Riyadh</option><option>Makkah Mall</option></select></label>
      <label>Password <input type="password" id="pw"></label>
      <form id="login"><label>Email Address <input type="email" id="email"></label></form>
      <ul><li>Game Boy <button>Add to Cart</button></li><li>Retro Camera <button>Add to Cart</button></li></ul>
    </main></body></html>`,
  '/offers': () => `<!doctype html><html lang="en"><head><title>Offers</title></head><body style="font-family:sans-serif">
    <main><h1>${OFFERS_TITLE}</h1><p>Up to 30% off</p><a href="/">Back to home</a><a href="/login">Sign in</a></main></body></html>`,
  // G7: a sign-in form and the account page behind it.
  '/login': `<!doctype html><html lang="en"><head><title>Customer Login</title></head><body style="font-family:sans-serif">
    <main><h1>Customer Login</h1><form action="/account" method="get">
      <label>Email <input type="email" name="u"></label><label>Password <input type="password" name="p"></label>
      <button type="submit">Sign in</button></form></main></body></html>`,
  '/account': `<!doctype html><html lang="en"><head><title>My Account</title></head><body style="font-family:sans-serif">
    <main><h1>My Account</h1><a href="/orders">My orders</a></main></body></html>`,
  // A heavy page: usable at once, but its banner image takes 4 s (the load event comes late).
  '/heavy': `<!doctype html><html lang="en"><head><title>Big sale</title></head><body style="font-family:sans-serif">
    <main><h1>Big sale</h1><img src="/slow.png" alt="Sale banner" width="300" height="100"><button type="button">Add to bag</button></main></body></html>`,
  '/orders': `<!doctype html><html lang="en"><head><title>Orders</title></head><body style="font-family:sans-serif">
    <main><h1>My orders</h1><p>No orders yet.</p></main></body></html>`,
};

/** Page / Feature: choose from the dropdown, or "Other…" and type (a text box when there is no list). */
async function pickOrType(panel: Page, label: string, value: string): Promise<void> {
  const el = panel.getByLabel(label, { exact: true });
  if ((await el.evaluate((e) => e.tagName)) !== 'SELECT') return el.fill(value);
  const values = await el.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  if (values.includes(value)) return void (await el.selectOption(value));
  await el.selectOption('__other__');
  await panel.getByLabel(label, { exact: true }).fill(value);
}

/** A new project opens on the Setup screen first (plan 1A): continue to Home. */
async function skipSetup(panel: Page): Promise<void> {
  await panel.getByRole('button', { name: /Continue without|Done: go to Home/ }).click();
}

type Fx = { context: BrowserContext; extId: string; panel: Page; site: Page };

const test = base.extend<Fx>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const src = path.resolve(here, '../../dist');
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'qaforge-ext-'));
    fs.cpSync(src, dist, { recursive: true });
    const manifestPath = path.join(dist, 'manifest.json');
    const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    // Pre-grant what Chrome would ask the user for: site access and all-sites access for screenshots.
    m.host_permissions = [...m.host_permissions, `${DEMO}/*`, '<all_urls>'];
    fs.writeFileSync(manifestPath, JSON.stringify(m));
    const ctx = await chromium.launchPersistentContext('', {
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
      args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
      // QA_FORGE_DARK=1: the same screenshots in dark mode (design check).
      colorScheme: process.env.QA_FORGE_DARK ? 'dark' : 'light',
      viewport: { width: 1100, height: 760 },
    });
    // The same demo shop also answers on a "QA" address (Environments: record on QA, run anywhere).
    await ctx.route(/^https:\/\/(demo|qa\.demo)\.qa-forge\.test\//, async (route) => {
      const p = new URL(route.request().url()).pathname;
      if (p === '/slow.png') {
        await new Promise((r) => setTimeout(r, 4000));
        return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"/>' }).catch(() => undefined);
      }
      const page = PAGES[p];
      return page ? route.fulfill({ contentType: 'text/html', body: typeof page === 'function' ? page() : page }) : route.fulfill({ status: 404, body: 'nf' });
    });
    await use(ctx);
    await ctx.close();
    fs.rmSync(dist, { recursive: true, force: true });
  },
  extId: async ({ context }, use) => {
    let [sw] = context.serviceWorkers();
    sw ??= await context.waitForEvent('serviceworker');
    await use(new URL(sw.url()).host);
  },
  site: async ({ context }, use) => {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(`${DEMO}/`);
    await use(page);
  },
  panel: async ({ context, extId, site: _site }, use) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 400, height: 900 });
    await page.goto(`chrome-extension://${extId}/sidepanel.html`);
    await use(page);
  },
});

test('local-only: record a flow → steps with screenshots → document, PDF and test case', async ({ panel, site }) => {
  // Local-only mode + local project (no GitHub).
  await panel.getByRole('button', { name: /Start without GitHub/ }).click();
  await panel.getByLabel('Project name').fill('Demo Shop');
  await panel.getByLabel('Website URL').fill(DEMO);
  await panel.getByRole('button', { name: 'Create local project' }).click();
  await skipSetup(panel);
  await expect(panel.getByRole('heading', { name: 'Demo Shop' })).toBeVisible();
  await expect(panel.getByText('local only', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Library' })).toBeDisabled();

  // Start recording on the demo tab.
  await panel.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Record' }).click();
  await pickOrType(panel, 'Page', 'home');
  await pickOrType(panel, 'Feature', 'banner');
  await expect(panel.getByLabel('Tab to record')).toContainText('Demo Shop');
  await panel.getByRole('button', { name: '● Start recording' }).click();
  await expect(panel.getByText(/● Recording/)).toBeVisible();
  await expect(panel.getByTestId('step')).toHaveCount(1); // "Open /"

  // Act on the website like a tester.
  await site.bringToFront();
  await site.getByRole('button', { name: 'Accept Necessary Cookies' }).click();
  // Clicking into the box first: kept only until you type in it (then "Type …" replaces it).
  await site.getByLabel('Search').click();
  await expect(panel.getByTestId('step').filter({ hasText: 'Click searchbox "Search"' })).toHaveCount(1);
  // Typing: a pause adds the step (with a screenshot); typing more in the same box updates that step.
  await site.getByLabel('Search').pressSequentially('Game', { delay: 20 });
  await expect(panel.getByTestId('step').filter({ hasText: 'Type "Game" into' })).toHaveCount(1);
  await site.getByLabel('Search').pressSequentially(' Boy', { delay: 20 });
  await site.getByLabel('Search').press('Enter');
  // Keyboard, like a real user: selectOption() fires synthetic events, which the recorder ignores on purpose.
  await site.getByLabel('Store').focus();
  await site.keyboard.press('ArrowDown');
  await site.getByLabel('Password').pressSequentially('secret-123', { delay: 10 });
  await site.getByLabel('Password').blur();
  // Like Chrome's password autofill: value changes without any key press → must not become a step.
  await site.getByLabel('Email Address').fill('lego.yogesh1@mailinator.com');
  // Chrome's password manager also sends a real key event with key "Unidentified" while filling.
  const cdp = await site.context().newCDPSession(site);
  await site.getByLabel('Email Address').focus();
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Unidentified' });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Unidentified' });
  await site.getByLabel('Email Address').fill('lego.yogesh2@mailinator.com');
  await site.getByLabel('Email Address').blur();
  // Reading the page: clicking plain text is not an action.
  await site.getByRole('heading', { name: 'Holiday picks' }).click();
  await site.getByRole('listitem').filter({ hasText: 'Retro Camera' }).getByRole('button', { name: 'Add to Cart' }).click();

  // Note + manual step from the panel.
  await panel.getByLabel('Note').fill('second product, ambiguous button');
  await panel.getByRole('button', { name: 'Add note' }).click();
  await panel.getByLabel('Manual step').fill('Enter the OTP');
  await panel.getByRole('button', { name: '✋ Add' }).click();
  // The tester's own screenshot of this moment.
  await panel.getByRole('button', { name: '📸 Screenshot' }).click();
  await expect(panel.getByTestId('step').filter({ hasText: 'Screenshot of the page' })).toHaveCount(1);

  // Navigate by clicking the banner, then add a check (check mode → click heading → choose "is visible").
  await site.bringToFront();
  await site.getByRole('link', { name: 'Shop now' }).click();
  await expect(site).toHaveURL(`${DEMO}/offers`);
  await panel.getByRole('button', { name: /Add check/ }).click();
  await site.bringToFront();
  await expect(panel.getByRole('button', { name: /Click an element on the page/ })).toBeVisible();
  await site.getByRole('heading', { name: 'Brick Friday offers' }).click();
  await site.keyboard.press('Enter'); // first menu item "✓ is visible" has focus
  await expect(panel.getByTestId('step').filter({ hasText: 'Check:' })).toHaveCount(1);

  const steps = panel.getByTestId('step');
  await expect(steps.filter({ hasText: 'Click button "Accept Necessary Cookies"' })).toHaveCount(1);
  await expect(steps.filter({ hasText: 'Type "Game Boy" into searchbox "Search"' })).toHaveCount(1);
  await expect(steps.filter({ hasText: /Type "Game" into/ })).toHaveCount(0); // updated, not a second step
  await expect(steps.filter({ hasText: 'Click searchbox "Search"' })).toHaveCount(0); // replaced by the Type step
  await expect(steps.filter({ hasText: 'Press Enter in searchbox "Search"' })).toHaveCount(1);
  await expect(steps.filter({ hasText: 'Select "Makkah Mall" in combobox "Store"' })).toHaveCount(1);
  await expect(steps.filter({ hasText: 'Type the password into' })).toHaveCount(1);
  await expect(panel.getByText('secret-123')).toHaveCount(0); // password never stored
  // Two identical 'Add to Cart' buttons: the name + the product next to it tells them apart (not a fragile CSS path).
  const cart = steps.filter({ hasText: 'button "Add to Cart" near "Retro Camera"' });
  await expect(cart).toContainText('second product, ambiguous button');
  await expect(cart).not.toContainText('No unique, stable locator');
  await expect(steps.filter({ hasText: 'Manual: Enter the OTP' })).toHaveCount(1);
  await expect(steps.filter({ hasText: 'Click link "Shop now"' })).toHaveCount(1);
  await expect(steps.filter({ hasText: 'Lands on page "Brick Friday offers"' })).toHaveCount(1);
  await expect(steps.filter({ hasText: 'mailinator' })).toHaveCount(0); // autofill ignored
  await expect(steps.filter({ hasText: 'Holiday picks' })).toHaveCount(0); // reading clicks ignored
  await expect(steps.filter({ hasText: 'Check: heading "Brick Friday offers" is visible' })).toHaveCount(1);
  await panel.screenshot({ path: 'test-results/shots/recording.png' });

  // Stop → review document with screenshots.
  await panel.getByRole('button', { name: '■ Stop & review' }).click();
  await expect(panel.getByRole('tab', { name: '1 · Is this right?' })).toBeVisible();
  await expect(panel.getByText('One test case', { exact: true })).toBeVisible();
  const docSteps = panel.getByTestId('doc-step');
  await expect(docSteps).toHaveCount(12);
  // Full narration is kept as a transcript.
  await expect(panel.getByRole('region', { name: 'Transcript' }).or(panel.getByLabel('Transcript'))).toContainText('Second product, ambiguous button.');
  // Steps done while the website tab was in front have a screenshot (images load from IndexedDB).
  // The manual step was added while the panel page was in front, so it has none, by design.
  await expect.poll(() => panel.locator('.doc img.shot').count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(8);
  const firstShot = await panel.locator('.doc img.shot').first().getAttribute('src');
  expect(firstShot).toMatch(/^data:image\/jpeg;base64,/);
  await panel.screenshot({ path: 'test-results/shots/review-doc.png', fullPage: true });

  // PDF export.
  const [pdf] = await Promise.all([panel.waitForEvent('download'), panel.getByRole('button', { name: '⬇ Export PDF' }).click()]);
  const pdfPath = await pdf.path();
  expect(fs.readFileSync(pdfPath!).subarray(0, 5).toString()).toBe('%PDF-');
  expect(fs.statSync(pdfPath!).size).toBeGreaterThan(20_000); // has screenshots
  // Word export (plan 1J): a real .docx (zip) with the screenshots inside.
  const [word] = await Promise.all([panel.waitForEvent('download'), panel.getByRole('button', { name: '⬇ Word' }).click()]);
  expect(word.suggestedFilename()).toMatch(/\.docx$/);
  const { unzipSync, strFromU8 } = await import('fflate');
  const docx = unzipSync(new Uint8Array(fs.readFileSync((await word.path())!)));
  expect(strFromU8(docx['word/document.xml'])).toContain('Expected result');
  expect(Object.keys(docx).filter((k) => k.startsWith('word/media/')).length).toBeGreaterThanOrEqual(1);

  // Confirm → test case form with the 7 QA fields; JSON in the template standard.
  await panel.getByRole('button', { name: /Looks right: fill the test case/ }).click();
  await panel.getByLabel('Test case title').fill('Hero banner opens offers page');
  await panel.getByLabel('Test scenario').fill('A shopper can reach the offers page from the hero banner');
  await expect(panel.getByLabel('Test data searchbox').or(panel.getByLabel('Test data search'))).toHaveValue('Game Boy'); // never the password
  await panel.getByRole('button', { name: /Page, feature, suites/ }).click();
  await panel.getByLabel('sanity').check();
  const summary = panel.getByRole('table', { name: 'Test case summary' });
  for (const h of ['Test case title', 'Test scenario', 'Description', 'Priority', 'Test steps', 'Test data', 'Expected result']) await expect(summary.locator('th', { hasText: h })).toHaveCount(1);
  await expect(summary).toContainText('A shopper can reach the offers page from the hero banner');
  const json = JSON.parse((await panel.getByLabel('Test case JSON').textContent())!);
  expect(json).toMatchObject({ id: 'TC-HOME-BANNER-001', page: 'home', feature: 'banner', automation: 'manual', suites: ['regression', 'sanity'], source: 'extension-recording' });
  expect(json.steps).toContain('Manual: Enter the OTP');
  expect(json.expected).toContain('Brick Friday offers');
  const [dl] = await Promise.all([panel.waitForEvent('download'), panel.getByRole('button', { name: '⬇ Download JSON' }).click()]);
  expect(dl.suggestedFilename()).toBe('TC-HOME-BANNER-001.json');
  await panel.screenshot({ path: 'test-results/shots/review-testcase.png', fullPage: true });

  // The recording is listed on Home and survives a panel reload.
  await panel.getByRole('button', { name: '← Home' }).click();
  await expect(panel.getByRole('heading', { name: /Recordings \(1\)/ })).toBeVisible();
  await panel.reload();
  await expect(panel.getByText('Hero banner')).toBeVisible();
  // …and on the Record screen, where it can be opened again.
  await panel.getByRole('button', { name: 'Record', exact: true }).click();
  const mine = panel.getByRole('region', { name: 'My recordings' });
  await expect(mine.getByTestId('my-recording')).toHaveCount(1);
  await mine.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(panel.getByRole('tab', { name: '1 · Is this right?' })).toBeVisible();
});

test('recording keeps going across page loads and stops cleanly when the tab closes', async ({ panel, site, context }) => {
  await panel.getByRole('button', { name: /Start without GitHub/ }).click();
  await panel.getByLabel('Project name').fill('Demo');
  await panel.getByLabel('Website URL').fill(DEMO);
  await panel.getByRole('button', { name: 'Create local project' }).click();
  await skipSetup(panel);
  await panel.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Record' }).click();
  await panel.getByLabel(/A whole feature/).check(); // this recording explains a feature
  await panel.getByRole('button', { name: '● Start recording' }).click();
  await expect(panel.getByTestId('step')).toHaveCount(1);

  await site.bringToFront();
  await site.getByRole('link', { name: 'Shop now' }).click();
  await expect(site).toHaveURL(`${DEMO}/offers`);
  // After the page load the recorder is re-injected: clicks on the new page are still recorded.
  await expect(panel.getByTestId('step').filter({ hasText: 'Lands on page' })).toHaveCount(1);
  await expect(async () => {
    await site.getByRole('link', { name: 'Back to home' }).click();
    await expect(panel.getByTestId('step').filter({ hasText: 'Back to home' })).toHaveCount(1, { timeout: 1500 });
  }).toPass({ timeout: 15_000 });

  await site.close();
  await expect(panel.getByRole('alert')).toContainText('recorded tab was closed');
  expect(context.pages().length).toBeGreaterThan(0);

  // It was recorded as "A whole feature": review shows the feature path (AI step comes next).
  await panel.getByRole('button', { name: 'Home', exact: true }).click();
  await panel.getByRole('button', { name: /General on the home page|home → general/ }).first().click();
  await expect(panel.getByText('Whole feature', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: /Looks right: next/ }).click();
  await expect(panel.getByText('Connect an AI first')).toBeVisible(); // no AI key yet
});

test('GitHub project: record → generated code preview → save to main', async ({ panel, site, context }) => {
  // Fake GitHub with a project repo for the demo site (made from the template).
  const { fakeFetch, newState, KIT_STUBS } = await import('../unit/fakeGitHub.ts');
  const state = newState({
    ...KIT_STUBS,
    'qa-forge.project.json': JSON.stringify({ project: { name: 'Demo Shop', baseUrl: DEMO, homePath: '/' } }),
    'suites.json': '{"suites":{"sanity":{"grep":"@sanity"}}}',
    'test-data/data.json': '{"$comment":"x"}',
    'testcases/home/TC-HOME-001.json': JSON.stringify({ id: 'TC-HOME-001', title: 'Loads', page: 'home', feature: 'availability', priority: 'p0', suites: ['sanity'], automation: 'automated', spec: 'tests/smoke/smoke.spec.ts', steps: ['Open'], expected: 'ok' }),
  });
  state.repos['tester/demo-tests'] = { ...state.repos['tester/Lego_QA_Forge'], full_name: 'tester/demo-tests' };
  const f = fakeFetch(state);
  await context.route(/https:\/\/(api\.)?github\.com\/.*/, async (route) => {
    const req = route.request();
    const res = await f(req.url(), { method: req.method(), headers: await req.allHeaders(), body: req.postData() ?? undefined });
    await route.fulfill({ status: res.status, contentType: res.headers.get('content-type') ?? 'application/json', body: Buffer.from(await res.arrayBuffer()) }); // binary-safe (artifact zips)
  });

  await panel.getByRole('button', { name: /Access token/ }).click();
  await panel.getByLabel('Paste your token').fill(state.token);
  await panel.getByRole('button', { name: 'Connect', exact: true }).click();
  await panel.getByRole('radio', { name: /demo-tests/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await expect(panel.getByRole('heading', { name: 'Demo Shop' })).toBeVisible();

  // Record: banner click + a check.
  await panel.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Record' }).click();
  await pickOrType(panel, 'Page', 'home');
  await pickOrType(panel, 'Feature', 'banner');
  await panel.getByRole('button', { name: '● Start recording' }).click();
  await expect(panel.getByTestId('step')).toHaveCount(1);
  await site.bringToFront();
  await site.getByRole('link', { name: 'Shop now' }).click();
  await expect(site).toHaveURL(`${DEMO}/offers`);
  await panel.getByRole('button', { name: /Add check/ }).click();
  await site.bringToFront();
  await expect(panel.getByRole('button', { name: /Click an element on the page/ })).toBeVisible();
  await site.getByRole('heading', { name: 'Brick Friday offers' }).click();
  await site.keyboard.press('Enter');
  await expect(panel.getByTestId('step').filter({ hasText: 'Check:' })).toHaveCount(1);
  await panel.getByRole('button', { name: '■ Stop & review' }).click();

  // Test case fields → Code tab.
  await panel.getByRole('button', { name: /Looks right: fill the test case/ }).click();
  await expect(panel.getByText('TC-HOME-BANNER-001', { exact: true })).toBeVisible(); // new id format; the old TC-HOME-001 does not take a number
  await panel.getByLabel('Test case title').fill('Hero banner opens offers page');
  await panel.getByRole('button', { name: /Page, feature, suites/ }).click();
  await panel.getByLabel('sanity').check();
  await panel.getByRole('button', { name: 'Code & save →' }).click();

  await expect(panel.getByText(/3 files for TC-HOME-BANNER-001/)).toBeVisible();
  const spec = panel.getByLabel('Contents of tests/home/tc-home-banner-001.spec.ts');
  await expect(spec).toContainText("test('TC-HOME-BANNER-001 Hero banner opens offers page', { tag: ['@regression', '@sanity', '@home', '@banner', '@p1'] }");
  await expect(spec).toContainText("await L.shopNowLink(page).click();");
  await expect(spec).toContainText("await expect(L.brickFridayOffersHeading(page)).toBeVisible();");
  await panel.screenshot({ path: 'test-results/shots/code-tab.png', fullPage: true });

  await panel.getByRole('button', { name: 'Save to main' }).click();
  await expect(panel.getByRole('status')).toContainText('Saved as TC-HOME-BANNER-001');

  const repo = state.repos['tester/demo-tests'];
  expect(repo.commits.at(-1)!.message).toMatch(/^Add TC-HOME-BANNER-001 Hero banner opens offers page/);
  expect(repo.files['tests/home/tc-home-banner-001.spec.ts']).toContain("import { L } from '../../src/pages/locators/home.locators';");
  expect(repo.files['src/pages/locators/home.locators.ts']).toContain("shopNowLink: (page: Page) => page.getByRole('link', { name: 'Shop now', exact: true }).or(page.getByText('Shop now', { exact: true })).or(page.locator('main > a.cta')).first(),"); // GAP-13: recorded backups
  expect(JSON.parse(repo.files['testcases/home/TC-HOME-BANNER-001.json'])).toMatchObject({ spec: 'tests/home/tc-home-banner-001.spec.ts', suites: ['regression', 'sanity'] });
  await panel.screenshot({ path: 'test-results/shots/saved.png' });

  // The library now shows the new case (project data refreshed after saving).
  await panel.getByRole('button', { name: '← Home' }).click();
  await expect(panel.locator('.stat')).toContainText('2Test cases');
});

test('Live replay: runs the recording in the tab, pauses for a manual step, then catches a changed page', async ({ panel, site }) => {
  await panel.getByRole('button', { name: /Start without GitHub/ }).click();
  await panel.getByLabel('Project name').fill('Demo Shop');
  await panel.getByLabel('Website URL').fill(DEMO);
  await panel.getByRole('button', { name: 'Create local project' }).click();
  await skipSetup(panel);
  await panel.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Record' }).click();
  await panel.getByRole('button', { name: '● Start recording' }).click();
  await expect(panel.getByTestId('step')).toHaveCount(1);

  await site.bringToFront();
  await site.getByRole('button', { name: 'Accept Necessary Cookies' }).click();
  // Clicking into the box first: kept only until you type in it (then "Type …" replaces it).
  await site.getByLabel('Search').click();
  await expect(panel.getByTestId('step').filter({ hasText: 'Click searchbox "Search"' })).toHaveCount(1);
  // Typing: a pause adds the step (with a screenshot); typing more in the same box updates that step.
  await site.getByLabel('Search').pressSequentially('Game', { delay: 20 });
  await expect(panel.getByTestId('step').filter({ hasText: 'Type "Game" into' })).toHaveCount(1);
  await site.getByLabel('Search').pressSequentially(' Boy', { delay: 20 });
  await site.getByLabel('Search').press('Enter');
  await site.getByLabel('Store').focus();
  await site.keyboard.press('ArrowDown');
  await expect(panel.getByTestId('step').filter({ hasText: 'Select "Makkah Mall"' })).toHaveCount(1);
  await panel.getByLabel('Manual step').fill('Enter the OTP');
  await panel.getByRole('button', { name: '✋ Add' }).click();
  await site.bringToFront();
  await site.getByRole('link', { name: 'Shop now' }).click();
  await expect(site).toHaveURL(`${DEMO}/offers`);
  await panel.getByRole('button', { name: /Add check/ }).click();
  await site.bringToFront();
  await expect(panel.getByRole('button', { name: /Click an element on the page/ })).toBeVisible();
  await site.getByRole('heading', { name: 'Brick Friday offers' }).click();
  await site.keyboard.press('Enter');
  await expect(panel.getByTestId('step').filter({ hasText: 'Check:' })).toHaveCount(1);
  await panel.getByRole('button', { name: '■ Stop & review' }).click();

  // Replay: real input via the debugger; reset the page first so the replay starts fresh.
  await site.goto(`${DEMO}/`);
  await panel.getByRole('button', { name: '▶ Replay' }).click();
  await expect(panel.getByTestId('live-status')).toHaveText('paused', { timeout: 30_000 });
  await expect(panel.getByRole('alert')).toContainText('Enter the OTP');
  // Before the pause, the replay really typed and selected on the page.
  await expect(site.getByLabel('Search')).toHaveValue('Game Boy');
  await expect(site.getByLabel('Store')).toHaveValue('Makkah Mall');
  await panel.screenshot({ path: 'test-results/shots/live-paused.png' });
  await panel.getByRole('button', { name: 'Continue' }).click();
  await expect(panel.getByTestId('live-status')).toHaveText('passed', { timeout: 30_000 });
  await expect(site).toHaveURL(`${DEMO}/offers`);
  await expect(panel.getByTestId('live-step').filter({ hasText: '✓' })).toHaveCount(await panel.getByTestId('live-step').count());

  // The site changes: the replay waits at the failing check with a clear message and Retry / Skip step / Stop.
  OFFERS_TITLE = 'Cyber Monday offers';
  await site.goto(`${DEMO}/`);
  await panel.getByRole('button', { name: '▶ Replay' }).click();
  await expect(panel.getByTestId('live-status')).toHaveText('paused', { timeout: 30_000 });
  await panel.getByRole('button', { name: 'Skip step' }).click(); // the manual OTP step
  const stuck = panel.getByRole('alert', { name: 'Step failed' });
  await expect(stuck).toContainText('Brick Friday offers', { timeout: 30_000 });
  await panel.screenshot({ path: 'test-results/shots/live-failed.png' });
  // The tester fixes the page in the tab and retries: the replay goes on from that step and passes.
  OFFERS_TITLE = 'Brick Friday offers';
  await site.reload();
  await stuck.getByRole('button', { name: /Retry step/ }).click();
  await expect(panel.getByTestId('live-status')).toHaveText('passed', { timeout: 30_000 });

  // Skipping a failed step goes on to the end, but the replay can't count as passed.
  OFFERS_TITLE = 'Cyber Monday offers';
  await site.goto(`${DEMO}/`);
  await panel.getByRole('button', { name: '▶ Replay' }).click();
  await expect(panel.getByTestId('live-status')).toHaveText('paused', { timeout: 30_000 });
  await panel.getByRole('button', { name: 'Skip step' }).click();
  await expect(stuck).toBeVisible({ timeout: 30_000 });
  await stuck.getByRole('button', { name: /Skip step/ }).click();
  await expect(panel.getByTestId('live-status')).toHaveText('failed', { timeout: 30_000 });
  await expect(panel.getByTestId('live-step').filter({ hasText: 'Skipped after it failed' })).toContainText('Brick Friday offers');
  OFFERS_TITLE = 'Brick Friday offers';
});

test('AI feature flow: record a feature → AI understands, asks, suggests checks, proposes → approve → save with feature document', async ({ panel, site, context }) => {
  const { fakeFetch, newState, KIT_STUBS } = await import('../unit/fakeGitHub.ts');
  const state = newState({
    ...KIT_STUBS,
    'qa-forge.project.json': JSON.stringify({ project: { name: 'Demo Shop', baseUrl: DEMO, homePath: '/' } }),
    'suites.json': '{"suites":{"sanity":{"grep":"@sanity"}}}',
  });
  state.repos['tester/demo-tests'] = { ...state.repos['tester/Lego_QA_Forge'], full_name: 'tester/demo-tests' };
  const f = fakeFetch(state);
  await context.route(/https:\/\/(api\.)?github\.com\/.*/, async (route) => {
    const req = route.request();
    const res = await f(req.url(), { method: req.method(), headers: await req.allHeaders(), body: req.postData() ?? undefined });
    await route.fulfill({ status: res.status, contentType: res.headers.get('content-type') ?? 'application/json', body: Buffer.from(await res.arrayBuffer()) });
  });
  // Fake Gemini: answers by stage (the prompt says which task it is).
  const prompts: string[] = [];
  await context.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    const prompt: string = body.contents?.[0]?.parts?.[0]?.text ?? '';
    const system: string = body.systemInstruction?.parts?.[0]?.text ?? '';
    prompts.push(prompt);
    const reply = (text: string, extra = {}) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, ...extra }] }) });
    if (system.includes('connection test')) return reply('OK');
    if (prompt.includes('TASK: Understand')) return reply(JSON.stringify({ summary: 'The hero banner button opens the offers page.', rules: [{ id: 'R1', text: 'Clicking "Shop now" opens a page whose heading names the offer', quote: 'it should open the offers page' }], questions: [{ id: 'Q1', text: 'Should mobile be tested too?', why: 'Banners differ on mobile' }] }));
    if (prompt.includes('TASK: Search the web')) return reply(JSON.stringify({ checks: [{ id: 'C1', title: 'Banner image loads', why: 'Broken images hide the offer' }, { id: 'C2', title: 'Link is not broken', why: '404 loses sales' }] }), { groundingMetadata: { groundingChunks: [{ web: { uri: 'https://example.org/banner-testing', title: 'Banner testing guide' } }] } });
    if (prompt.includes('TASK: Write test cases ONLY for points in the extra information')) {
      return reply(JSON.stringify({ testCases: [
        { title: 'Shop now opens the offers page', steps: ['dup'], expected: 'dup', automation: 'automated' },
        { title: 'Arabic page shows the banner', scenario: 'Arabic storefront', priority: 'p2', page: 'home', feature: 'banner', suites: ['regression'], steps: ['Open the Arabic home page'], expected: 'Banner is visible', automation: 'manual' },
      ] }));
    }
    if (prompt.includes('TASK: Write the test cases')) {
      await new Promise((r) => setTimeout(r, 2500)); // a slow AI: the panel shows it is working
      return reply(JSON.stringify({ testCases: [
        { title: 'Shop now opens the offers page', technique: 'positive', scenario: 'Hero banner leads to its offer', description: 'From the tester narration', priority: 'p1', page: 'home', feature: 'banner', suites: ['sanity'], steps: ['Open the home page', 'Click "Shop now"'], testData: {}, expected: 'Heading "Brick Friday offers"', covers: ['R1'], automation: 'automated',
          plan: [{ do: 'open', path: '/', say: 'Open the home page' }, { do: 'click', text: 'Shop now', say: 'Click "Shop now" on the hero banner' }, { do: 'headingContains', text: 'Brick Friday offers', say: 'The offers page opens' }, { do: 'rm -rf', say: 'bad step' }] },
        { title: 'Banner image loads', scenario: 'Image is visible', description: '', priority: 'p2', page: 'home', feature: 'banner', suites: ['regression'], steps: ['Open the home page'], testData: {}, expected: 'Banner image is loaded', covers: ['C1'], automation: 'automated' },
        { title: 'Something wrong', scenario: '', description: '', priority: 'p2', page: 'home', feature: 'banner', suites: ['regression'], steps: ['x'], testData: {}, expected: 'y', covers: [], automation: 'automated' },
      ] }));
    }
    return route.fulfill({ status: 400, body: '{"error":{"message":"unexpected prompt"}}' });
  });

  // GitHub project, then the AI key in Settings.
  await panel.getByRole('button', { name: /Access token/ }).click();
  await panel.getByLabel('Paste your token').fill(state.token);
  await panel.getByRole('button', { name: 'Connect', exact: true }).click();
  await panel.getByRole('radio', { name: /demo-tests/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await expect(panel.getByRole('heading', { name: 'Demo Shop' })).toBeVisible();
  await panel.getByRole('button', { name: 'Settings' }).click();
  await panel.getByLabel('API key').fill('test-gemini-key-123');
  await panel.getByRole('button', { name: 'Check & save key' }).click();
  await expect(panel.getByLabel('API key check')).toContainText('Key works: Google Gemini');

  // Record a whole feature.
  await panel.getByRole('button', { name: 'Record' }).click();
  await panel.getByLabel(/A whole feature/).check();
  await pickOrType(panel, 'Page', 'home');
  await pickOrType(panel, 'Feature', 'banner');
  await panel.getByRole('button', { name: '● Start recording' }).click();
  await expect(panel.getByTestId('step')).toHaveCount(1);
  await panel.getByLabel('Note').fill('The hero banner Shop now button should open the offers page');
  await panel.getByRole('button', { name: 'Add note' }).click();
  await site.bringToFront();
  await site.getByRole('link', { name: 'Shop now' }).click();
  await expect(site).toHaveURL(`${DEMO}/offers`);
  await expect(panel.getByTestId('step').filter({ hasText: 'Lands on page' })).toHaveCount(1);
  await panel.getByRole('button', { name: '■ Stop & review' }).click();
  await panel.getByRole('button', { name: /Looks right: next/ }).click();

  // Preview → understand → questions → checks → proposal.
  await panel.getByRole('button', { name: /What will be sent/ }).click();
  const sent = panel.getByLabel('What will be sent');
  await expect(sent).toContainText('Click link "Shop now"  [on block:');
  await expect(sent).toContainText('PAGE FACTS');
  await panel.getByRole('button', { name: 'Send to AI' }).click();
  await expect(panel.getByText('The hero banner button opens the offers page.')).toBeVisible();
  await panel.getByLabel('Answer Q1', { exact: true }).fill('Desktop only for now');
  // Speak into the answer: a stand-in for Chrome's speech recognition says "and tablet later"
  await panel.evaluate(() => {
    class FakeRec {
      continuous = false; interimResults = false; lang = '';
      onresult: ((e: unknown) => void) | null = null; onerror = null; onend: (() => void) | null = null;
      start() { (window as unknown as { __rec: FakeRec }).__rec = this; }
      stop() { this.onend?.(); }
    }
    (window as unknown as { webkitSpeechRecognition: unknown }).webkitSpeechRecognition = FakeRec;
  });
  await panel.getByRole('button', { name: 'Speak into Answer Q1' }).click();
  await expect(panel.getByRole('status').filter({ hasText: 'Listening' })).toBeVisible();
  await panel.evaluate(() => (window as unknown as { __rec: { onresult: (e: unknown) => void } }).__rec.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'and tablet later' } }] }));
  await expect(panel.getByLabel('Answer Q1', { exact: true })).toHaveValue('Desktop only for now and tablet later');
  await panel.getByRole('button', { name: 'Stop speaking into Answer Q1' }).click();
  await panel.getByRole('button', { name: 'Suggest extra checks' }).click();
  await panel.getByLabel(/Banner image loads/).check();
  await expect(panel.getByText('Sources')).toBeVisible();
  await panel.getByRole('button', { name: 'Write test cases' }).click();
  // While the AI writes: the button is disabled and shows a clock; a status card with a moving bar says to wait.
  const working = panel.getByRole('status', { name: 'AI working' });
  await expect(working).toContainText('Writing test cases');
  await expect(working.getByLabel('Time waited')).toHaveText(/0:0[1-9]/);
  await expect(panel.getByRole('button', { name: /Writing test cases/ })).toBeDisabled();
  await panel.screenshot({ path: 'test-results/shots/ai-writing.png' });
  await expect(panel.getByRole('article')).toHaveCount(3);
  const writePrompt = prompts.find((p) => p.includes('TASK: Write the test cases')) ?? '';
  expect(writePrompt).toContain('answer: Desktop only for now');
  expect(writePrompt).toContain('C1: Banner image loads');
  expect(writePrompt).toContain('forEachBannerButton');
  // One line per case; open them all to see the details.
  await expect(panel.getByRole('article').nth(0).getByLabel('Test case title')).toHaveCount(0);
  await panel.getByRole('button', { name: '▾ Expand all' }).click();
  const plan1 = panel.getByRole('article').nth(0).getByRole('group', { name: 'Automation plan 1' });
  await plan1.locator('summary').click();
  await expect(plan1).toContainText('Automation plan: 3 steps');
  await expect(plan1).toContainText('Dropped plan steps: step 4 (rm -rf): unknown action');
  await expect(panel.getByRole('article').nth(1)).toContainText('No automation plan');
  await panel.screenshot({ path: 'test-results/shots/ai-proposal.png', fullPage: true });
  // GAP-1: each case names its test-design technique; the coverage view shows rules tested only by the happy path
  await expect(panel.getByRole('article').nth(0)).toContainText('positive');
  const coverage = panel.getByRole('group', { name: 'Test design coverage' });
  await expect(coverage).toContainText('0 of 1 rules go beyond the happy path · 1 to strengthen');

  // Approve two (one edited), delete one, save with the feature document.
  const cards = panel.getByRole('article');
  await cards.nth(0).getByRole('button', { name: '✓ Approve' }).click();
  await cards.nth(1).getByLabel('Test case title').fill('Hero banner image loads');
  await cards.nth(1).getByRole('button', { name: '✓ Approve' }).click();
  await cards.nth(2).getByRole('button', { name: '✕ Delete' }).click();
  await expect(panel.getByText('2 approved and not saved yet')).toBeVisible();
  await expect(panel.getByLabel(/Also save this feature/)).toBeChecked();

  // Add more from extra info: only what isn't covered yet is added (the duplicate title is dropped).
  await panel.getByLabel('Suggestion for the AI').fill('Arabic storefront banner\nShop now opens the offers page');
  await panel.getByRole('button', { name: '➕ Add more test cases' }).click();
  await expect(panel.getByRole('status').filter({ hasText: 'Added 1 new test case' })).toBeVisible();
  await expect(panel.getByRole('article')).toHaveCount(4);
  expect(prompts.find((p) => p.includes('TEST CASES ALREADY WRITTEN'))).toContain('1. Shop now opens the offers page');

  // Saving asks first.
  await panel.getByRole('button', { name: 'Save to main' }).click();
  await expect(panel.getByRole('alertdialog', { name: 'Confirm save' })).toContainText('2 test cases, 1 Playwright spec, the plan file and the feature document');
  await panel.getByRole('button', { name: 'Cancel' }).click();
  expect(state.repos['tester/demo-tests'].commits).toHaveLength(1); // nothing saved
  await panel.getByRole('button', { name: 'Save to main' }).click();
  await panel.getByRole('button', { name: 'Yes, commit to main' }).click();
  await expect(panel.getByRole('status').filter({ hasText: 'Saved TC-HOME-BANNER-001, TC-HOME-BANNER-002' })).toBeVisible({ timeout: 20_000 });
  // Saved cases are marked; the new (unsaved) one can still be approved and saved later.
  await expect(panel.getByRole('article').nth(0)).toContainText('saved TC-HOME-BANNER-001');
  await panel.getByRole('button', { name: '▶ Run these 2 test cases now' }).click();
  await expect(panel.getByRole('heading', { name: 'Run “banner: 2 new cases”?' })).toBeVisible();
  await expect(panel.locator('body')).toContainText('TC-HOME-BANNER-001'); // the permission screen lists what will run

  const repo = state.repos['tester/demo-tests'];
  const docs = Object.keys(repo.files).filter((p) => p.startsWith('docs/features/banner/'));
  expect(docs.some((p) => p.endsWith('/README.md'))).toBe(true);
  expect(docs.some((p) => p.endsWith('/recording.json'))).toBe(true);
  expect(docs.some((p) => p.endsWith('/document.pdf'))).toBe(true);
  expect(docs.filter((p) => p.includes('/screenshots/')).length).toBeGreaterThanOrEqual(1);
  expect(JSON.parse(repo.files['testcases/home/TC-HOME-BANNER-001.json'])).toMatchObject({ automation: 'automated', spec: 'tests/home/tc-home-banner-001.spec.ts' });
  expect(repo.files['tests/home/tc-home-banner-001.spec.ts']).toContain('// spec: specs/banner.plan.md');
  expect(repo.files['tests/home/tc-home-banner-001.spec.ts']).toContain('await R.headingContains(page, "Brick Friday offers");');
  expect(repo.files['specs/banner.plan.md']).toContain('#### 1.1 TC-HOME-BANNER-001 Shop now opens the offers page');
  expect(repo.files['src/rules/qa-forge-rules.ts']).toContain('export async function landingMatches');
  const tc2 = JSON.parse(repo.files['testcases/home/TC-HOME-BANNER-002.json']);
  expect(tc2).toMatchObject({ title: 'Hero banner image loads', automation: 'planned', source: 'feature-recording' });
  expect(repo.files[tc2.recording]).toContain('## What the tester explained');
  expect(Object.keys(repo.files).some((p) => p.includes('TC-HOME-BANNER-003'))).toBe(false); // the deleted case is not saved
});

test('In this Chrome (plan 1C): generated tests run in a "QA Forge" tab group; hand-written ones are left to the runner', async ({ panel, context }) => {
  test.setTimeout(120_000);
  const { checkPlan, generateSpec } = await import('../../src/ai/plan');
  const spec = (id: string, title: string, heading: string, knownBug?: string): string =>
    generateSpec({ id, title, page: 'home', feature: 'banner', priority: 'p1', suites: ['regression'], section: 'banner', scenarioNo: '1.1', knownBug, plan: checkPlan([
      { do: 'open', path: '/', say: 'Open the home page' },
      { do: 'click', text: 'Shop now', say: 'Click Shop now' },
      { do: 'landsOnPath', path: '/offers', say: 'The offers page opens' },
      { do: 'headingContains', text: heading, say: `Heading says ${heading}` },
      { do: 'visible', text: 'Up to 30% off', say: 'The discount is shown' },
    ]).plan });
  const tc = (id: string, title: string, specPath: string): string => JSON.stringify({ id, title, page: 'home', feature: 'banner', priority: 'p1', suites: ['regression'], automation: 'automated', spec: specPath, steps: ['x'], expected: 'y' });
  const { fakeFetch, newState, KIT_STUBS } = await import('../unit/fakeGitHub.ts');
  const state = newState({
    ...KIT_STUBS,
    'qa-forge.project.json': JSON.stringify({ project: { name: 'Demo Shop', baseUrl: DEMO, homePath: '/' } }),
    'suites.json': '{"suites":{"regression":{"grep":"@regression"}}}',
    'test-data/data.json': '{}',
    'testcases/home/TC-HOME-001.json': tc('TC-HOME-001', 'Shop now opens the offers', 'tests/home/tc-home-001.spec.ts'),
    'testcases/home/TC-HOME-002.json': tc('TC-HOME-002', 'Offers heading says Cyber Monday', 'tests/home/tc-home-002.spec.ts'),
    'testcases/home/TC-HOME-003.json': tc('TC-HOME-003', 'Hand-written test', 'tests/home/home.spec.ts'),
    'testcases/home/TC-HOME-004.json': tc('TC-HOME-004', 'Offers heading mentions Cyber Monday', 'tests/home/tc-home-004.spec.ts'),
    'tests/home/tc-home-001.spec.ts': spec('TC-HOME-001', 'Shop now opens the offers', 'Brick Friday offers'),
    'tests/home/tc-home-002.spec.ts': spec('TC-HOME-002', 'Offers heading says Cyber Monday', 'Cyber Monday'),
    'tests/home/tc-home-004.spec.ts': spec('TC-HOME-004', 'Offers heading mentions Cyber Monday', 'Cyber Monday', 'The offers page still says Brick Friday'),
    'tests/home/home.spec.ts': "test('TC-HOME-003 Hand-written test', async ({ page }) => { await page.goto('/'); });",
  });
  state.repos['tester/demo-tests'] = { ...state.repos['tester/Lego_QA_Forge'], full_name: 'tester/demo-tests' };
  const f = fakeFetch(state);
  await context.route(/https:\/\/(api\.)?github\.com\/.*/, async (route) => {
    const req = route.request();
    const res = await f(req.url(), { method: req.method(), headers: await req.allHeaders(), body: req.postData() ?? undefined });
    await route.fulfill({ status: res.status, contentType: res.headers.get('content-type') ?? 'application/json', body: Buffer.from(await res.arrayBuffer()) });
  });

  await panel.getByRole('button', { name: /Access token/ }).click();
  await panel.getByLabel('Paste your token').fill(state.token);
  await panel.getByRole('button', { name: 'Connect', exact: true }).click();
  await panel.getByRole('radio', { name: /demo-tests/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);
  await panel.getByRole('button', { name: 'Library', exact: true }).click();
  await panel.getByRole('button', { name: 'By feature' }).click();
  await panel.getByRole('button', { name: 'Run banner' }).click();
  await panel.getByRole('button', { name: '🧩 In this Chrome' }).click();
  const info = panel.getByRole('region', { name: 'In this Chrome' });
  await expect(info).toContainText('3 tests can run in this Chrome');
  await info.getByText('1 need the runner or GitHub').click();
  await expect(info).toContainText('TC-HOME-003 Hand-written test: hand-written Playwright test (runs with the runner or in GitHub)');
  await panel.getByLabel(/I confirm running 3 tests/).check();
  await panel.getByRole('button', { name: '▶ Start run' }).click();
  await expect(panel.getByText(/In this Chrome: \d\/3 tests/)).toBeVisible();
  // Runs in a tab group of its own, named QA Forge.
  await expect.poll(() => panel.evaluate(async () => (await chrome.tabGroups.query({ title: 'QA Forge' })).length), { timeout: 15_000 }).toBe(1);
  await expect(panel.getByRole('button', { name: '↻ Run again in this Chrome' })).toBeVisible({ timeout: 90_000 });
  const rows = panel.getByTestId('result-row');
  await expect(rows.filter({ hasText: 'TC-HOME-001' })).toContainText('passed');
  await expect(rows.filter({ hasText: 'TC-HOME-002' })).toContainText('failed');
  // Plan 1D: a known bug that is still there counts as passed and is marked; the failure is explained.
  await expect(rows.filter({ hasText: 'TC-HOME-004' })).toContainText('known bug');
  await expect(rows.filter({ hasText: 'TC-HOME-002' })).toContainText('The page heading should contain "Cyber Monday", but it is "Brick Friday offers".');
  await panel.screenshot({ path: 'test-results/shots/tab-run.png', fullPage: true });
  await rows.filter({ hasText: 'TC-HOME-004' }).scrollIntoViewIfNeeded();
  await panel.screenshot({ path: 'test-results/shots/tab-run-known-bug.png' });

  // Plan 1G: the failure gets a suggested verdict; a site bug becomes a draft GitHub issue (one per test).
  const triage = rows.filter({ hasText: 'TC-HOME-002' }).getByLabel('What is it', { exact: true });
  await expect(triage.getByLabel('What is it?')).toHaveValue('site-bug');
  await expect(triage.getByRole('option', { name: 'Site bug (suggested)' })).toBeAttached();
  // Phase 1.7: the tests repo is public, so the screenshots are off until the tester includes them
  await expect(triage.getByRole('note')).toContainText('public');
  await expect(triage.getByRole('checkbox', { name: 'Include the screenshots' })).not.toBeChecked();
  await triage.getByRole('checkbox', { name: 'Include the screenshots' }).check();
  await triage.getByRole('button', { name: '🐞 Draft a bug issue on GitHub' }).click();
  await expect(triage.getByRole('status')).toContainText('Draft bug #1 created on GitHub');
  await expect(rows.filter({ hasText: 'TC-HOME-002' }).locator('small.warntext')).toContainText('Site bug · bug #1');
  await triage.scrollIntoViewIfNeeded();
  await panel.screenshot({ path: 'test-results/shots/bug-draft.png' });
  const bug = state.issues![0];
  expect(bug).toMatchObject({ title: '[TC-HOME-002] Offers heading says Cyber Monday: site bug', labels: ['qa-forge-bug', 'draft'] });
  expect(bug.body).toContain('The page heading should contain "Cyber Monday", but it is "Brick Friday offers".');
  expect(bug.body).toContain('blob/qa-forge/bug-evidence/bugs/TC-HOME-002/');
  expect(state.repos['tester/demo-tests'].branches?.['qa-forge/bug-evidence']).toBeTruthy();
  await expect(panel.locator('body')).toContainText('page heading should contain "Cyber Monday" (it is "Brick Friday offers")');
  // The group's window is closed when the run ends.
  expect(await panel.evaluate(async () => (await chrome.tabGroups.query({ title: 'QA Forge' })).length)).toBe(0);
});

test('Recording that signs in (G7): the test leaves the sign-in out, starts signed in (@auth) and the e-mail is not saved', async ({ panel, site, context }) => {
  const { fakeFetch, newState, KIT_STUBS } = await import('../unit/fakeGitHub.ts');
  const state = newState({
    ...KIT_STUBS,
    'qa-forge.project.json': JSON.stringify({ project: { name: 'Demo Shop', baseUrl: DEMO, homePath: '/' } }),
    'suites.json': '{"suites":{"sanity":{"grep":"@sanity"}}}',
    'test-data/data.json': '{"$comment":"x"}',
  });
  state.repos['tester/demo-tests'] = { ...state.repos['tester/Lego_QA_Forge'], full_name: 'tester/demo-tests' };
  const f = fakeFetch(state);
  await context.route(/https:\/\/(api\.)?github\.com\/.*/, async (route) => {
    const req = route.request();
    const res = await f(req.url(), { method: req.method(), headers: await req.allHeaders(), body: req.postData() ?? undefined });
    await route.fulfill({ status: res.status, contentType: res.headers.get('content-type') ?? 'application/json', body: Buffer.from(await res.arrayBuffer()) });
  });
  await panel.getByRole('button', { name: /Access token/ }).click();
  await panel.getByLabel('Paste your token').fill(state.token);
  await panel.getByRole('button', { name: 'Connect', exact: true }).click();
  await panel.getByRole('radio', { name: /demo-tests/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);

  await site.goto(`${DEMO}/offers`);
  await panel.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Record' }).click();
  await pickOrType(panel, 'Page', 'account');
  await pickOrType(panel, 'Feature', 'orders');
  await panel.getByRole('button', { name: '● Start recording' }).click();
  await expect(panel.getByTestId('step')).toHaveCount(1);
  await site.bringToFront();
  await site.getByRole('link', { name: 'Sign in' }).click();
  await expect(site).toHaveURL(`${DEMO}/login`);
  await site.getByLabel('Email').click();
  await site.getByLabel('Email').pressSequentially('qa.person@company.example', { delay: 5 });
  await site.getByLabel('Password').click();
  await site.getByLabel('Password').pressSequentially('secret-123', { delay: 5 });
  await site.getByRole('button', { name: 'Sign in' }).click();
  await expect(site).toHaveURL(/\/account/);
  await site.getByRole('link', { name: 'My orders' }).click();
  await expect(site).toHaveURL(`${DEMO}/orders`);
  await panel.getByRole('button', { name: /Add check/ }).click();
  await site.bringToFront();
  await site.getByRole('heading', { name: 'My orders' }).click();
  await site.keyboard.press('Enter');
  await expect(panel.getByTestId('step').filter({ hasText: 'Check:' })).toHaveCount(1);
  await panel.getByRole('button', { name: '■ Stop & review' }).click();

  await panel.getByRole('button', { name: /Looks right: fill the test case/ }).click();
  await expect(panel.getByRole('note', { name: 'Signs in' })).toContainText('starts signed in');
  const steps = await panel.getByLabel('Test steps (one per line)').inputValue();
  expect(steps).not.toMatch(/Email|password|Sign in/i);
  expect(steps).toMatch(/^Open \/account\n/); // the address without "?u=…&p=…" (this demo form sends them in the URL)
  await panel.screenshot({ path: 'test-results/shots/signed-in-case.png', fullPage: true });
  await panel.getByLabel('Test case title').fill('Orders page opens from the account');
  await panel.getByRole('button', { name: 'Code & save →' }).click();
  const spec = panel.getByLabel(/Contents of tests\/account\/tc-account-orders-001\.spec\.ts/);
  await expect(spec).toContainText("'@auth'");
  await expect(spec).toContainText("await page.goto('/account");
  await expect(spec).not.toContainText('password');
  await panel.getByRole('button', { name: 'Save to main' }).click();
  await expect(panel.getByRole('status')).toContainText('Saved as TC-ACCOUNT-ORDERS-001');
  const repo = state.repos['tester/demo-tests'];
  expect(JSON.parse(repo.files['testcases/account/TC-ACCOUNT-ORDERS-001.json'])).toMatchObject({ login: true, preconditions: [expect.stringContaining('Signed in as the test user')] });
  const all = Object.values(repo.files).join('\n');
  expect(all).not.toContain('qa.person');
  expect(all).not.toContain('secret-123');
});

test('Record on the QA site (Environments): addresses are saved as paths, so the test runs on any site', async ({ panel, context }) => {
  const QA = 'https://qa.demo.qa-forge.test';
  const { fakeFetch, newState, KIT_STUBS } = await import('../unit/fakeGitHub.ts');
  const state = newState({
    ...KIT_STUBS,
    'qa-forge.project.json': JSON.stringify({ project: { name: 'Demo Shop', baseUrl: DEMO, homePath: '/' }, environments: [{ name: 'qa', baseUrl: QA, production: false }] }),
    'suites.json': '{"suites":{"sanity":{"grep":"@sanity"}}}',
    'test-data/data.json': '{"$comment":"x"}',
  });
  state.repos['tester/demo-tests'] = { ...state.repos['tester/Lego_QA_Forge'], full_name: 'tester/demo-tests' };
  const f = fakeFetch(state);
  await context.route(/https:\/\/(api\.)?github\.com\/.*/, async (route) => {
    const req = route.request();
    const res = await f(req.url(), { method: req.method(), headers: await req.allHeaders(), body: req.postData() ?? undefined });
    await route.fulfill({ status: res.status, contentType: res.headers.get('content-type') ?? 'application/json', body: Buffer.from(await res.arrayBuffer()) });
  });
  await panel.getByRole('button', { name: /Access token/ }).click();
  await panel.getByLabel('Paste your token').fill(state.token);
  await panel.getByRole('button', { name: 'Connect', exact: true }).click();
  await panel.getByRole('radio', { name: /demo-tests/ }).check();
  await panel.getByRole('button', { name: 'Add project' }).click();
  await skipSetup(panel);

  await panel.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Record' }).click();
  await panel.getByLabel('Record on').selectOption('qa');
  const opened = context.waitForEvent('page');
  await panel.getByRole('button', { name: 'Open qa.demo.qa-forge.test' }).click();
  const qa = await opened;
  await qa.waitForURL(`${QA}/`);
  await pickOrType(panel, 'Page', 'home');
  await pickOrType(panel, 'Feature', 'banner');
  await panel.getByRole('button', { name: '● Start recording' }).click();
  await expect(panel.getByTestId('step')).toHaveCount(1);
  await qa.bringToFront();
  await qa.getByRole('link', { name: 'Shop now' }).click();
  await expect(qa).toHaveURL(`${QA}/offers`);
  await panel.getByRole('button', { name: /Add check/ }).click();
  await qa.bringToFront();
  await qa.getByRole('heading', { name: 'Brick Friday offers' }).click();
  await qa.keyboard.press('Enter');
  await expect(panel.getByTestId('step').filter({ hasText: 'Check:' })).toHaveCount(1);
  await panel.getByRole('button', { name: '■ Stop & review' }).click();
  await panel.getByRole('button', { name: /Looks right: fill the test case/ }).click();
  await panel.getByLabel('Test case title').fill('Banner opens offers (recorded on QA)');
  await panel.getByRole('button', { name: 'Code & save →' }).click();
  const spec = panel.getByLabel(/Contents of tests\/home\/tc-home-banner-001\.spec\.ts/);
  await expect(spec).toContainText("await page.goto('/');");
  await expect(spec).not.toContainText('qa.demo');
  await expect(panel.getByText(/not one of this project's sites/)).toHaveCount(0);
  await panel.getByRole('button', { name: 'Save to main' }).click();
  await expect(panel.getByRole('status')).toContainText('Saved as TC-HOME-BANNER-001');
  const files = state.repos['tester/demo-tests'].files;
  for (const f of ['tests/home/tc-home-banner-001.spec.ts', 'testcases/home/TC-HOME-BANNER-001.json', 'src/pages/locators/home.locators.ts']) expect(files[f]).not.toContain('qa.demo');
});

test('A click right after a page opens is recorded, even while its images still load', async ({ panel, site }) => {
  // Arrange: a local project, recording on the demo tab
  await panel.getByRole('button', { name: /Start without GitHub/ }).click();
  await panel.getByLabel('Project name').fill('Demo Shop');
  await panel.getByLabel('Website URL').fill(DEMO);
  await panel.getByRole('button', { name: 'Create local project' }).click();
  await skipSetup(panel);
  await panel.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Record' }).click();
  await pickOrType(panel, 'Page', 'home');
  await pickOrType(panel, 'Feature', 'sale');
  await panel.getByRole('button', { name: '● Start recording' }).click();
  await expect(panel.getByTestId('step')).toHaveCount(1);

  // Act: open a heavy page and click as soon as the button is there (the banner image is still loading)
  await site.bringToFront();
  await site.goto(`${DEMO}/heavy`, { waitUntil: 'domcontentloaded' });
  await site.getByRole('button', { name: 'Add to bag' }).click();

  // Assert: the click is a step (before the fix it was lost: the recorder only came back after the full load)
  await expect(panel.getByTestId('step').filter({ hasText: 'Add to bag' })).toHaveCount(1);
});

test('Panel on its own tabs: the site QA Forge opens joins the "QA Forge" tab group and gets the panel; other tabs do not', async ({ panel, site, context }) => {
  // Arrange: a local project, and no site tab open yet
  await panel.getByRole('button', { name: /Start without GitHub/ }).click();
  await panel.getByLabel('Project name').fill('Demo Shop');
  await panel.getByLabel('Website URL').fill(DEMO);
  await panel.getByRole('button', { name: 'Create local project' }).click();
  await skipSetup(panel);
  await site.close();
  const other = await context.newPage(); // a tab the tester opened themself (not from QA Forge)
  await other.goto('https://qa.demo.qa-forge.test/offers');
  await panel.bringToFront();
  await panel.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Record' }).click();

  // Act: QA Forge opens the site from the panel
  await panel.getByRole('button', { name: /^Open demo\.qa-forge\.test/ }).click();
  await expect.poll(() => context.pages().some((p) => p.url() === `${DEMO}/`)).toBe(true);

  // Assert: the site tab is in the purple "QA Forge" group with the panel enabled; the unrelated tab has neither
  const info = await panel.evaluate(async (demo) => {
    await new Promise((r) => setTimeout(r, 500));
    const tabs = await chrome.tabs.query({});
    const siteTab = tabs.find((t) => t.url === `${demo}/`)!;
    const blank = tabs.find((t) => t.url === 'https://qa.demo.qa-forge.test/offers')!;
    const group = siteTab.groupId !== -1 ? await chrome.tabGroups.get(siteTab.groupId) : null;
    return {
      group: group ? { title: group.title, color: group.color } : null,
      siteEnabled: (await chrome.sidePanel.getOptions({ tabId: siteTab.id })).enabled,
      blankEnabled: (await chrome.sidePanel.getOptions({ tabId: blank.id })).enabled,
      blankGrouped: blank.groupId !== -1,
      globalEnabled: (await chrome.sidePanel.getOptions({})).enabled,
    };
  }, DEMO);
  expect(info).toEqual({ group: { title: 'QA Forge', color: 'purple' }, siteEnabled: true, blankEnabled: false, blankGrouped: false, globalEnabled: false });
});
