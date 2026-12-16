/**
 * G3 Site profile: how QA Forge's checks recognise THIS site, for any platform and language.
 * Saved in qa-forge.project.json as "siteProfile"; read by the Playwright rules library (src/rules/qa-forge-rules.ts)
 * and by the in-browser checks (In this Chrome). Every field is optional: missing = the built-in defaults, which
 * know common shop platforms (Magento, Shopify, WooCommerce) and English wording.
 * The defaults for a new project are detected from a page the tester has open, and shown for confirmation.
 */
export type SiteKind = 'shop' | 'saas' | 'forms' | 'content' | 'banking' | 'other';

export interface PageRule {
  /** Regex on the URL path, e.g. "^/p/|\\.html$". */
  url?: string;
  /** CSS selector present only on this kind of page, e.g. "body.product-page" or "[itemtype*=Product]". */
  selector?: string;
}

export interface SiteProfile {
  kind?: SiteKind;
  /** The site's main language (html lang), e.g. "en", "ar". */
  language?: string;
  pages?: Partial<Record<'product' | 'category' | 'search' | 'home', PageRule>>;
  /** CSS for one product / item card, and for its name link. */
  productCard?: string;
  productName?: string;
  /** Regex (no slashes) for the add-to-cart button, e.g. "add to (cart|bag)|أضف إلى السلة". */
  addToCart?: string;
  /** Regex for a price, e.g. "(SAR|﷼)\\s?\\d". */
  price?: string;
  /** Text of the cookie button to press when a page opens (the most privacy-friendly one). */
  cookieButton?: string;
  /** The site's own name words: ignored when comparing a banner with the page it opens. */
  brandWords?: string[];
  /** Production network guard: addresses (regular expressions) that may be sent even though they look like paying / ordering. */
  networkAllow?: string[];
}

export const DEFAULT_PROFILE: Required<Omit<SiteProfile, 'kind' | 'language' | 'pages' | 'cookieButton' | 'brandWords' | 'networkAllow'>> & { pages: NonNullable<SiteProfile['pages']> } = {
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
};

/** The profile with defaults for everything not set (what the checks use). */
export function effectiveProfile(p: SiteProfile | undefined | null) {
  return {
    ...DEFAULT_PROFILE,
    ...(p ?? {}),
    pages: { ...DEFAULT_PROFILE.pages, ...(p?.pages ?? {}) },
    brandWords: p?.brandWords ?? [],
  };
}

const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

/** Of several selectors, the first that finds `min` visible-ish elements on this page. */
function firstMatching(doc: Document, selectors: string[], min: number): string | undefined {
  for (const sel of selectors) {
    try {
      if (doc.querySelectorAll(sel).length >= min) return sel;
    } catch {
      /* bad selector */
    }
  }
  return undefined;
}

/**
 * Guess the profile from a page of the site (any page; a listing or product page tells the most).
 * Returns only what was seen, plus why, so the tester can confirm or change it.
 */
export function detectProfile(doc: Document, url: string): { profile: SiteProfile; seen: string[] } {
  const seen: string[] = [];
  const profile: SiteProfile = {};
  const lang = clean(doc.documentElement.getAttribute('lang')).split('-')[0].toLowerCase();
  if (lang) {
    profile.language = lang;
    seen.push(`language "${lang}" (html lang)`);
  }
  // site name words: og:site_name, else the host name
  const site = clean(doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content')) || (() => {
    try {
      return new URL(url).hostname.replace(/^www\./, '').split('.')[0];
    } catch {
      return '';
    }
  })();
  const brand = [...new Set(site.toLowerCase().replace(/[®™©]/g, '').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3))];
  if (brand.length) {
    profile.brandWords = brand;
    seen.push(`site name "${site}"`);
  }
  // cookie banner: the most privacy-friendly button first
  const buttons = [...doc.querySelectorAll('button, [role="button"], a[href="#"]')].map((b) => clean(b.textContent)).filter((t) => t && t.length <= 40);
  const cookie = buttons.find((t) => /necessary|reject|decline|only essential|nur notwendige|refuser|rechazar|رفض/i.test(t)) ?? buttons.find((t) => /^(accept|accept all|agree|allow all|i agree|got it|ok|موافق|قبول)/i.test(t));
  if (cookie) {
    profile.cookieButton = cookie;
    seen.push(`cookie button "${cookie}"`);
  }
  // add-to-cart wording actually used on the site
  const add = [...new Set(buttons.filter((t) => /add to|buy now|أضف|ajouter|añadir|in den/i.test(t)))].slice(0, 3);
  if (add.length) {
    profile.addToCart = add.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    seen.push(`add-to-cart button "${add.join('" / "')}"`);
  }
  // product cards and names: platform defaults first, then structure guesses
  const card = firstMatching(doc, [...DEFAULT_PROFILE.productCard.split(/,\s*/), '[class*="product"][class*="item"]', '[class*="tile"]', 'li[class*="item"]'], 3);
  if (card) {
    profile.productCard = card;
    const name = firstMatching(doc, DEFAULT_PROFILE.productName.split(/,\s*/).map((n) => `${card} ${n}`), 3);
    if (name) profile.productName = name.slice(card.length + 1);
    seen.push(`${doc.querySelectorAll(card).length} product cards (${card})`);
  }
  // price format
  const body = clean(doc.body?.textContent).slice(0, 200_000);
  const cur = /(SAR|AED|USD|EUR|GBP|INR|QAR|KWD|BHD|OMR|EGP|\$|€|£|₹|﷼|ر\.س)\s?\d|\d[\d.,]*\s?(SAR|AED|USD|EUR|GBP|INR|€|£|₹|﷼|ر\.س)/.exec(body);
  if (cur) seen.push(`prices like "${cur[0]}"`);
  // what kind of site
  // Phase 2.11: product cards or an add-to-cart button make a shop; prices alone don't (blogs, SaaS pricing pages)
  const shop = !!card || add.length > 0;
  const forms = doc.querySelectorAll('form input:not([type=hidden]), form select, form textarea').length >= 6;
  const saas = /dashboard|workspace|sign in|log in|settings/i.test(buttons.join(' ')) && !shop;
  profile.kind = shop ? 'shop' : saas ? 'saas' : forms ? 'forms' : 'content';
  seen.push(`looks like a ${profile.kind} site`);
  // this page's kind, as a URL pattern the tester can keep
  try {
    const path = new URL(url).pathname;
    const isProduct = !!doc.querySelector('[itemtype*="schema.org/Product"]') || /"@type"\s*:\s*"Product"/.test([...doc.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent).join(' '));
    if (isProduct && path.length > 1) {
      const pat = /\.html$/.test(path) ? '\\.html$' : path.split('/').filter(Boolean).length > 1 ? `^/${path.split('/').filter(Boolean)[0]}/` : undefined;
      if (pat) {
        profile.pages = { ...(profile.pages ?? {}), product: { url: pat } };
        seen.push(`product pages: URL matches ${pat}`);
      }
    }
  } catch {
    /* ignore */
  }
  return { profile, seen };
}

/** Phase 2.11: longer profile patterns are ignored (a run-away pattern could freeze the page). */
export const MAX_PATTERN = 300;
/** A profile pattern, or the default when it is invalid or too long. */
export function safeRegExp(src: string, fallback: string, flags = 'i'): RegExp {
  try {
    if (src.length > MAX_PATTERN) throw new Error('too long');
    return new RegExp(src, flags);
  } catch {
    return new RegExp(fallback, flags);
  }
}

/** Which kind of page this is, by the profile (the defaults catch common shop platforms). */
export function pageKindBy(p: ReturnType<typeof effectiveProfile>, doc: Document, pathname: string): 'product' | 'category' | 'search' | 'home' | 'page' {
  const ld = [...doc.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent ?? '').join(' ');
  const is = (k: 'product' | 'category' | 'search' | 'home'): boolean => {
    const r = p.pages[k];
    if (!r) return false;
    try {
      if (r.selector && doc.querySelector(r.selector)) return true;
    } catch {
      /* bad selector */
    }
    try {
      if (r.url && r.url.length <= MAX_PATTERN && new RegExp(r.url, 'i').test(pathname)) return true;
    } catch {
      /* bad regex */
    }
    return false;
  };
  if (is('product') || /"@type"\s*:\s*"Product"/.test(ld)) return 'product';
  if (is('search')) return 'search';
  if (is('category')) return 'category';
  if (is('home') || pathname === '/' || /^\/[a-z]{2}(-[a-z]{2})?\/?$/i.test(pathname)) return 'home';
  return 'page';
}
