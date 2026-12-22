// qa-forge-rules v8
/**
 * QA Forge rules library: reusable checks used by tests that QA Forge generates from AI test plans.
 * Added to the project (src/rules/qa-forge-rules.ts) automatically; safe to read and edit.
 * Every check fails with a message that says what was expected and what was found.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';

// ---------- site profile (G3) ----------
// How the checks recognise THIS site: "siteProfile" in qa-forge.project.json (QA Forge → Settings → Site profile).
// Anything not set uses these defaults (common shop platforms, English wording).
type PageRule = { url?: string; selector?: string };
type Profile = {
  pages: Partial<Record<'product' | 'category' | 'search' | 'home', PageRule>>;
  productCard: string;
  productName: string;
  addToCart: string;
  price: string;
  cookieButton?: string;
  brandWords: string[];
};
const DEFAULTS: Profile = {
  pages: {
    product: { selector: 'body.catalog-product-view, body.product-page, body.pdp, [itemtype*="schema.org/Product"]' },
    category: { selector: 'body.catalog-category-view, body.category-page, body.plp' },
    search: { url: '/search/', selector: 'body.catalogsearch-result-index, body.search-results' },
    home: { selector: 'body.cms-index-index, body.home-page' },
  },
  productCard: '.product-item, li.product, [class*="product-card"], [class*="productCard"], [class*="ProductCard"], [data-product-id], [data-sku], [data-product-sku], article[class*="product"]',
  productName: '.product-item-link, .product-item-name a, .product-name a, [class*="product-title"] a, [class*="productName"] a, h2 a, h3 a, h4 a, a[title]',
  addToCart: 'add to (cart|bag|basket)|أضف إلى (السلة|الحقيبة)|ajouter au panier|añadir al carrito|in den warenkorb',
  price: '(SAR|AED|USD|EUR|GBP|INR|QAR|KWD|BHD|OMR|EGP|\\$|€|£|₹|﷼|ر\\.س)\\s?\\d|\\d[\\d.,]*\\s?(SAR|AED|USD|EUR|GBP|INR|€|£|₹|﷼|ر\\.س)',
  brandWords: [],
};
let loaded: Profile | undefined;
/** The project's site profile with defaults for what is not set. */
export function siteProfile(): Profile {
  if (loaded) return loaded;
  let sp: Partial<Profile> = {};
  try {
    sp = (JSON.parse(readFileSync('qa-forge.project.json', 'utf8')) as { siteProfile?: Partial<Profile> }).siteProfile ?? {};
  } catch {
    /* no project file: defaults */
  }
  loaded = { ...DEFAULTS, ...sp, pages: { ...DEFAULTS.pages, ...(sp.pages ?? {}) }, brandWords: sp.brandWords ?? [] };
  return loaded;
}
const MAX_PATTERN = 300;
/** A pattern from the site profile; an invalid or very long one (could freeze the page) uses the default. */
const re = (src: string, fallback: string, flags = 'i'): RegExp => {
  try {
    if (src.length > MAX_PATTERN) throw new Error('too long');
    return new RegExp(src, flags);
  } catch {
    return new RegExp(fallback, flags);
  }
};

const norm = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
// Filler words only; the site's own name comes from the site profile (brandWords).
const STOP = new Set(['the', 'and', 'for', 'with', 'your', 'our', 'now', 'shop', 'all', 'buy', 'set', 'sets', 'cart', 'add', 'sale', 'sales', 'offer', 'offers', 'deal', 'deals', 'view', 'more', 'see', 'get', 'store', 'official', 'desktop', 'mobile', 'banner', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'website', 'main', 'new']);
/** Lower case without accents ("Café Crème" → "cafe creme"); the same on both sides of every comparison. */
const unaccent = (s: string): string => s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
/** Meaningful words (3+ letters, not filler), lower-case. "HB-Super-Summer-Sale" → super, summer, sale. */
export function words(s: string): string[] {
  // Phase 2.2: letters of every language (café, größe, товар, उत्पाद, 商品); accents ignored on both sides;
  // Chinese / Japanese / Korean have no spaces, so they are compared in pairs of characters.
  const out: string[] = [];
  for (const w of unaccent(norm(s).replace(/([a-z])([A-Z])/g, '$1 $2')).replace(/[®™©]/g, '').split(/[^\p{L}\p{N}]+/u)) {
    if (CJK.test(w)) for (let i = 0; i < Math.max(1, w.length - 1); i++) out.push(w.slice(i, i + 2));
    else if (w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)) out.push(w);
  }
  return [...new Set(out)];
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

/** The site's base path ("/store" for https://x.com/store/): environments that live under a sub-path. */
export function basePath(): string {
  try {
    return new URL(String(test.info().project.use.baseURL ?? '')).pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}
/** A site path under the base path ("/cart" → "/store/cart"); full URLs and paths already under it are kept. */
export function sitePath(path: string): string {
  if (/^https?:/i.test(path) || path.startsWith('#')) return path;
  const b = basePath();
  const p = path.startsWith('/') ? path : `/${path}`;
  return b && !(p === b || p.startsWith(`${b}/`)) ? `${b}${p}` : p;
}

export async function open(page: Page, path: string): Promise<void> {
  await page.goto(sitePath(path), { waitUntil: 'domcontentloaded' });
  await acceptCookies(page);
}

/**
 * Cookie banners: only buttons INSIDE a cookie / consent banner are pressed (a plain "OK" or "Agree" elsewhere
 * could accept terms on a checkout page); the site profile's own button first, then the most privacy-friendly
 * choice, in several languages. Same rule as QA Forge's "In this Chrome" runs.
 */
const CONSENT_BOX = '[id*="cookie" i],[class*="cookie" i],[id*="consent" i],[class*="consent" i],[id*="gdpr" i],[class*="gdpr" i],[id*="onetrust" i],[class*="onetrust" i],[id*="didomi" i],[class*="cmp" i],[id*="usercentrics" i],[aria-label*="cookie" i],[aria-label*="consent" i],[aria-describedby*="cookie" i]';
const COOKIE_CHOICES = [
  /^(accept )?(only )?(strictly )?necessary( cookies)?( only)?$|^reject( all)?$|^decline( all)?$|^deny$|^only essential/i,
  /^(alle )?ablehnen$|^nur notwendige|^tout refuser$|^refuser$|^rechazar( todo)?$|^solo necesarias|^rejeitar( tudo)?$|^رفض|^الضرورية فقط/i,
  /^(accept|accept all|accept cookies|allow all|agree|i agree|got it|ok|okay|alle akzeptieren|akzeptieren|tout accepter|accepter|aceptar( todo)?|aceitar( tudo)?|موافق|قبول|قبول الكل|स्वीकार करें)$/i,
];
export async function acceptCookies(page: Page): Promise<void> {
  const own = siteProfile().cookieButton;
  const tries: Locator[] = [
    ...(own ? [page.getByRole('button', { name: own, exact: true })] : []),
    ...COOKIE_CHOICES.map((name) => page.locator(CONSENT_BOX).getByRole('button', { name })),
  ];
  for (const [i, b] of tries.entries()) {
    const first = b.filter({ visible: true }).first();
    // the first try waits a moment for the banner to appear; the others are checked at once
    const shown = i === 0 ? await first.waitFor({ state: 'visible', timeout: 1500 }).then(() => true, () => false) : await first.isVisible().catch(() => false);
    if (shown) {
      await first.click({ timeout: 3000 }).catch(() => undefined);
      return;
    }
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
      const flat = (s: string): string => s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
      const want = flat(within);
      if (!want) return;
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

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The text as whole words ("Sale" does not match "Wholesale"), any language, case ignored. */
export const wordsRe = (text: string): RegExp => new RegExp(`(^|[^\\p{L}\\p{N}])${esc(norm(text))}($|[^\\p{L}\\p{N}])`, 'iu');

/**
 * Visible on the page as text, a placeholder (e.g. a search box hint), or a button/link/field name.
 * The text must appear as whole words; `exact` = an element's whole text is exactly this.
 */
export async function visible(page: Page, text: string, opts: { exact?: boolean } = {}): Promise<void> {
  if (!norm(text)) throw new Error('visible(): give the text to look for');
  const any = page
    .getByText(opts.exact ? text : wordsRe(text), { exact: opts.exact })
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
  return page.evaluate((pages) => {
    if (!document.body) return 'page' as const;
    const ld = [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent ?? '').join(' ');
    const is = (k: string): boolean => {
      const r = (pages as Record<string, { url?: string; selector?: string } | undefined>)[k];
      if (!r) return false;
      try {
        if (r.selector && document.querySelector(r.selector)) return true;
      } catch {
        /* bad selector */
      }
      try {
        if (r.url && r.url.length <= MAX_PATTERN && new RegExp(r.url, 'i').test(location.pathname)) return true;
      } catch {
        /* bad regex */
      }
      return false;
    };
    if (is('product') || /"@type"\s*:\s*"Product"/.test(ld)) return 'product' as const;
    if (is('search')) return 'search' as const;
    if (is('category')) return 'category' as const;
    if (is('home') || location.pathname === '/' || /^\/[a-z]{2}(-[a-z]{2})?\/?$/i.test(location.pathname)) return 'home' as const;
    return 'page' as const;
  }, siteProfile().pages).catch(() => 'page' as const);
}

export async function heading(page: Page): Promise<string> {
  return norm(await page.locator('h1').first().innerText({ timeout: 10_000 }).catch(() => ''));
}

export async function productNames(page: Page): Promise<string[]> {
  const p = siteProfile();
  return page.evaluate(({ CARD, NAME }) => [...(document.querySelector('main') ?? document.body).querySelectorAll(CARD)].map((c) => c.querySelector(NAME)?.textContent?.trim() ?? '').filter(Boolean).slice(0, 60), { CARD: p.productCard, NAME: p.productName });
}

// ---------- checks ----------

/**
 * The page's path is exactly this (under the site's base path; query ignored). For apps with hash routes give the
 * route too: "/#/orders" checks the path and the hash route.
 */
/**
 * A path part that changes on every visit (a sign-in page's "/referer/<the previous page, encoded>", session
 * tokens, UUIDs, long hex ids): it matches any value of the same kind. Readable names never count as changing.
 */
export function isChangingPart(part: string): boolean {
  if (part.length < 16 || !/^[A-Za-z0-9_\-+=%.~,]+$/.test(part)) return false;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(part)) return true;
  if (/^[0-9a-f]+$/i.test(part) && /\d/.test(part) && /[a-f]/i.test(part)) return true;
  const digits = (part.match(/\d/g) ?? []).length;
  return part.length >= 20 && /[A-Z]/.test(part) && /[a-z]/.test(part) && digits >= 2 && (part.match(/-/g) ?? []).length < 2;
}

/** Same page path, where parts that change on every visit may differ (trailing / ignored). */
export function samePagePath(want: string, got: string): boolean {
  const a = want.replace(/\/+$/, '').split('/');
  const b = got.replace(/\/+$/, '').split('/');
  return a.length === b.length && a.every((x, i) => x === b[i] || (isChangingPart(x) && isChangingPart(b[i])));
}

export async function landsOnPath(page: Page, path: string): Promise<void> {
  if (!norm(path)) throw new Error('landsOnPath(): give the path');
  const [p, route] = path.split('#');
  const wantPath = sitePath(p || '/').replace(/\/+$/, '') || '/';
  const want = wantPath + (route !== undefined ? `#${route}` : '');
  const got = (): string => {
    const u = new URL(page.url());
    return (u.pathname.replace(/\/+$/, '') || '/') + (route !== undefined ? `#${u.hash.slice(1).split('?')[0]}` : '');
  };
  // the page counts as `want` when only its changing parts differ; otherwise the report shows where it really is
  const seen = (): string => {
    const now = got();
    const [gp, gr] = now.split('#');
    return samePagePath(wantPath, gp) && (route === undefined || gr === route) ? want : now;
  };
  await expect.poll(seen, { message: `should land on ${want}` }).toBe(want);
}

export async function expectPageKind(page: Page, kind: string): Promise<void> {
  await expect.poll(() => pageKind(page), { message: `should be a ${kind} page` }).toBe(kind);
}

export async function headingContains(page: Page, text: string): Promise<void> {
  await expect(page.locator('h1').first(), `page heading should contain "${text}"`).toContainText(text, { ignoreCase: true });
}

export async function categoryHasProducts(page: Page): Promise<number> {
  const count = page.getByText(/showing \d+\s+(product|item|result)/i).first();
  const p = siteProfile();
  await expect.poll(async () => (await page.locator(`main :is(${p.productCard})`).filter({ visible: true }).count()) || (await page.getByRole('button', { name: re(p.addToCart, DEFAULTS.addToCart) }).filter({ visible: true }).count()), { message: 'listing should show products', timeout: 15_000 }).toBeGreaterThan(0);
  const n = Number(((await count.innerText().catch(() => '')).match(/\d+/) ?? ['0'])[0]);
  test.info().annotations.push({ type: 'products', description: String(n || 'shown') });
  return n;
}

export async function categoryContainsProduct(page: Page, name: string): Promise<void> {
  const names = await productNames(page);
  const want = words(name);
  // a name with no comparable words is compared as a whole (never an automatic pass)
  const flat = (s: string): string => unaccent(s).replace(/[^\p{L}\p{N}]/gu, '');
  const hit = want.length ? names.find((n) => overlap(want, words(n)).length >= Math.min(2, want.length)) : flat(name) ? names.find((n) => flat(n).includes(flat(name)) || flat(name).includes(flat(n))) : undefined;
  expect(hit, `listing should include a product like "${name}" (first products: ${names.slice(0, 5).join(' | ')})`).toBeTruthy();
}

export async function productTitleMatches(page: Page, text: string): Promise<void> {
  await expectPageKind(page, 'product');
  const h = await heading(page);
  expect(overlap(words(text), words(h)).length, `product "${h}" should match "${text}"`).toBeGreaterThan(0);
}

export async function productBuyable(page: Page): Promise<void> {
  const p = siteProfile();
  await expect(page.locator('main').getByText(re(p.price, DEFAULTS.price, '')).first(), 'product should show a price').toBeVisible();
  await expect(page.locator('main').getByRole('button', { name: re(p.addToCart, DEFAULTS.addToCart) }).first(), 'product should be buyable').toBeVisible();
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
  // The heading and the path only: the page title usually carries the site name, which matches every banner.
  // Words of 4+ letters, and not the site's own name (from the host name).
  const brand = [...words(new URL(page.url()).hostname.replace(/^www\./, '').replace(/\.[a-z.]+$/, '').replace(/[.-]/g, ' ')), ...siteProfile().brandWords.map((w) => w.toLowerCase())];
  const landing = words(`${h} ${decodeURIComponent(new URL(page.url()).pathname).replace(/[-_/]/g, ' ')}`).filter((w) => w.length >= 4 && !overlap([w], brand).length);
  const reasons: string[] = [];
  if (!GENERIC.test(b.linkText.trim()) && overlap(words(b.linkText), landing).length) reasons.push(`heading/URL contains the button text "${b.linkText}"`);
  const bannerWords = words(`${b.bannerText} ${(b.imageFiles ?? []).join(' ')}`).filter((w) => w.length >= 4 && !overlap([w], brand).length);
  const shared = overlap(bannerWords, landing);
  if (shared.length) reasons.push(`${kind} page shares "${shared.join(', ')}" with the banner`);
  if (!reasons.length && kind === 'category') {
    const names = await productNames(page);
    void title;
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
            const kind = await pageKind(page);
            if (kind === 'category' || kind === 'search') await categoryHasProducts(page);
            // said in the report, not skipped silently
            else test.info().annotations.push({ type: 'not checked', description: `"${b.linkText}": products not checked, it opened a ${kind} page, not a listing` });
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
  for (let i = 0; i < 6; i++) await scrollStep(page); // lazy blocks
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
    { within: within ?? '', done, CARDS: siteProfile().productCard, NAMES: siteProfile().productName },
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
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined); // the shop saves "recently viewed" after the page loads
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

/**
 * One scroll down, then wait for the page to react (two animation frames and any lazy content it asked for),
 * never a fixed time (GAP-3).
 */
async function scrollStep(page: Page): Promise<void> {
  await page.mouse.wheel(0, 900);
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await page.waitForLoadState('domcontentloaded');
}

/** Scroll down until the block with this heading shows (such blocks often load late). */
export async function scrollToSection(page: Page, section: string): Promise<void> {
  const h = sectionHeading(page, section);
  // retried by Playwright with growing pauses until the block shows (each try scrolls one screen further)
  await expect(async () => {
    if (await h.isVisible().catch(() => false)) return;
    await scrollStep(page);
    await expect(h).toBeVisible({ timeout: 1_000 });
  }, `the page should have a "${section}" block`).toPass({ timeout: 30_000, intervals: [250, 500, 1_000] });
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
  }, siteProfile().productName);
}

/** Open again the n-th product this test opened (1 = the first). */
export async function reopenProduct(page: Page, n = 1): Promise<void> {
  const o = (openedByPage.get(page) ?? [])[n - 1];
  if (!o) throw new Error(`reopenProduct(${n}): only ${openedProducts(page).length} products were opened in this test`);
  await page.goto(o.url, { waitUntil: 'load' });
  await expectPageKind(page, 'product');
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined);
  openedByPage.set(page, [...(openedByPage.get(page) ?? []), o]);
}

/** No product is listed twice in the block with this heading. */
export async function sectionNoDuplicates(page: Page, section: string): Promise<void> {
  await scrollToSection(page, section);
  const items = (await sectionItems(page, section)).map(plain);
  expect(items.length, `"${section}" should list products (it is empty, so "no duplicates" proves nothing)`).toBeGreaterThan(0);
  const twice = [...new Set(items.filter((n, i) => items.indexOf(n) !== i))];
  expect(twice, `"${section}" lists these products more than once`).toEqual([]);
}

// ---------- general steps for any site (v5, G4): forms, web apps, banking, content ----------

/** A form field by its label, placeholder or accessible name. */
export function field(page: Page, name: string): Locator {
  return page
    .getByLabel(name, { exact: true })
    .or(page.getByPlaceholder(name, { exact: true }))
    .or(page.getByRole('combobox', { name, exact: true }))
    .or(page.getByRole('textbox', { name, exact: true }))
    .or(page.getByRole('checkbox', { name, exact: true }))
    .or(page.getByRole('switch', { name, exact: true }))
    .filter({ visible: true })
    .first();
}

export async function select(page: Page, name: string, option: string): Promise<void> {
  const f = field(page, name);
  if ((await f.evaluate((e) => e.tagName).catch(() => '')) === 'SELECT') await f.selectOption({ label: option }).catch(() => f.selectOption(option));
  else {
    // custom dropdowns: open it, then pick the option by its text
    await f.click();
    await page.getByRole('option', { name: option }).or(page.getByText(option, { exact: true })).filter({ visible: true }).first().click();
  }
}

export async function check(page: Page, name: string, on = true): Promise<void> {
  const f = field(page, name);
  await f.setChecked(on);
  if (on) await expect(f, `"${name}" should be ticked`).toBeChecked();
  else await expect(f, `"${name}" should not be ticked`).not.toBeChecked();
}

export async function hover(page: Page, text: string): Promise<void> {
  await (await target(page, text)).hover();
}

/** Click a link that opens a new tab; returns that tab (the next steps run there). */
export async function clickNewTab(page: Page, text: string): Promise<Page> {
  const [tab] = await Promise.all([page.context().waitForEvent('page'), (await target(page, text)).click()]);
  await tab.waitForLoadState('domcontentloaded');
  return tab;
}

/** An embedded frame by its title, name or part of its address. */
function frame(page: Page, which: string) {
  const w = which.replace(/"/g, '\\"');
  return page.frameLocator(`iframe[title*="${w}" i], iframe[name*="${w}" i], iframe[src*="${w}" i]`).first();
}
export async function clickInFrame(page: Page, which: string, text: string): Promise<void> {
  const f = frame(page, which);
  await f.getByRole('button', { name: text }).or(f.getByRole('link', { name: text })).or(f.getByText(text, { exact: true })).first().click();
}
export async function fillInFrame(page: Page, which: string, name: string, value: string): Promise<void> {
  const f = frame(page, which);
  await f.getByLabel(name).or(f.getByPlaceholder(name)).first().fill(value);
}

export async function urlContains(page: Page, text: string): Promise<void> {
  if (!norm(text)) throw new Error('urlContains(): give the text');
  await expect.poll(() => decodeURIComponent(page.url()), { message: `the address should contain "${text}"` }).toContain(text);
}

export async function titleContains(page: Page, text: string): Promise<void> {
  if (!norm(text)) throw new Error('titleContains(): give the text');
  await expect(page, `the page title should contain "${text}"`).toHaveTitle(new RegExp(esc(text), 'i'));
}

/** The block (section, dialog, form, region) whose heading or label is `region` contains the text. */
export async function textIn(page: Page, region: string, text: string): Promise<void> {
  const r = page
    .getByRole('dialog', { name: region })
    .or(page.getByRole('region', { name: region }))
    .or(page.getByRole('form', { name: region }))
    .or(page.locator('section, article, aside, form, [class*="card"], [class*="panel"], div').filter({ has: page.getByRole('heading', { name: region }) }).last())
    .filter({ visible: true })
    .first();
  await expect(r, `"${region}" should contain "${text}"`).toContainText(wordsRe(text));
}

export async function countAtLeast(page: Page, text: string, n: number): Promise<void> {
  const all = page.getByText(wordsRe(text)).or(page.getByRole('link', { name: text })).or(page.getByRole('button', { name: text })).filter({ visible: true });
  await expect.poll(() => all.count(), { message: `at least ${n} visible "${text}"` }).toBeGreaterThanOrEqual(n);
}

/** A spinner, toast or dialog with this text goes away. */
export async function waitGone(page: Page, text: string): Promise<void> {
  await expect(page.getByText(text).filter({ visible: true }), `"${text}" should disappear`).toHaveCount(0, { timeout: 30_000 });
}

/** The field shows a validation error: aria-invalid, the browser's own check, or an error text next to it. */
export async function fieldError(page: Page, name: string, text?: string): Promise<void> {
  const f = field(page, name);
  await expect
    .poll(
      async () =>
        f.evaluate((el, want0) => {
          // Without an expected text: invalid or an error box. With one: that text is shown (never an empty message).
          const low = (s: string): string => s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
          const want = low(want0);
          const e = el as HTMLInputElement;
          const msg = low(`${e.validationMessage ?? ''} ${document.getElementById(e.getAttribute('aria-describedby') ?? '')?.textContent ?? ''}`);
          const invalid = e.getAttribute('aria-invalid') === 'true' || (typeof e.checkValidity === 'function' && !e.checkValidity());
          const err = e.closest('.field, .form-group, label, div')?.querySelector('[role="alert"], .error, [class*="error"], .invalid-feedback, .mage-error');
          return want ? msg.includes(want) || low(err?.textContent ?? '').includes(want) : invalid || !!err;
        }, text ?? ''),
      { message: `"${name}" should show an error${text ? ` "${text}"` : ''}` },
    )
    .toBe(true);
}

/** A table row contains all these cell texts. */
export async function tableHas(page: Page, cells: string[]): Promise<void> {
  let row = page.getByRole('row');
  for (const c of cells) row = row.filter({ hasText: wordsRe(c) });
  await expect(row.first(), `a table row should contain ${cells.map((c) => `"${c}"`).join(', ')}`).toBeVisible();
}

/** Clicking this starts a download (optionally with this in the file name). */
export async function download(page: Page, text: string, file?: string): Promise<void> {
  const [d] = await Promise.all([page.waitForEvent('download'), (await target(page, text)).click()]);
  if (file) expect(d.suggestedFilename(), `downloaded file should be named like "${file}"`).toContain(file);
}
