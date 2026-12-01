/**
 * Page facts: small, text-only observations the recorder makes on every page, so the AI can reason
 * about what the tester showed (e.g. "the button text names the category", "the banner shows a product").
 * Pure DOM code: runs in the recorder and in jsdom tests.
 */

export interface PageFacts {
  url: string;
  title: string;
  kind: string;
  heading: string;
  /** Visible links/buttons in the main area: text → destination path. */
  links: { text: string; href: string }[];
  /** Images in the main area: alt text and file name (the picture itself is only in screenshots). */
  images: { alt: string; file: string }[];
  /** Listing pages: "Showing N products" and the first product names. */
  productCount?: number;
  products?: string[];
  /** Product pages: price text and whether Add to Cart is present. */
  price?: string;
  addToCart?: boolean;
}

/** What surrounded a clicked element: the block's text and images (e.g. the banner a button sits on). */
export interface ClickContext {
  text: string;
  images: { alt: string; file: string }[];
}

/** Visible text (innerText); falls back to textContent where innerText isn't available. */
const txt = (el: Element | null | undefined): string => ((el as HTMLElement | null)?.innerText ?? el?.textContent ?? '');
const clean = (s: string | null | undefined, max = 120): string => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const fileOf = (src: string): string => decodeURIComponent(src.split('?')[0].split('/').pop() ?? '').slice(0, 80);
const visible = (el: Element): boolean => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

export function pageKind(doc: Document, loc: Location): string {
  const cls = doc.body?.className ?? '';
  const ld = [...doc.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent ?? '').join(' ');
  const og = doc.querySelector('meta[property="og:type"]')?.getAttribute('content') ?? '';
  if (/catalog-product-view|product-page|pdp/.test(cls) || og === 'product' || /"@type"\s*:\s*"Product"/.test(ld)) return 'product';
  if (/catalogsearch|search-results/.test(cls) || /\/search\//.test(loc.pathname)) return 'search results';
  if (/catalog-category-view|category-page|plp/.test(cls)) return 'category';
  if (/cms-index-index|home-page/.test(cls)) return 'home';
  return 'page';
}

export function collectFacts(doc: Document, loc: Location): PageFacts {
  const main = doc.querySelector('main, [role="main"], #maincontent') ?? doc.body;
  const links: PageFacts['links'] = [];
  const seen = new Set<string>();
  for (const a of main.querySelectorAll('a[href], button')) {
    if (!visible(a)) continue;
    const text = clean(txt(a) || a.getAttribute('aria-label'), 60);
    if (!text) continue;
    const href = a instanceof HTMLAnchorElement ? (() => { try { return new URL(a.href).pathname; } catch { return a.getAttribute('href') ?? ''; } })() : '(button)';
    const k = `${text}|${href}`;
    if (seen.has(k)) continue;
    seen.add(k);
    links.push({ text, href });
    if (links.length >= 60) break;
  }
  const images = [...main.querySelectorAll('img')]
    .filter(visible)
    .slice(0, 20)
    .map((i) => ({ alt: clean((i as HTMLImageElement).alt, 80), file: fileOf((i as HTMLImageElement).currentSrc || (i as HTMLImageElement).src) }));
  const bodyText = txt(doc.body);
  const count = bodyText.match(/showing\s+(\d[\d,]*)\s+(?:product|item|result)/i)?.[1];
  const productEls = [...main.querySelectorAll('.product-item-link, .product-item-name a, [itemprop="name"], .product-name a, li h3 a, li h2 a')].filter(visible);
  const products = [...new Set(productEls.map((e) => clean(txt(e), 80)).filter(Boolean))].slice(0, 20);
  const kind = pageKind(doc, loc);
  const facts: PageFacts = {
    url: loc.href,
    title: clean(doc.title),
    kind,
    heading: clean(txt(doc.querySelector('h1'))),
    links,
    images,
  };
  if (count) facts.productCount = Number(count.replace(/,/g, ''));
  if (products.length) facts.products = products;
  if (kind === 'product') {
    facts.price = bodyText.match(/(?:SAR|USD|\$|€|£|₹)\s?\d[\d,.]*/)?.[0];
    facts.addToCart = [...main.querySelectorAll('button')].some((b) => /add to (cart|bag)/i.test(b.textContent ?? ''));
  }
  return facts;
}

/** Text and images of the nearest meaningful block around a clicked element (e.g. its banner). */
export function clickContext(el: Element): ClickContext {
  let block: Element = el;
  for (let cur: Element | null = el.parentElement, depth = 0; cur && cur !== el.ownerDocument.body && depth < 8; cur = cur.parentElement, depth++) {
    block = cur;
    const text = clean(txt(cur), 400);
    if (text.length > 40 || cur.querySelector('img')) break;
  }
  return {
    text: clean(txt(block), 240),
    images: [...block.querySelectorAll('img')].slice(0, 4).map((i) => ({ alt: clean((i as HTMLImageElement).alt, 80), file: fileOf((i as HTMLImageElement).currentSrc || (i as HTMLImageElement).src) })),
  };
}
