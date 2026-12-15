/**
 * The QA Forge rules (src/rules-runtime/qa-forge-rules.ts) for running inside the page, used when tests run in
 * a Chrome tab group (plan 1C). Same decisions as the Playwright version, written against the DOM:
 * finding elements by their visible name, and the checks (page kind, heading, banner landing, images…).
 * Every check returns { ok, message } so the caller can retry until a timeout, like Playwright's expect.
 */

export interface RuleResult {
  ok: boolean;
  message: string;
}

const norm = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
const STOP = new Set(['the', 'and', 'for', 'with', 'your', 'our', 'now', 'shop', 'all', 'buy', 'set', 'sets', 'toy', 'toys', 'cart', 'add', 'sale', 'sales', 'offer', 'offers', 'deal', 'deals', 'view', 'more', 'see', 'get', 'lego', 'store', 'official', 'certified', 'ksa', 'desktop', 'mobile', 'banner', 'jpg', 'png', 'webp', 'website', 'main', 'hb']);

export function words(s: string): string[] {
  return [...new Set(norm(s).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[®™©]/g, '').split(/[^a-z0-9؀-ۿ]+/).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)))];
}
const stem = (a: string, b: string): number => {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
};
export const overlap = (a: string[], b: string[]): string[] => a.filter((w) => b.some((x) => x.startsWith(w) || w.startsWith(x) || stem(w, x) >= 5));
const GENERIC = /^(shop now|shop|buy now|learn more|discover|explore|see more|view all|view more|more|go|click here|order now)$/i;

const visible = (el: Element): boolean => {
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  const st = el.ownerDocument.defaultView?.getComputedStyle(el);
  return !st || (st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0');
};
const text = (el: Element): string => norm((el as HTMLElement).innerText ?? el.textContent ?? '');

/** The accessible name, simplified: aria-label, labels, placeholder, alt, title, then the text. */
export function accName(el: Element): string {
  const doc = el.ownerDocument;
  const aria = el.getAttribute('aria-label');
  if (aria) return norm(aria);
  const by = el.getAttribute('aria-labelledby');
  if (by) return norm(by.split(/\s+/).map((id) => doc.getElementById(id)?.textContent ?? '').join(' '));
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    const lab = el.labels?.[0];
    if (lab) return norm(lab.textContent);
    if ('placeholder' in el && el.placeholder) return norm(el.placeholder);
    return norm(el.getAttribute('title'));
  }
  const t = text(el);
  if (t) return t;
  const img = el.querySelector('img[alt]');
  return norm(img?.getAttribute('alt') ?? el.getAttribute('title'));
}

const CLICKABLE = 'a[href],button,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="option"],[role="combobox"],[role="textbox"],[role="searchbox"],input:not([type="hidden"]),textarea,summary';
const FIELDS = 'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]),textarea,select,[role="combobox"],[role="textbox"],[role="searchbox"]';

const flat = (s: string): string => s.toLowerCase().replace(/[^a-z0-9؀-ۿ]/g, '');

/** The smallest elements that show `within` (as text, image alt or image file name): where a banner is. */
function anchors(doc: Document, within: string): Element[] {
  const want = flat(within);
  const imgs = [...doc.querySelectorAll('img')].filter((i) => flat(`${i.alt} ${decodeURIComponent((i.currentSrc || i.src).split('/').pop() ?? '')}`).includes(want));
  const texts = [...doc.querySelectorAll('body *')].filter((e) => flat(text(e)).includes(want) && ![...e.children].some((c) => flat(text(c)).includes(want)));
  return [...imgs, ...texts];
}

/**
 * A visible link / button / text box whose name is `name` (exact first, then ignoring case). With `within`:
 * the one nearest to where `within` is shown (e.g. "Shop now" on the Brick Friday banner, not the first "Shop now").
 */
export function findTarget(doc: Document, name: string, within?: string): Element | null {
  const n = norm(name);
  const all = [...doc.querySelectorAll(CLICKABLE)].filter(visible);
  const named = all.filter((e) => accName(e) === n);
  const cands = named.length ? named : all.filter((e) => accName(e).toLowerCase() === n.toLowerCase());
  if (!within) return cands[0] ?? null;
  for (const a of anchors(doc, within)) {
    for (let p: Element | null = a; p && p !== doc.documentElement; p = p.parentElement) {
      const hit = cands.find((c) => p!.contains(c));
      if (hit) return hit;
    }
  }
  return null;
}

/** A visible field by its label, placeholder or name. */
export function findField(doc: Document, name: string): Element | null {
  const n = norm(name).toLowerCase();
  const all = [...doc.querySelectorAll(FIELDS)].filter(visible);
  return all.find((e) => accName(e).toLowerCase() === n) ?? all.find((e) => norm((e as HTMLInputElement).placeholder).toLowerCase() === n) ?? null;
}

export function pageKind(doc: Document, loc: { pathname: string }): 'product' | 'category' | 'search' | 'home' | 'page' {
  const cls = doc.body.className;
  const ld = [...doc.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent ?? '').join(' ');
  if (/catalog-product-view|product-page|pdp/.test(cls) || /"@type"\s*:\s*"Product"/.test(ld)) return 'product';
  if (/catalogsearch|search-results/.test(cls) || /\/search\//.test(loc.pathname)) return 'search';
  if (/catalog-category-view|category-page|plp/.test(cls)) return 'category';
  if (/cms-index-index|home-page/.test(cls)) return 'home';
  return 'page';
}

export const heading = (doc: Document): string => {
  const h = doc.querySelector('h1');
  return h ? text(h) : '';
};

export const productNames = (doc: Document): string[] =>
  [...doc.querySelectorAll('main .product-item-link, main .product-item-name a, main li h3 a, main li h2 a')].map(text).filter(Boolean).slice(0, 60);

const ok = (message = ''): RuleResult => ({ ok: true, message });
const fail = (message: string): RuleResult => ({ ok: false, message });

export function ruleVisible(doc: Document, t: string): RuleResult {
  const n = norm(t).toLowerCase();
  const hit =
    [...doc.querySelectorAll(FIELDS)].some((e) => visible(e) && norm((e as HTMLInputElement).placeholder).toLowerCase() === n) ||
    [...doc.querySelectorAll(CLICKABLE)].some((e) => visible(e) && accName(e).toLowerCase() === n) ||
    // The page's rendered text (innerText leaves out hidden elements), so text split across elements
    // ("<b>Bum</b>blebee") still matches, like Playwright's getByText.
    norm((doc.body as HTMLElement).innerText ?? doc.body.textContent).toLowerCase().includes(n);
  return hit ? ok() : fail(`"${t}" should be visible`);
}

export function ruleHeadingContains(doc: Document, t: string): RuleResult {
  const h = heading(doc);
  return h.toLowerCase().includes(norm(t).toLowerCase()) ? ok() : fail(`page heading should contain "${t}" (it is "${h || 'none'}")`);
}

export function rulePageKind(doc: Document, loc: { pathname: string }, kind: string): RuleResult {
  const k = pageKind(doc, loc);
  return k === kind ? ok() : fail(`should be a ${kind} page (it is a ${k} page)`);
}

export function ruleCategoryHasProducts(doc: Document): RuleResult {
  const btn = [...doc.querySelectorAll('main button, main [role="button"]')].find((b) => visible(b) && /add to (cart|bag)/i.test(accName(b)));
  return btn ? ok() : fail('listing should show products');
}

export function ruleCategoryContainsProduct(doc: Document, name: string): RuleResult {
  const names = productNames(doc);
  const want = words(name);
  const hit = names.find((n) => overlap(want, words(n)).length >= Math.min(2, want.length));
  return hit ? ok(hit) : fail(`listing should include a product like "${name}" (first products: ${names.slice(0, 5).join(' | ')})`);
}

export function ruleProductTitleMatches(doc: Document, loc: { pathname: string }, t: string): RuleResult {
  const k = pageKind(doc, loc);
  if (k !== 'product') return fail(`should be a product page (it is a ${k} page)`);
  const h = heading(doc);
  return overlap(words(t), words(h)).length ? ok() : fail(`product "${h}" should match "${t}"`);
}

export function ruleProductBuyable(doc: Document): RuleResult {
  const main = doc.querySelector('main') ?? doc.body;
  const price = /(SAR|USD|\$|€|£|₹)\s?\d/.test(text(main));
  const add = [...main.querySelectorAll('button,[role="button"]')].some((b) => visible(b) && /add to (cart|bag)/i.test(accName(b)));
  return price && add ? ok() : fail(!price ? 'product should show a price' : 'product should be buyable');
}

export interface Banner {
  bannerText: string;
  linkText: string;
  href: string;
  imageFiles: string[];
}

/** The tester's banner rule: the landing page matches the banner by button text, banner words, product or listing. */
export function ruleLandingMatches(doc: Document, loc: { pathname: string; href: string }, b: { linkText: string; bannerText: string; imageFiles?: string[] }): RuleResult {
  const kind = pageKind(doc, loc);
  const h = heading(doc);
  const title = norm(doc.title);
  const landing = words(`${h} ${title} ${decodeURIComponent(loc.pathname).replace(/[-/]/g, ' ')}`);
  const reasons: string[] = [];
  if (!GENERIC.test(b.linkText.trim()) && overlap(words(b.linkText), landing).length) reasons.push(`heading/URL contains the button text "${b.linkText}"`);
  const bannerWords = words(`${b.bannerText} ${(b.imageFiles ?? []).join(' ')}`);
  const shared = overlap(bannerWords, landing);
  if (shared.length) reasons.push(`${kind} page shares "${shared.join(', ')}" with the banner`);
  if (!reasons.length && kind === 'category') {
    const p = productNames(doc).find((n) => overlap(bannerWords, words(n)).length >= 1);
    if (p) reasons.push(`listing includes "${p}" named on the banner`);
  }
  return reasons.length
    ? ok(reasons.join('; '))
    : fail(`"${b.linkText}" on banner "${b.bannerText.slice(0, 80)}"${b.imageFiles?.length ? ` (image ${b.imageFiles[0]})` : ''} opened ${kind} page "${h || title}" (${loc.pathname}), which doesn't match the banner by button text, banner words, product or listing.`);
}

export function ruleImagesHaveAlt(doc: Document): RuleResult {
  const bad = [...doc.querySelectorAll('main img')]
    .filter((i) => i.getBoundingClientRect().width > 100)
    .filter((i) => !(i as HTMLImageElement).alt.trim() || /^(image|img|banner|desktop banner|mobile banner|photo|picture)$/i.test((i as HTMLImageElement).alt.trim()))
    .map((i) => `${((i as HTMLImageElement).currentSrc || (i as HTMLImageElement).src).split('/').pop()} alt="${(i as HTMLImageElement).alt}"`);
  return bad.length ? fail(`images without a descriptive alt text: ${bad.join(', ')}`) : ok();
}

export function ruleImagesLoad(doc: Document): RuleResult {
  const broken = [...doc.querySelectorAll('main img')]
    .filter((i) => i.getBoundingClientRect().width > 0 && (i as HTMLImageElement).loading !== 'lazy' && (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth === 0)
    .map((i) => (i as HTMLImageElement).currentSrc || (i as HTMLImageElement).src);
  return broken.length ? fail(`images that failed to load: ${broken.join(', ')}`) : ok();
}

/** Every visible button/link on the page's banners (wide picture + a link), innermost blocks only. */
export function bannerButtons(doc: Document, viewportWidth: number): Banner[] {
  const blocks = [...doc.querySelectorAll('[class*="banner"], [class*="hero"], [class*="slide"], [id*="hero"]')].filter(
    (b) => visible(b) && b.getBoundingClientRect().height > 150 && [...b.querySelectorAll('img')].some((i) => i.getBoundingClientRect().width >= viewportWidth * 0.4) && [...b.querySelectorAll('a[href]')].some(visible),
  );
  const inner = blocks.filter((b) => !blocks.some((o) => o !== b && b.contains(o)));
  const out: Banner[] = [];
  const seen = new Set<string>();
  for (const b of inner) {
    const t = text(b);
    const imgs = [...b.querySelectorAll('img')].map((i) => decodeURIComponent(((i as HTMLImageElement).currentSrc || (i as HTMLImageElement).src).split('?')[0].split('/').pop() ?? ''));
    for (const a of [...b.querySelectorAll('a[href]')].filter(visible) as HTMLAnchorElement[]) {
      const linkText = norm(a.innerText || a.getAttribute('aria-label'));
      const key = `${linkText}|${a.href}`;
      if (!linkText || !/^https?:/.test(a.href) || seen.has(key)) continue;
      seen.add(key);
      out.push({ bannerText: t.slice(0, 200), linkText, href: a.href, imageFiles: imgs });
    }
  }
  return out;
}

// ---------- "any product" flows (same as the rules library v4) ----------
export const PRODUCT_CARDS = '.product-item, li.product, [class*="product-card"], [class*="productCard"], [class*="ProductCard"], [data-product-id], [data-sku], [data-product-sku], article[class*="product"]';
export const PRODUCT_NAMES = '.product-item-link, .product-item-name a, .product-name a, [class*="product-title"] a, [class*="productName"] a, h2 a, h3 a, h4 a, a[title]';
const plainName = (s: string): string => s.replace(/[®™©]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

function sectionHeadingEl(doc: Document, section: string): Element | undefined {
  return [...doc.querySelectorAll('h1,h2,h3,h4,strong,.block-title,[class*="title"]')].find((e) => plainName((e as HTMLElement).innerText ?? e.textContent ?? '') === plainName(section));
}

/** A product on the page this test has not opened yet (`within`: only in the block with this heading). */
export function pickProduct(doc: Document, within: string | undefined, done: string[]): { name: string; href: string } | { error: string } {
  let scope: Element = doc.body;
  if (within) {
    const h = sectionHeadingEl(doc, within);
    if (!h) return { error: `no block with the heading "${within}" on the page` };
    for (let c: Element | null = h; c; c = c.parentElement) if (c.querySelectorAll(PRODUCT_CARDS).length) { scope = c; break; }
  }
  const seen = done.map(plainName);
  for (const c of scope.querySelectorAll(PRODUCT_CARDS)) {
    if (c.closest('header, nav, footer, [class*="minicart"]')) continue;
    const nameEl = c.querySelector(PRODUCT_NAMES) as HTMLAnchorElement | null;
    const real = (a: HTMLAnchorElement | null): boolean => !!a && /^https?:/.test(a.href) && !/#$/.test(a.href);
    const link = real(nameEl) ? nameEl : ([...c.querySelectorAll('a[href]')] as HTMLAnchorElement[]).find(real) ?? null;
    const name = (nameEl?.textContent || nameEl?.title || '').replace(/\s+/g, ' ').trim();
    if (link?.href && name && !seen.includes(plainName(name))) return { name, href: link.href };
  }
  return { error: `no product${within ? ` in "${within}"` : ''} that this test has not opened yet` };
}

/** Product names in the block with this heading, or null when there is no such block. */
export function sectionItems(doc: Document, section: string): string[] | null {
  const h = sectionHeadingEl(doc, section);
  if (!h) return null;
  for (let c: Element | null = h.parentElement; c; c = c.parentElement) {
    const names = [...c.querySelectorAll(PRODUCT_NAMES)].map((a) => (a.textContent || (a as HTMLAnchorElement).title).replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (names.length) return names;
  }
  return [];
}

export function ruleSectionShows(doc: Document, section: string, want: string[]): RuleResult {
  const items = sectionItems(doc, section);
  if (!items) return fail(`the page should have a "${section}" block`);
  const have = items.map(plainName).join(' | ');
  const missing = want.filter((n) => !have.includes(plainName(n)));
  return missing.length ? fail(`"${section}" should list ${missing.join(', ')}; it lists ${items.slice(0, 8).join(', ') || 'nothing'}`) : ok();
}

export function ruleSectionNoDuplicates(doc: Document, section: string): RuleResult {
  const items = sectionItems(doc, section);
  if (!items) return fail(`the page should have a "${section}" block`);
  const p = items.map(plainName);
  const twice = [...new Set(p.filter((n, i) => p.indexOf(n) !== i))];
  return twice.length ? fail(`"${section}" lists these products more than once: ${twice.join(', ')}`) : ok();
}
