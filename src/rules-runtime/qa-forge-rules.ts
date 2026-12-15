// qa-forge-rules v4
/**
 * QA Forge rules library: reusable checks used by tests that QA Forge generates from AI test plans.
 * Added to the project (src/rules/qa-forge-rules.ts) automatically; safe to read and edit.
 * Every check fails with a message that says what was expected and what was found.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';

const norm = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
const STOP = new Set(['the', 'and', 'for', 'with', 'your', 'our', 'now', 'shop', 'all', 'buy', 'set', 'sets', 'toy', 'toys', 'cart', 'add', 'sale', 'sales', 'offer', 'offers', 'deal', 'deals', 'view', 'more', 'see', 'get', 'lego', 'store', 'official', 'certified', 'ksa', 'desktop', 'mobile', 'banner', 'jpg', 'png', 'webp', 'website', 'main', 'hb']);
/** Meaningful words (3+ letters, not filler), lower-case. "HB-Super-Summer-Sale" → super, summer, sale. */
export function words(s: string): string[] {
  return [...new Set(norm(s).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[®™©]/g, '').split(/[^a-z0-9؀-ۿ]+/).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)))];
}
/** Length of the common start of two words. */
const stem = (a: string, b: string): number => {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
};
/** Shared words; "artwork" ~ "art", "retired" ~ "retiring" (one starts with the other, or 5+ letters in common at the start). */
const overlap = (a: string[], b: string[]): string[] => a.filter((w) => b.some((x) => x.startsWith(w) || w.startsWith(x) || stem(w, x) >= 5));

/** Generic button texts that say nothing about the destination. */
const GENERIC = /^(shop now|shop|buy now|learn more|discover|explore|see more|view all|view more|more|go|click here|order now)$/i;

// ---------- navigation ----------

export async function open(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  for (const name of [/accept necessary|reject all|necessary only/i, /^(accept|accept all|agree|got it|ok)$/i]) {
    const b = page.getByRole('button', { name }).first();
    if (await b.isVisible().catch(() => false)) await b.click({ timeout: 3000 }).catch(() => undefined);
  }
}

/**
 * A visible link/button by its text. With `within`, only inside the block (e.g. a banner) whose text, image alt
 * or image file name contains `within` ("Brick Friday" also matches BrickFriday_Website_EN.jpg).
 */
export async function target(page: Page, text: string, within?: string): Promise<Locator> {
  const byText = (scope: Page | Locator): Locator =>
    scope
      .getByRole('link', { name: text, exact: true })
      .or(scope.getByRole('button', { name: text, exact: true }))
      // a text box can be "clicked" too (e.g. a search box that opens when clicked)
      .or(scope.getByRole('combobox', { name: text, exact: true }))
      .or(scope.getByRole('textbox', { name: text, exact: true }))
      .or(scope.getByRole('searchbox', { name: text, exact: true }))
      .filter({ visible: true })
      .first();
  if (!within) return byText(page);
  // Start from where `within` is shown (banner text, image alt or file name) and take the nearest button with
  // this text around it: "Shop now" on the Retired banner, not simply the first "Shop now" of the page.
  await page.evaluate(
    ({ text, within }) => {
      const flat = (s: string): string => s.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]/g, '');
      const want = flat(within);
      document.querySelectorAll('[data-qa-forge-target]').forEach((e) => e.removeAttribute('data-qa-forge-target'));
      const buttons = [...document.querySelectorAll('a, button, [role="button"], [role="link"]')].filter((a) => (a as HTMLElement).innerText.trim() === text && a.getBoundingClientRect().width > 0);
      const imgs = [...document.querySelectorAll('img')].filter((i) => flat(`${i.alt} ${decodeURIComponent((i.currentSrc || i.src).split('/').pop() ?? '')}`).includes(want));
      const texts = [...document.querySelectorAll('body *')].filter((e) => flat((e as HTMLElement).innerText ?? '').includes(want) && ![...e.children].some((c) => flat((c as HTMLElement).innerText ?? '').includes(want)));
      for (const a of [...imgs, ...texts]) {
        for (let p: Element | null = a; p && p !== document.documentElement; p = p.parentElement) {
          const hit = buttons.find((b) => p!.contains(b));
          if (hit) {
            hit.setAttribute('data-qa-forge-target', '1');
            return;
          }
        }
      }
    },
    { text, within },
  );
  return page.locator('[data-qa-forge-target]').first();
}

export async function click(page: Page, text: string, within?: string): Promise<void> {
  const t = await target(page, text, within);
  await t.scrollIntoViewIfNeeded();
  await t.click();
  await page.waitForLoadState('domcontentloaded');
}

export async function fill(page: Page, field: string, value: string): Promise<void> {
  await page.getByLabel(field, { exact: true }).or(page.getByPlaceholder(field, { exact: true })).or(page.getByRole('textbox', { name: field })).or(page.getByRole('combobox', { name: field })).first().fill(value);
}

export async function press(page: Page, key: string): Promise<void> {
  await page.keyboard.press(key);
  await page.waitForLoadState('domcontentloaded');
}

/** Visible on the page as text, a placeholder (e.g. a search box hint), or a button/link/field name. */
export async function visible(page: Page, text: string): Promise<void> {
  const any = page
    .getByText(text, { exact: false })
    .or(page.getByPlaceholder(text))
    .or(page.getByRole('button', { name: text }))
    .or(page.getByRole('link', { name: text }))
    .or(page.getByRole('combobox', { name: text }))
    .or(page.getByRole('textbox', { name: text }))
    .filter({ visible: true })
    .first();
  await expect(any, `"${text}" should be visible`).toBeVisible();
}

// ---------- page facts ----------

export async function pageKind(page: Page): Promise<'product' | 'category' | 'search' | 'home' | 'page'> {
  // While a page is loading there may be no body yet, or the evaluate is cut off by the navigation: say "page".
  return page.evaluate(() => {
    const cls = document.body?.className ?? '';
    const ld = [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent ?? '').join(' ');
    if (/catalog-product-view|product-page|pdp/.test(cls) || /"@type"\s*:\s*"Product"/.test(ld)) return 'product';
    if (/catalogsearch|search-results/.test(cls) || /\/search\//.test(location.pathname)) return 'search';
    if (/catalog-category-view|category-page|plp/.test(cls)) return 'category';
    if (/cms-index-index|home-page/.test(cls)) return 'home';
    return 'page';
  }).catch(() => 'page' as const);
}

export async function heading(page: Page): Promise<string> {
  return norm(await page.locator('h1').first().innerText({ timeout: 10_000 }).catch(() => ''));
}

export async function productNames(page: Page): Promise<string[]> {
  return page.locator('main .product-item-link, main .product-item-name a, main li h3 a, main li h2 a').evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim()).filter(Boolean).slice(0, 60));
}

// ---------- checks ----------

export async function landsOnPath(page: Page, path: string): Promise<void> {
  await expect(page, `should land on ${path}`).toHaveURL(new RegExp(`${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\?|#|$)`));
}

export async function expectPageKind(page: Page, kind: string): Promise<void> {
  await expect.poll(() => pageKind(page), { message: `should be a ${kind} page` }).toBe(kind);
}

export async function headingContains(page: Page, text: string): Promise<void> {
  await expect(page.locator('h1').first(), `page heading should contain "${text}"`).toContainText(text, { ignoreCase: true });
}

export async function categoryHasProducts(page: Page): Promise<number> {
  const count = page.getByText(/showing \d+\s+(product|item|result)/i).first();
  await expect(page.locator('main').getByRole('button', { name: /add to (cart|bag)/i }).first(), 'listing should show products').toBeVisible();
  const n = Number(((await count.innerText().catch(() => '')).match(/\d+/) ?? ['0'])[0]);
  test.info().annotations.push({ type: 'products', description: String(n || 'shown') });
  return n;
}

export async function categoryContainsProduct(page: Page, name: string): Promise<void> {
  const names = await productNames(page);
  const want = words(name);
  const hit = names.find((n) => overlap(want, words(n)).length >= Math.min(2, want.length));
  expect(hit, `listing should include a product like "${name}" (first products: ${names.slice(0, 5).join(' | ')})`).toBeTruthy();
}

export async function productTitleMatches(page: Page, text: string): Promise<void> {
  await expectPageKind(page, 'product');
  const h = await heading(page);
  expect(overlap(words(text), words(h)).length, `product "${h}" should match "${text}"`).toBeGreaterThan(0);
}

export async function productBuyable(page: Page): Promise<void> {
  await expect(page.locator('main').getByText(/(SAR|USD|\$|€|£|₹)\s?\d/).first(), 'product should show a price').toBeVisible();
  await expect(page.locator('main').getByRole('button', { name: /add to (cart|bag)/i }).first(), 'product should be buyable').toBeVisible();
}

/**
 * The tester's banner rule: after clicking a banner button the landing page must match the banner in at least one way:
 *  1. the heading contains the button text (unless the text is generic like "Shop now"),
 *  2. the heading or page title shares words with the banner text or its image name,
 *  3. it is the product shown on the banner (product page whose title matches the banner),
 *  4. the listing contains a product named on the banner.
 */
export async function landingMatches(page: Page, b: { linkText: string; bannerText: string; imageFiles?: string[] }): Promise<string> {
  const kind = await pageKind(page);
  const h = await heading(page);
  const title = norm(await page.title());
  const landing = words(`${h} ${title} ${decodeURIComponent(new URL(page.url()).pathname).replace(/[-/]/g, ' ')}`);
  const reasons: string[] = [];
  if (!GENERIC.test(b.linkText.trim()) && overlap(words(b.linkText), landing).length) reasons.push(`heading/URL contains the button text "${b.linkText}"`);
  const bannerWords = words(`${b.bannerText} ${(b.imageFiles ?? []).join(' ')}`);
  const shared = overlap(bannerWords, landing);
  if (shared.length) reasons.push(`${kind} page shares "${shared.join(', ')}" with the banner`);
  if (!reasons.length && kind === 'category') {
    const names = await productNames(page);
    const p = names.find((n) => overlap(bannerWords, words(n)).length >= 1);
    if (p) reasons.push(`listing includes "${p}" named on the banner`);
  }
  expect(reasons.length, `"${b.linkText}" on banner "${b.bannerText.slice(0, 80)}"${b.imageFiles?.length ? ` (image ${b.imageFiles[0]})` : ''} opened ${kind} page "${h || title}" (${new URL(page.url()).pathname}), which doesn't match the banner by button text, banner words, product or listing.`).toBeGreaterThan(0);
  return reasons.join('; ');
}

export async function imagesHaveAlt(page: Page, scope = 'main'): Promise<void> {
  const bad = await page.locator(`${scope} img`).evaluateAll((imgs) =>
    (imgs as HTMLImageElement[])
      .filter((i) => i.getBoundingClientRect().width > 100)
      .filter((i) => !i.alt.trim() || /^(image|img|banner|desktop banner|mobile banner|photo|picture)$/i.test(i.alt.trim()))
      .map((i) => `${(i.currentSrc || i.src).split('/').pop()} alt="${i.alt}"`),
  );
  expect(bad, `images without a descriptive alt text: ${bad.join(', ')}`).toEqual([]);
}

export async function linksNotBroken(page: Page, scope = 'main', max = 40): Promise<void> {
  const hrefs = await page.locator(`${scope} a[href]`).evaluateAll((as) => [...new Set((as as HTMLAnchorElement[]).filter((a) => a.getBoundingClientRect().width > 0).map((a) => a.href).filter((h) => /^https?:/.test(h)))]);
  const broken: string[] = [];
  for (const h of hrefs.slice(0, max)) {
    const r = await page.request.get(h, { maxRedirects: 5, timeout: 20_000 }).catch(() => null);
    if (!r || r.status() >= 400) broken.push(`${h} → ${r?.status() ?? 'no response'}`);
  }
  expect(broken, `broken links: ${broken.join(', ')}`).toEqual([]);
}

export async function imagesLoad(page: Page, scope = 'main'): Promise<void> {
  await page.locator(`${scope} img`).evaluateAll(async (imgs) => {
    await Promise.all((imgs as HTMLImageElement[]).map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 8000); }))));
  });
  const broken = await page.locator(`${scope} img`).evaluateAll((imgs) => (imgs as HTMLImageElement[]).filter((i) => i.getBoundingClientRect().width > 0 && i.loading !== 'lazy' && i.complete && i.naturalWidth === 0).map((i) => i.currentSrc || i.src));
  expect(broken, `images that failed to load: ${broken.join(', ')}`).toEqual([]);
}

// ---------- banners found at run time ----------

export interface BannerButton {
  bannerText: string;
  linkText: string;
  href: string;
  imageFiles: string[];
}

/**
 * Every visible button/link on the page's banners (hero/banner/slide blocks with an image and links),
 * so a test covers whatever banners are live today, not only the ones seen while recording.
 */
export async function bannerButtons(page: Page): Promise<BannerButton[]> {
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 700) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 60));
    }
    window.scrollTo(0, 0);
  });
  return page.evaluate(() => {
    const vis = (e: Element): boolean => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const blocks = [...document.querySelectorAll('[class*="banner"], [class*="hero"], [class*="slide"], [id*="hero"]')]
      // a banner has a wide picture (product carousels have small ones) and at least one visible link
      .filter((b) => vis(b) && b.getBoundingClientRect().height > 150 && [...b.querySelectorAll('img')].some((i) => i.getBoundingClientRect().width >= innerWidth * 0.4) && [...b.querySelectorAll('a[href]')].some(vis));
    // innermost blocks only (wrappers repeat the same links)
    const inner = blocks.filter((b) => !blocks.some((o) => o !== b && b.contains(o)));
    const out: { bannerText: string; linkText: string; href: string; imageFiles: string[] }[] = [];
    const seen = new Set<string>();
    for (const b of inner) {
      const links = [...b.querySelectorAll('a[href]')].filter(vis) as HTMLAnchorElement[];
      const text = (b as HTMLElement).innerText.replace(/\s+/g, ' ').trim();
      const imgs = [...b.querySelectorAll('img')].map((i) => decodeURIComponent(((i as HTMLImageElement).currentSrc || (i as HTMLImageElement).src).split('?')[0].split('/').pop() ?? ''));
      for (const a of links) {
        const linkText = (a.innerText || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
        const key = `${linkText}|${a.href}`;
        if (!linkText || !/^https?:/.test(a.href) || seen.has(key)) continue;
        seen.add(key);
        out.push({ bannerText: text.slice(0, 200), linkText, href: a.href, imageFiles: imgs });
      }
    }
    return out;
  });
}

export type BannerCheck = 'landingMatches' | 'categoryHasProducts' | 'imagesLoad';

/**
 * Open every banner button found on the current page and run the checks on each landing page.
 * Each button is its own step; a failing button is reported (soft) and the others still run.
 */
export async function eachBannerButton(page: Page, checks: BannerCheck[] = ['landingMatches']): Promise<void> {
  const start = page.url();
  const buttons = await bannerButtons(page);
  expect(buttons.length, 'the page should have banner buttons').toBeGreaterThan(0);
  test.info().setTimeout(Math.max(test.info().timeout, 60_000 + buttons.length * 30_000));
  test.info().annotations.push({ type: 'banner buttons', description: buttons.map((b) => `"${b.linkText}" → ${new URL(b.href).pathname}`).join(' | ') });
  for (const b of buttons) {
    await test.step(`Banner "${b.bannerText.slice(0, 40)}" → "${b.linkText}"`, async () => {
      try {
        await page.goto(b.href, { waitUntil: 'domcontentloaded' });
        for (const c of checks) {
          if (c === 'landingMatches') {
            const why = await landingMatches(page, b);
            test.info().annotations.push({ type: 'banner ok', description: `"${b.linkText}": ${why}` });
          } else if (c === 'categoryHasProducts') {
            if ((await pageKind(page)) === 'category') await categoryHasProducts(page);
          } else await imagesLoad(page);
        }
      } catch (e) {
        expect.soft(undefined, String((e as Error)?.message ?? e).split('\n\n')[0]).toBeDefined();
      }
    });
  }
  await page.goto(start, { waitUntil: 'domcontentloaded' });
}

// ---------- "any product" flows (v4) ----------
// Tests that must not depend on one named item (home-page products change every week): open ANY product shown
// at run time, remember its name, and check sections such as "Recently Viewed" against what was really opened.

/** Product cards and their name links, on most shops (Magento, Shopify, WooCommerce, custom). Edit for your site. */
export const PRODUCT_CARDS = '.product-item, li.product, [class*="product-card"], [class*="productCard"], [class*="ProductCard"], [data-product-id], [data-sku], [data-product-sku], article[class*="product"]';
export const PRODUCT_NAMES = '.product-item-link, .product-item-name a, .product-name a, [class*="product-title"] a, [class*="productName"] a, h2 a, h3 a, h4 a, a[title]';

const openedByPage = new WeakMap<Page, { name: string; url: string }[]>();
const plain = (s: string): string => norm(s).toLowerCase().replace(/[®™©]/g, '').replace(/\s+/g, ' ').trim();

/** Products opened so far in this test (by openAnyProduct), oldest first. */
export function openedProducts(page: Page): string[] {
  return (openedByPage.get(page) ?? []).map((o) => o.name);
}

/**
 * Click any product shown on the current page that this test has not opened yet, and land on its page.
 * `within`: only products in the block with this heading (e.g. "Recommended For You"). Remembers the product name.
 */
export async function openAnyProduct(page: Page, within?: string): Promise<string> {
  const done = openedProducts(page).map(plain);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 900).then(() => page.waitForTimeout(250)); // lazy blocks
  const pick = await page.evaluate(
    ({ within, done, CARDS, NAMES }) => {
      const p = (s: string): string => s.replace(/[®™©]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
      document.querySelectorAll('[data-qa-forge-product]').forEach((e) => e.removeAttribute('data-qa-forge-product'));
      let scope: Element = document.body;
      if (within) {
        const h = [...document.querySelectorAll('h1,h2,h3,h4,strong,.block-title,[class*="title"]')].find((e) => p((e as HTMLElement).innerText ?? '') === p(within));
        if (!h) return { error: `no block with the heading "${within}" on the page` };
        for (let c: Element | null = h; c; c = c.parentElement) if (c.querySelectorAll(CARDS).length >= 1) { scope = c; break; }
      }
      const cards = [...scope.querySelectorAll(CARDS)].filter((c) => !c.closest('header, nav, footer, .minicart-wrapper, [class*="minicart"]'));
      for (const c of cards) {
        const nameEl = c.querySelector(NAMES) as HTMLAnchorElement | null;
        // a real page link (not "#" or javascript:), preferring the name link
        const real = (a: HTMLAnchorElement | null): boolean => !!a && /^https?:/.test(a.href) && !/#$/.test(a.href);
        const link = real(nameEl) ? nameEl : ([...c.querySelectorAll('a[href]')] as HTMLAnchorElement[]).find(real) ?? null;
        const name = (nameEl?.innerText || nameEl?.title || '').trim();
        if (!link?.href || !name || done.includes(p(name))) continue;
        const r = link.getBoundingClientRect();
        link.setAttribute('data-qa-forge-product', '1');
        return { name, href: link.href, shown: r.width > 0 && r.height > 0 };
      }
      return { error: `no product${within ? ` in "${within}"` : ''} that this test has not opened yet` };
    },
    { within: within ?? '', done, CARDS: PRODUCT_CARDS, NAMES: PRODUCT_NAMES },
  );
  if ('error' in pick && pick.error) {
    // The block is not on every page or environment: any other product still tests the flow; say so in the report.
    if (within && /^no block with the heading/.test(pick.error)) {
      test.info().annotations.push({ type: 'note', description: `${pick.error}; opened another product on the page instead` });
      return openAnyProduct(page);
    }
    throw new Error(pick.error);
  }
  if (!('href' in pick) || !pick.href) throw new Error('no product link found');
  const before = page.url();
  // A real click when the product is on screen; carousels hide some items, then open its link directly.
  if (pick.shown) await page.locator('[data-qa-forge-product]').first().click({ timeout: 8000 }).catch(() => undefined);
  if (page.url() === before) await page.goto(pick.href, { waitUntil: 'domcontentloaded' });
  await expectPageKind(page, 'product');
  await page.waitForLoadState('load').catch(() => undefined);
  await page.waitForTimeout(1500); // the shop saves "recently viewed" after the page loads
  const name = (await heading(page)) || pick.name;
  openedByPage.set(page, [...(openedByPage.get(page) ?? []), { name, url: page.url() }]);
  return name;
}

/**
 * The block with this heading (e.g. "Recently Viewed") lists every product opened in this test, except the one
 * open now (shops leave the current product out). Fails with the names that are missing.
 */
export async function sectionShowsOpened(page: Page, section: string): Promise<void> {
  const here = plain(await heading(page));
  const want = openedProducts(page).filter((n) => plain(n) !== here);
  if (!want.length) throw new Error(`sectionShowsOpened("${section}"): open at least two products first (openAnyProduct)`);
  await scrollToSection(page, section);
  const text = async (): Promise<string> => (await sectionItems(page, section)).join(' | ');
  await expect
    .poll(async () => { const t = plain(await text()); return want.filter((n) => !t.includes(plain(n))); }, { message: `"${section}" should list the products opened in this test: ${want.join(', ')}`, timeout: 15_000 })
    .toEqual([]);
}

const sectionHeading = (page: Page, section: string): Locator =>
  page.locator(':is(h1,h2,h3,h4,strong,.block-title,[class*="title"])', { hasText: new RegExp(`^\\s*${section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i') }).first();

/** Scroll down until the block with this heading shows (such blocks often load late). */
export async function scrollToSection(page: Page, section: string): Promise<void> {
  const h = sectionHeading(page, section);
  for (let i = 0; i < 14 && !(await h.isVisible().catch(() => false)); i++) {
    await page.mouse.wheel(0, 1000);
    await page.waitForTimeout(400);
  }
  await expect(h, `the page should have a "${section}" block`).toBeVisible({ timeout: 15_000 });
  await h.scrollIntoViewIfNeeded();
}

/** Product names listed in the block with this heading. */
export async function sectionItems(page: Page, section: string): Promise<string[]> {
  return sectionHeading(page, section).evaluate((h, NAMES) => {
    for (let c: Element | null = h.parentElement; c; c = c.parentElement) {
      const names = [...c.querySelectorAll(NAMES)].map((a) => ((a as HTMLElement).innerText || (a as HTMLAnchorElement).title).trim()).filter(Boolean);
      if (names.length) return names;
    }
    return [];
  }, PRODUCT_NAMES);
}

/** Open again the n-th product this test opened (1 = the first). */
export async function reopenProduct(page: Page, n = 1): Promise<void> {
  const o = (openedByPage.get(page) ?? [])[n - 1];
  if (!o) throw new Error(`reopenProduct(${n}): only ${openedProducts(page).length} products were opened in this test`);
  await page.goto(o.url, { waitUntil: 'load' });
  await expectPageKind(page, 'product');
  await page.waitForTimeout(1500);
  openedByPage.set(page, [...(openedByPage.get(page) ?? []), o]);
}

/** No product is listed twice in the block with this heading. */
export async function sectionNoDuplicates(page: Page, section: string): Promise<void> {
  await scrollToSection(page, section);
  const items = (await sectionItems(page, section)).map(plain);
  const twice = [...new Set(items.filter((n, i) => items.indexOf(n) !== i))];
  expect(twice, `"${section}" lists these products more than once`).toEqual([]);
}
