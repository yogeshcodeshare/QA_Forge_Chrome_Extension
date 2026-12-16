/**
 * The QA Forge rules (src/rules-runtime/qa-forge-rules.ts) for running inside the page, used when tests run in
 * a Chrome tab group (plan 1C). Same decisions as the Playwright version, written against the DOM:
 * finding elements by their visible name, and the checks (page kind, heading, banner landing, images…).
 * Every check returns { ok, message } so the caller can retry until a timeout, like Playwright's expect.
 */

import { DEFAULT_PROFILE, effectiveProfile, pageKindBy, safeRegExp, type SiteProfile } from './siteProfile';

export interface RuleResult {
  ok: boolean;
  message: string;
}

const norm = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
// Filler words only; the site's own name comes from the site profile (brandWords), not from this list.
const STOP = new Set(['the', 'and', 'for', 'with', 'your', 'our', 'now', 'shop', 'all', 'buy', 'set', 'sets', 'cart', 'add', 'sale', 'sales', 'offer', 'offers', 'deal', 'deals', 'view', 'more', 'see', 'get', 'store', 'official', 'desktop', 'mobile', 'banner', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'website', 'main', 'new']);

/** G3: the project's site profile (set by the player from each message); defaults until then. */
let P = effectiveProfile(null);
export function setProfile(p: SiteProfile | null | undefined): void {
  P = effectiveProfile(p);
}
export const profile = (): ReturnType<typeof effectiveProfile> => P;
const addRe = (): RegExp => safeRegExp(P.addToCart, DEFAULT_PROFILE.addToCart);

/** Lower case without accents ("Café Crème" → "cafe creme"); the same on both sides of every comparison. */
const plain = (s: string): string => s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
export function words(s: string): string[] {
  // Phase 2.2: letters of every language (café, größe, товар, उत्पाद, 商品); accents ignored on both sides;
  // Chinese / Japanese / Korean have no spaces, so they are compared in pairs of characters.
  const out: string[] = [];
  for (const w of plain(norm(s).replace(/([a-z])([A-Z])/g, '$1 $2')).replace(/[®™©]/g, '').split(/[^\p{L}\p{N}]+/u)) {
    if (CJK.test(w)) for (let i = 0; i < Math.max(1, w.length - 1); i++) out.push(w.slice(i, i + 2));
    else if (w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)) out.push(w);
  }
  return [...new Set(out)];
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

const flat = (s: string): string => plain(s).replace(/[^\p{L}\p{N}]/gu, '');

/** The smallest elements that show `within` (as text, image alt or image file name): where a banner is. */
function anchors(doc: Document, within: string): Element[] {
  const want = flat(within);
  if (!want) return []; // nothing to look for: never "found everywhere"
  const imgs = [...doc.querySelectorAll('img')].filter((i) => flat(`${i.alt} ${decodeURIComponent((i.currentSrc || i.src).split('/').pop() ?? '')}`).includes(want));
  const texts = [...doc.querySelectorAll('body *')].filter((e) => flat(text(e)).includes(want) && ![...e.children].some((c) => flat(text(c)).includes(want)));
  return [...imgs, ...texts];
}

/**
 * A visible link / button / text box whose name is `name` (exact first, then ignoring case). With `within`:
 * the one nearest to where `within` is shown (e.g. "Shop now" on the Brick Friday banner, not the first "Shop now").
 */
/**
 * Phase 2.11: cookie banners. Only buttons INSIDE a cookie / consent banner are pressed (a plain "OK" or "Agree"
 * elsewhere could accept terms on a checkout page); the most privacy-friendly choice first, in several languages.
 */
export const CONSENT_BOX = '[id*="cookie" i],[class*="cookie" i],[id*="consent" i],[class*="consent" i],[id*="gdpr" i],[class*="gdpr" i],[id*="onetrust" i],[class*="onetrust" i],[id*="didomi" i],[class*="cmp" i],[id*="usercentrics" i],[aria-label*="cookie" i],[aria-label*="consent" i],[aria-describedby*="cookie" i]';
export const COOKIE_CHOICES = [
  /^(accept )?(only )?(strictly )?necessary( cookies)?( only)?$|^reject( all)?$|^decline( all)?$|^deny$|^only essential/i,
  /^(alle )?ablehnen$|^nur notwendige|^tout refuser$|^refuser$|^rechazar( todo)?$|^solo necesarias|^rejeitar( tudo)?$|^رفض|^الضرورية فقط/i,
  /^(accept|accept all|accept cookies|allow all|agree|i agree|got it|ok|okay|alle akzeptieren|akzeptieren|tout accepter|accepter|aceptar( todo)?|aceitar( tudo)?|موافق|قبول|قبول الكل|स्वीकार करें)$/i,
];

/**
 * Marketing pop-ups ("Spin & Win!", newsletter, discount offers) that cover the page. Same rule as the template's
 * src/fixtures/popups.ts: a dialog with promo words, a close button and NO password field (a sign-in window or a
 * dialog the test opened itself is left alone).
 */
export const PROMO_WORDS =
  /\b(spin|wheel|win|winner|prize|newsletter|coupon|discount|promo code|exclusive offer)\b|\d+ ?% ?off\b|خصم|جائزة|اربح|النشرة|كوبون|remise|réduction|gagne[rz]?\b|descuento|cupón|gana[r]?\b|rabatt|gutschein|gewinn|छूट|इनाम/i;
export const CLOSE_WORDS =
  /^\s*(close|close dialog|close popup|close modal|dismiss|no thanks|no, thanks|not now|maybe later|skip|×|✕|✖|x|إغلاق|لا شكرا|fermer|non merci|cerrar|no gracias|schließen|nein danke|बंद करें)\s*$/i;
export function findPopupClose(doc: Document): Element | null {
  // the dialog element itself may have no size (pop-up widgets): its close button must be visible
  for (const d of doc.querySelectorAll('[role="dialog"], [aria-modal="true"], dialog[open]')) {
    if (d.querySelector('input[type="password"]') || !PROMO_WORDS.test(text(d))) continue;
    const btn = [...d.querySelectorAll('button, [role="button"]')].find((b) => visible(b) && CLOSE_WORDS.test(accName(b)));
    if (btn) return btn;
  }
  return null;
}

/** The cookie-banner button to press, or null (the site profile's own button may be anywhere on the page). */
export function findCookieButton(doc: Document, own?: string): Element | null {
  const buttons = (scope: ParentNode): Element[] => [...scope.querySelectorAll('button, [role="button"], a[href="#"], input[type="button"], input[type="submit"]')].filter(visible);
  if (own) {
    const hit = buttons(doc).find((b) => norm(accName(b)).toLowerCase() === norm(own).toLowerCase());
    if (hit) return hit;
  }
  const inBanner = [...doc.querySelectorAll(CONSENT_BOX)].filter(visible).flatMap((box) => buttons(box));
  for (const re of COOKIE_CHOICES) {
    const hit = inBanner.find((b) => re.test(norm(accName(b) || (b as HTMLInputElement).value || '')));
    if (hit) return hit;
  }
  return null;
}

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
  return pageKindBy(P, doc, loc.pathname);
}

export const heading = (doc: Document): string => {
  const h = doc.querySelector('h1');
  return h ? text(h) : '';
};

export const productNames = (doc: Document): string[] =>
  [...(doc.querySelector('main') ?? doc.body).querySelectorAll(P.productCard)].map((c) => c.querySelector(P.productName)).filter((a): a is Element => !!a).map(text).filter(Boolean).slice(0, 60);

const ok = (message = ''): RuleResult => ({ ok: true, message });
const fail = (message: string): RuleResult => ({ ok: false, message });

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The text as whole words ("Sale" does not match "Wholesale"), any language, case ignored. */
export const wordsRe = (t: string): RegExp => new RegExp(`(^|[^\\p{L}\\p{N}])${esc(norm(t))}($|[^\\p{L}\\p{N}])`, 'iu');

export function ruleVisible(doc: Document, t: string, exact = false): RuleResult {
  const n = norm(t).toLowerCase();
  if (!n) return fail('give the text to look for');
  const re = wordsRe(t);
  const hit =
    [...doc.querySelectorAll(FIELDS)].some((e) => visible(e) && norm((e as HTMLInputElement).placeholder).toLowerCase() === n) ||
    [...doc.querySelectorAll(CLICKABLE)].some((e) => visible(e) && accName(e).toLowerCase() === n) ||
    (exact
      ? [...doc.body.querySelectorAll('*')].some((e) => visible(e) && norm((e as HTMLElement).innerText).toLowerCase() === n)
      : // The page's rendered text (innerText leaves out hidden elements), so text split across elements
        // ("<b>Bum</b>blebee") still matches, like Playwright's getByText; whole words only.
        re.test(norm((doc.body as HTMLElement).innerText ?? doc.body.textContent)));
  return hit ? ok() : fail(`"${t}" should be visible${exact ? ' (exactly this text)' : ''}`);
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
  const main = doc.querySelector('main') ?? doc.body;
  const cards = [...main.querySelectorAll(P.productCard)].filter(visible).length;
  const btn = [...main.querySelectorAll('button, [role="button"], a')].find((b) => visible(b) && addRe().test(accName(b)));
  return cards || btn ? ok(`${cards} products`) : fail('listing should show products');
}

export function ruleCategoryContainsProduct(doc: Document, name: string): RuleResult {
  const names = productNames(doc);
  const want = words(name);
  // Phase 2.2: a name with no comparable words is compared as a whole (never an automatic pass)
  const hit = want.length ? names.find((n) => overlap(want, words(n)).length >= Math.min(2, want.length)) : flat(name) ? names.find((n) => flat(n).includes(flat(name)) || flat(name).includes(flat(n))) : undefined;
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
  const priceRe = safeRegExp(P.price, DEFAULT_PROFILE.price, '');
  const price = priceRe.test(text(main));
  const add = [...main.querySelectorAll('button,[role="button"]')].some((b) => visible(b) && addRe().test(accName(b)));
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
  // The heading and the path only (the page title carries the site name); 4+ letters, not the site's own name.
  const host = (() => {
    try {
      return new URL(loc.href).hostname;
    } catch {
      return '';
    }
  })();
  const brand = [...words(host.replace(/^www\./, '').replace(/\.[a-z.]+$/, '').replace(/[.-]/g, ' ')), ...P.brandWords.map((w) => w.toLowerCase())];
  const landing = words(`${h} ${decodeURIComponent(loc.pathname).replace(/[-_/]/g, ' ')}`).filter((w) => w.length >= 4 && !overlap([w], brand).length);
  const reasons: string[] = [];
  if (!GENERIC.test(b.linkText.trim()) && overlap(words(b.linkText), landing).length) reasons.push(`heading/URL contains the button text "${b.linkText}"`);
  const bannerWords = words(`${b.bannerText} ${(b.imageFiles ?? []).join(' ')}`).filter((w) => w.length >= 4 && !overlap([w], brand).length);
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
    for (let c: Element | null = h; c; c = c.parentElement) if (c.querySelectorAll(P.productCard).length) { scope = c; break; }
  }
  const seen = done.map(plainName);
  for (const c of scope.querySelectorAll(P.productCard)) {
    if (c.closest('header, nav, footer, [class*="minicart"]')) continue;
    const nameEl = c.querySelector(P.productName) as HTMLAnchorElement | null;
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
    const names = [...c.querySelectorAll(P.productName)].map((a) => (a.textContent || (a as HTMLAnchorElement).title).replace(/\s+/g, ' ').trim()).filter(Boolean);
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
  if (!items.length) return fail(`"${section}" should list products (it is empty, so "no duplicates" proves nothing)`);
  const p = items.map(plainName);
  const twice = [...new Set(p.filter((n, i) => p.indexOf(n) !== i))];
  return twice.length ? fail(`"${section}" lists these products more than once: ${twice.join(', ')}`) : ok();
}

// ---------- G4: general checks for any site ----------
const fieldByName = (doc: Document, name: string): HTMLElement | undefined => {
  const n = norm(name).toLowerCase();
  const byLabel = [...doc.querySelectorAll('label')].find((l) => norm(l.textContent).toLowerCase() === n);
  const viaFor = byLabel?.htmlFor ? doc.getElementById(byLabel.htmlFor) : byLabel?.querySelector('input,select,textarea');
  if (viaFor) return viaFor as HTMLElement;
  return [...doc.querySelectorAll<HTMLElement>('input,select,textarea,[role="combobox"],[role="checkbox"],[role="switch"]')].find(
    (e) => norm((e as HTMLInputElement).placeholder).toLowerCase() === n || norm(e.getAttribute('aria-label')).toLowerCase() === n || norm((e as HTMLInputElement).name).toLowerCase() === n,
  );
};
export function ruleTitleContains(doc: Document, t: string): RuleResult {
  if (!norm(t)) return fail('give the text');
  return doc.title.toLowerCase().includes(norm(t).toLowerCase()) ? ok() : fail(`the page title should contain "${t}", it is "${doc.title}"`);
}
export function ruleTextIn(doc: Document, region: string, t: string): RuleResult {
  const r = norm(region).toLowerCase();
  const heads = [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"],legend,[aria-label]')].filter((h) => (norm(h.getAttribute('aria-label')) || norm(h.textContent)).toLowerCase().includes(r));
  if (!heads.length) return fail(`no block named "${region}" on the page`);
  const re = wordsRe(t);
  for (const h of heads) {
    for (let c: Element | null = h.hasAttribute('aria-label') && !/^H\d$/.test(h.tagName) ? h : h.parentElement; c && c !== doc.body; c = c.parentElement) {
      if (re.test(norm((c as HTMLElement).innerText ?? c.textContent))) return ok();
      if ((c.textContent ?? '').length > 4000) break;
    }
  }
  return fail(`"${region}" should contain "${t}"`);
}
export function ruleCountAtLeast(doc: Document, t: string, n: number): RuleResult {
  const re = wordsRe(t);
  const count = [...doc.body.querySelectorAll('*')].filter((e) => visible(e) && (accName(e) ? re.test(accName(e)) && e.matches(CLICKABLE) : false) || (e.children.length === 0 && visible(e) && re.test(norm(e.textContent)))).length;
  return count >= n ? ok(`${count} found`) : fail(`at least ${n} "${t}" expected, ${count} found`);
}
export function ruleWaitGone(doc: Document, t: string): RuleResult {
  const re = wordsRe(t);
  const still = [...doc.body.querySelectorAll('*')].some((e) => e.children.length === 0 && visible(e) && re.test(norm(e.textContent)));
  return still ? fail(`"${t}" should disappear`) : ok();
}
export function ruleFieldError(doc: Document, name: string, t = ''): RuleResult {
  const f = fieldByName(doc, name) as HTMLInputElement | undefined;
  if (!f) return fail(`no field named "${name}"`);
  // Phase 2.3: same rule as the Playwright library. Without an expected text: the field is invalid or shows an
  // error box. With one: that text must be shown (in the browser's message, the described-by text or the box);
  // an empty message never counts as a match.
  const want = plain(norm(t));
  const desc = plain(`${f.validationMessage ?? ''} ${doc.getElementById(f.getAttribute('aria-describedby') ?? '')?.textContent ?? ''}`);
  const invalid = f.getAttribute('aria-invalid') === 'true' || (typeof f.checkValidity === 'function' && !f.checkValidity());
  const err = f.closest('.field, .form-group, label, div')?.querySelector('[role="alert"], .error, [class*="error"], .invalid-feedback, .mage-error');
  const pass = want ? desc.includes(want) || plain(err?.textContent ?? '').includes(want) : invalid || !!err;
  return pass ? ok() : fail(`"${name}" should show an error${t ? ` "${t}"` : ''}`);
}
export function ruleTableHas(doc: Document, cells: string[]): RuleResult {
  const res = cells.map(wordsRe);
  const row = [...doc.querySelectorAll('tr, [role="row"]')].find((r) => visible(r) && res.every((re) => re.test(norm(r.textContent))));
  return row ? ok() : fail(`a table row should contain ${cells.map((c) => `"${c}"`).join(', ')}`);
}
/** select / check in the page itself (no mouse needed). */
export function actSelect(doc: Document, name: string, option: string): RuleResult {
  const f = fieldByName(doc, name);
  if (!(f instanceof HTMLSelectElement)) return fail(f ? `"${name}" is not a plain dropdown: run this test with the runner or in GitHub` : `no field named "${name}"`);
  const o = [...f.options].find((x) => norm(x.text).toLowerCase() === norm(option).toLowerCase() || x.value === option);
  if (!o) return fail(`"${name}" has no option "${option}"`);
  f.value = o.value;
  f.dispatchEvent(new Event('input', { bubbles: true }));
  f.dispatchEvent(new Event('change', { bubbles: true }));
  return ok();
}
export function actCheck(doc: Document, name: string, on: boolean): RuleResult {
  const f = fieldByName(doc, name) as HTMLInputElement | undefined;
  if (!f) return fail(`no field named "${name}"`);
  const checked = (): boolean => (f.type === 'checkbox' || f.type === 'radio' ? f.checked : f.getAttribute('aria-checked') === 'true');
  if (checked() !== on) f.click();
  return checked() === on ? ok() : fail(`"${name}" could not be ${on ? 'ticked' : 'unticked'}`);
}
