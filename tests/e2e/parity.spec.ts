/**
 * Phase 2.4: the same page through both rule engines must give the same answer.
 *  - rulesDom.ts runs inside the page ("In this Chrome" runs, the live replay);
 *  - qa-forge-rules.ts is the Playwright library the generated tests use (GitHub Actions, this PC).
 * A check that passes in one and fails in the other means a result the tester can't trust.
 */
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { buildSync } from 'esbuild';
import * as R from '../../src/rules-runtime/qa-forge-rules';

let browser: Browser;
let page: Page;
let rulesDom = '';

test.beforeAll(async () => {
  rulesDom = buildSync({ entryPoints: ['src/core/rulesDom.ts'], bundle: true, write: false, format: 'iife', globalName: 'RD', target: 'chrome120' }).outputFiles[0].text;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' });
});
test.afterAll(async () => browser?.close());
test.beforeEach(async () => {
  page = await browser.newPage();
});
test.afterEach(async () => page.close());

/** Load the HTML and the in-page engine. */
async function load(html: string): Promise<void> {
  await page.setContent(`<!doctype html><html><body>${html}</body></html>`);
  await page.addScriptTag({ content: rulesDom });
}
/** The in-page engine's answer. */
const dom = (fn: string, ...args: unknown[]): Promise<boolean> =>
  page.evaluate(({ fn, args }) => (window as unknown as { RD: Record<string, (...a: unknown[]) => { ok: boolean }> }).RD[fn](document, ...args).ok, { fn, args });
/** The Playwright library's answer (a check fails by throwing). */
const lib = (check: () => Promise<unknown>): Promise<boolean> => check().then(() => true, () => false);

test.describe('both engines agree', () => {
  test.setTimeout(60_000);

  test('a field error: an expected message must be shown (an empty one never matches)', async () => {
    const field = (extra = ''): string => `<form><div class="field"><label for="e">Email</label><input id="e" aria-invalid="true">${extra}</div></form>`;
    await load(field());
    expect(await dom('ruleFieldError', 'Email')).toBe(true);
    expect(await lib(() => R.fieldError(page, 'Email'))).toBe(true);
    expect(await dom('ruleFieldError', 'Email', 'Enter a valid email')).toBe(false);
    expect(await lib(() => R.fieldError(page, 'Email', 'Enter a valid email'))).toBe(false);
    await load(field('<div class="mage-error">Enter a valid email address.</div>'));
    expect(await dom('ruleFieldError', 'Email', 'Enter a valid email')).toBe(true);
    expect(await lib(() => R.fieldError(page, 'Email', 'Enter a valid email'))).toBe(true);
  });

  test('a product in a listing, in any language; a name with no comparable words never passes', async () => {
    await load(`<main>${['Детский конструктор', 'Café Crème Set'].map((n, i) => `<div class="product-item"><a class="product-item-link" href="/p/${i}">${n}</a></div>`).join('')}</main>`);
    for (const [name, want] of [['Детский конструктор', true], ['Игрушечный поезд', false], ['cafe creme set', true], ['乐高积木', false]] as const) {
      expect(await dom('ruleCategoryContainsProduct', name), `in-page: ${name}`).toBe(want);
      expect(await lib(() => R.categoryContainsProduct(page, name)), `library: ${name}`).toBe(want);
    }
  });

  test('cookie banners: the privacy-friendly button inside the banner; never "Agree" on a checkout form', async () => {
    const clicked = (): Promise<string> => page.evaluate(() => (window as unknown as { clicked?: string }).clicked ?? '');
    const html = (inner: string): string => `${inner}<script>window.clicked = ''; document.addEventListener('click', (e) => { window.clicked = e.target.textContent; e.target.closest('[data-hide]')?.remove(); });</script>`;
    await load(html('<div id="cookie-notice" data-hide><button>Accept all</button><button>Accept Necessary Cookies</button></div>'));
    expect(await page.evaluate(() => (window as unknown as { RD: { findCookieButton: (d: Document) => Element | null } }).RD.findCookieButton(document)?.textContent)).toBe('Accept Necessary Cookies');
    await R.acceptCookies(page);
    expect(await clicked()).toBe('Accept Necessary Cookies');

    await load(html('<form class="checkout"><label><input type="checkbox"> I accept the terms</label><button type="button">Agree</button><button type="button">OK</button></form>'));
    expect(await page.evaluate(() => (window as unknown as { RD: { findCookieButton: (d: Document) => Element | null } }).RD.findCookieButton(document))).toBeNull();
    await R.acceptCookies(page);
    expect(await clicked()).toBe('');
  });

  test('marketing pop-ups: a spin-to-win dialog is closed; a sign-in dialog is left alone', async () => {
    const find = (): Promise<string | null> => page.evaluate(() => (window as unknown as { RD: { findPopupClose: (d: Document) => Element | null } }).RD.findPopupClose(document)?.textContent ?? null);
    await load('<div role="dialog"><h2>Spin &amp; Win!</h2><input type="email" aria-label="Email"><button>Close</button></div>');
    expect(await find()).toBe('Close');
    // a pop-up widget whose dialog element has no size of its own (its contents cover the page)
    await load('<div role="dialog" style="width:0;height:0"><div style="position:fixed;inset:0;background:#fff"><p>Spin the wheel to win a prize</p><button aria-label="Close">x</button></div></div>');
    expect(await find()).toBe('x');
    await load('<div role="dialog"><h2>Sign in for 10% off</h2><input type="password" aria-label="Password"><button>Close</button></div>');
    expect(await find()).toBeNull();
  });
});
