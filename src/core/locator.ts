import type { Locator } from './steps';

/**
 * Locator engine: for a DOM element, build ranked Playwright-style locators and keep the
 * first one that is UNIQUE in the document. Order mirrors Playwright's recommendation:
 *   role+name → label → placeholder → text → test id → short CSS.
 * Runs in the page (content script) and in jsdom for unit tests, so DOM APIs only.
 */

const IMPLICIT_ROLE: Record<string, (el: Element) => string | null> = {
  A: (el) => (el.hasAttribute('href') ? 'link' : null),
  BUTTON: () => 'button',
  SELECT: (el) => ((el as HTMLSelectElement).multiple || (el as HTMLSelectElement).size > 1 ? 'listbox' : 'combobox'),
  TEXTAREA: () => 'textbox',
  H1: () => 'heading', H2: () => 'heading', H3: () => 'heading', H4: () => 'heading', H5: () => 'heading', H6: () => 'heading',
  IMG: (el) => (el.getAttribute('alt') === '' ? null : 'img'),
  NAV: () => 'navigation',
  LI: () => 'listitem',
  OPTION: () => 'option',
  SUMMARY: () => 'button',
  INPUT: (el) => {
    const t = ((el as HTMLInputElement).type || 'text').toLowerCase();
    if (['button', 'submit', 'reset', 'image'].includes(t)) return 'button';
    if (t === 'checkbox') return 'checkbox';
    if (t === 'radio') return 'radio';
    if (t === 'range') return 'slider';
    if (t === 'number') return 'spinbutton';
    if (t === 'search') return el.hasAttribute('list') ? 'combobox' : 'searchbox';
    if (['text', 'email', 'tel', 'url', 'password'].includes(t)) return el.hasAttribute('list') ? 'combobox' : 'textbox';
    return null;
  },
};

export function roleOf(el: Element): string | null {
  const explicit = el.getAttribute('role')?.trim().split(/\s+/)[0];
  if (explicit && explicit !== 'presentation' && explicit !== 'none') return explicit;
  return IMPLICIT_ROLE[el.tagName]?.(el) ?? null;
}

/** Icon-font glyphs (Private Use Area, e.g. an arrow after "Shop now") are not words: left out of names. */
const ICON = /[\uE000-\uF8FF]/;
/** An icon glyph in the element's text, label or CSS ::before/::after content (icon fonts: "\\f105"). */
function hasIcon(e: Element): boolean {
  if (ICON.test(`${e.textContent ?? ''}${e.getAttribute('aria-label') ?? ''}`)) return true;
  const win = e.ownerDocument.defaultView;
  if (!win) return false;
  for (const x of [e, ...Array.from(e.querySelectorAll('*')).slice(0, 12)]) {
    for (const p of ['::before', '::after']) {
      try {
        if (ICON.test(win.getComputedStyle(x, p).content ?? '')) return true;
      } catch {
        /* no pseudo styles (jsdom) */
      }
    }
  }
  return false;
}
const clean = (s: string | null | undefined): string => (s ?? '').replace(/[\uE000-\uF8FF]/g, ' ').replace(/\s+/g, ' ').trim();

function textFromIds(doc: Document, ids: string): string {
  return clean(ids.split(/\s+/).map((id) => doc.getElementById(id)?.textContent ?? '').join(' '));
}

function labelText(el: Element): string {
  const doc = el.ownerDocument;
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) return textFromIds(doc, labelledBy);
  const aria = el.getAttribute('aria-label');
  if (aria) return clean(aria);
  if ((el as HTMLInputElement).labels?.length) return clean([...(el as HTMLInputElement).labels!].map((l) => labelOwnText(l, el)).join(' '));
  const id = el.getAttribute('id');
  if (id) {
    const l = doc.querySelector(`label[for="${CSS_escape(id)}"]`);
    if (l) return clean(labelOwnText(l, el));
  }
  return '';
}

/**
 * Text of a label WITHOUT the control it wraps: <label>Store <select>…options…</select></label>
 * names the select "Store", not "Store Riyadh Makkah Mall".
 */
function labelOwnText(label: Element, control: Element): string {
  if (!label.contains(control)) return label.textContent ?? '';
  const parts: string[] = [];
  const walk = (n: Node): void => {
    if (n === control) return;
    if (n.nodeType === 3) parts.push(n.textContent ?? '');
    else if (n.nodeType === 1 && !['SELECT', 'INPUT', 'TEXTAREA', 'BUTTON'].includes((n as Element).tagName)) n.childNodes.forEach(walk);
  };
  label.childNodes.forEach(walk);
  return parts.join(' ');
}

/** Simplified accessible-name computation (covers the common cases recorders meet). */
export function accessibleName(el: Element): string {
  const fromLabel = labelText(el);
  if (fromLabel) return fromLabel;
  const tag = el.tagName;
  if (tag === 'IMG') return clean(el.getAttribute('alt'));
  if (tag === 'INPUT') {
    const i = el as HTMLInputElement;
    if (['button', 'submit', 'reset'].includes(i.type)) return clean(i.value || (i.type === 'submit' ? 'Submit' : ''));
    if (i.type === 'image') return clean(i.alt);
    return clean(i.getAttribute('placeholder') ?? '') || clean(el.getAttribute('title'));
  }
  if (tag === 'SELECT' || tag === 'TEXTAREA') return clean(el.getAttribute('placeholder') ?? el.getAttribute('title'));
  // Name from content: text plus alt text of images inside (e.g. icon links).
  const parts: string[] = [];
  const walk = (n: Node): void => {
    if (n.nodeType === 3) parts.push(n.textContent ?? '');
    else if (n.nodeType === 1) {
      const e = n as Element;
      if (e.getAttribute('aria-hidden') === 'true' || ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(e.tagName)) return;
      if (e.tagName === 'IMG') parts.push(` ${e.getAttribute('alt') ?? ''} `);
      else e.childNodes.forEach(walk);
    }
  };
  el.childNodes.forEach(walk);
  return clean(parts.join(' ')) || clean(el.getAttribute('title'));
}

function CSS_escape(s: string): string {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/["\\\]]/g, '\\$&');
}

const isVisible = (el: Element): boolean => {
  const h = el as HTMLElement;
  if (h.hidden || el.closest('[hidden],[aria-hidden="true"]')) return false;
  const st = el.ownerDocument.defaultView?.getComputedStyle(el);
  return !st || (st.display !== 'none' && st.visibility !== 'hidden');
};

function allElements(doc: Document): Element[] {
  return [...doc.querySelectorAll('body *')].filter(isVisible);
}

/** All visible elements a locator matches (same rules as Playwright, exact names). */
export function findAll(doc: Document, l: Locator): Element[] {
  switch (l.kind) {
    case 'role':
      return allElements(doc).filter((e) => roleOf(e) === l.role && accessibleName(e) === l.name);
    case 'label':
      return allElements(doc).filter((e) => ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.tagName) && labelText(e) === l.name);
    case 'placeholder':
      return allElements(doc).filter((e) => e.getAttribute('placeholder') === l.name);
    case 'text':
      return allElements(doc).filter((e) => clean(e.textContent) === l.text && ![...e.children].some((c) => clean(c.textContent) === l.text));
    case 'testid':
      return [...doc.querySelectorAll(`[data-testid="${CSS_escape(l.testId!)}"],[data-test="${CSS_escape(l.testId!)}"],[data-qa="${CSS_escape(l.testId!)}"]`)].filter(isVisible);
    case 'css':
      try {
        return [...doc.querySelectorAll(l.css!)].filter(isVisible);
      } catch {
        return [];
      }
  }
}

/** Matches that are drawn on screen (carousels keep off-screen copies of each slide); all of them when none is. */
export function onScreen(ms: Element[]): Element[] {
  const win = ms[0]?.ownerDocument.defaultView;
  const vw = win?.innerWidth ?? 0;
  const shown = ms.filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && (!vw || (r.right > 0 && r.left < vw));
  });
  return shown.length ? shown : ms;
}

/** Matches with a size (what Playwright calls visible), so a recorded position means the same in both. */
const rendered = (ms: Element[]): Element[] => {
  const r = ms.filter((e) => {
    const b = e.getBoundingClientRect();
    return b.width > 0 && b.height > 0;
  });
  return r.length ? r : ms;
};

export function countMatches(doc: Document, l: Locator): number {
  return findAll(doc, l).length;
}

const lower = (s: string | null | undefined): string => clean(s).toLowerCase();
const holds = (e: Element, w: string, alt: boolean): boolean =>
  alt ? [...e.querySelectorAll('img[alt]')].some((i) => lower(i.getAttribute('alt')).includes(w)) : lower(e.textContent).includes(w);

/**
 * Among elements matching `l` (with a size: what Playwright calls visible), the block that holds the `within` text
 * (or image alt) and a match, as deep as possible; then the `nthIn`-th match in it. Exactly what the generated
 * Playwright code does: locator('*').filter({hasText}).filter({has: visible match}).last() → visible matches → nth.
 */
export function matchWithin(doc: Document, l: Locator, within: string, alt = false, nthIn = 0, matches?: Element[]): Element | null {
  const inside = blockMatches(doc, l, within, alt, matches);
  return inside?.[nthIn] ?? null;
}

function blockMatches(doc: Document, l: Locator, within: string, alt: boolean, matches?: Element[]): Element[] | null {
  const ms = matches ?? rendered(findAll(doc, l));
  const w = lower(within);
  if (!w || !ms.length) return null;
  // Like Playwright's .last(): of all blocks holding the text and a match, the last one in page order
  // (with nested blocks, that is the innermost of the last group).
  let best: Element | null = null;
  for (const m of ms) {
    for (let a = m.parentElement; a; a = a.parentElement) {
      if (holds(a, w, alt)) {
        if (!best || best.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) best = a;
        break;
      }
    }
  }
  return best ? ms.filter((m) => best!.contains(m)) : null;
}

/** An element the AI may choose when a recorded step cannot find its target (Replay "fix with AI"). */
export interface Candidate {
  i: number;
  role: string;
  name: string;
  /** Nearest heading / label text around it, to tell same-named elements apart. */
  near: string;
  onScreen: boolean;
}

/** Visible interactive elements, numbered (data-qa-forge-cand), on-screen ones first. At most `max`. */
export function candidates(doc: Document, max = 60): Candidate[] {
  doc.querySelectorAll('[data-qa-forge-cand]').forEach((e) => e.removeAttribute('data-qa-forge-cand'));
  const els = allElements(doc).filter((e) => e.matches('a[href],button,input,select,textarea,summary,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="option"],[role="checkbox"],[role="radio"]'));
  const vw = doc.defaultView?.innerWidth ?? 0;
  const vh = doc.defaultView?.innerHeight ?? 0;
  const out: Candidate[] = [];
  for (const e of els) {
    const r = e.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    let near = '';
    for (let a = e.parentElement, up = 0; a && up < 6 && !near; a = a.parentElement, up++) {
      const h = a.querySelector('h1,h2,h3,h4,h5,h6,[class*="title"],[class*="heading"],img[alt]');
      if (h && !h.contains(e)) near = clean(h.tagName === 'IMG' ? h.getAttribute('alt') : h.textContent).slice(0, 60);
    }
    const i = out.length;
    e.setAttribute('data-qa-forge-cand', String(i));
    out.push({ i, role: roleOf(e) ?? e.tagName.toLowerCase(), name: accessibleName(e).slice(0, 80), near, onScreen: !!vw && r.right > 0 && r.left < vw && r.bottom > 0 && r.top < vh * 3 });
    if (out.length >= 400) break;
  }
  return out.sort((a, b) => Number(b.onScreen) - Number(a.onScreen)).slice(0, max).sort((a, b) => a.i - b.i);
}

/** For a click on `el` whose locator matches several elements: a nearby text (+ position in its block) that picks out `el`. */
export function findWithin(el: Element, l: Locator): { within: string; withinAlt?: boolean; nthIn?: number } | null {
  const doc = el.ownerDocument;
  const name = lower(l.name ?? l.text ?? '');
  const ms = rendered(findAll(doc, l)); // once: scanning the page per candidate text would freeze big pages
  if (!ms.includes(el)) return null;
  const tried = new Set<string>();
  let fallback: { within: string; withinAlt?: boolean; nthIn?: number } | null = null;
  let soft: { within: string; withinAlt?: boolean } | null = null;
  for (let a = el.parentElement, up = 0; a && a.tagName !== 'BODY' && up < 10; a = a.parentElement, up++) {
    const texts: { t: string; alt: boolean }[] = [];
    // text written straight in the block (<li>Retro Camera <button>Add to Cart</button></li>)
    const own = clean([...a.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));
    if (own.length >= 3 && own.length <= 60 && lower(own) !== name) texts.push({ t: own, alt: false });
    a.querySelectorAll('h1,h2,h3,h4,h5,h6,[class*="title"],[class*="heading"],strong,b,p,span').forEach((e) => {
      const t = clean(e.textContent);
      if (t && t.length >= 3 && t.length <= 60 && lower(t) !== name && !e.contains(el)) texts.push({ t, alt: false });
    });
    a.querySelectorAll('img[alt]').forEach((i) => {
      const t = clean(i.getAttribute('alt'));
      if (t && t.length >= 3 && t.length <= 80) texts.push({ t, alt: true });
    });
    for (const c of texts.slice(0, 40)) {
      const key = `${c.alt}|${c.t}`;
      if (tried.has(key)) continue;
      tried.add(key);
      const inside = blockMatches(doc, l, c.t, c.alt, ms);
      const k = inside ? inside.indexOf(el) : -1;
      if (k === 0) {
        // a text that is on the page once (product name, banner title) beats a repeated one (badge, price)
        const once = c.alt ? doc.querySelectorAll(`img[alt="${c.t.replace(/"/g, '\\"')}"]`).length <= 1 : lower(doc.body?.textContent).split(lower(c.t)).length === 2;
        if (once) return { within: c.t, ...(c.alt ? { withinAlt: true } : {}) };
        if (!soft) soft = { within: c.t, ...(c.alt ? { withinAlt: true } : {}) };
        continue;
      }
      // the text's block holds other matches before this one: usable with the position, keep looking for a cleaner one
      if (k > 0 && !fallback) fallback = { within: c.t, ...(c.alt ? { withinAlt: true } : {}), nthIn: k };
    }
  }
  return soft ?? fallback;
}

export type Resolved = { el: Element; used: Locator; viaFallback: boolean } | { el: null; reason: 'not-found' | 'ambiguous'; count: number };

/**
 * Find the element a recorded step meant: the primary locator if it matches exactly one
 * element, else the first fallback that does. Used by the in-tab replay (Live mode).
 */
export function resolve(doc: Document, primary: Locator, fallbacks: Locator[] = []): Resolved {
  const first = findAll(doc, primary);
  if (first.length === 1) return { el: first[0], used: primary, viaFallback: false };
  // Same name several times (e.g. "Shop now" on every banner): the one near the recorded text.
  if (first.length > 1 && primary.within) {
    const w = matchWithin(doc, primary, primary.within, primary.withinAlt, primary.nthIn ?? 0, rendered(first));
    if (w) return { el: w, used: primary, viaFallback: false };
  }
  for (const f of fallbacks) {
    const m = findAll(doc, f);
    if (m.length === 1) return { el: m[0], used: f, viaFallback: true };
  }
  // Last resort: the same position as when recorded (only if the page still has as many matches).
  const sized = rendered(first);
  if (first.length > 1 && primary.nth !== undefined && primary.nth < sized.length) return { el: sized[primary.nth], used: primary, viaFallback: true };
  return { el: null, reason: first.length > 1 ? 'ambiguous' : 'not-found', count: first.length };
}

/** Short CSS path: id if stable-looking, else tag.class chain up to 4 levels. */
export function cssPath(el: Element): string {
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && cur.tagName !== 'BODY' && parts.length < 4) {
    const id = cur.getAttribute('id');
    if (id && !/\d{3,}|[a-f0-9]{8,}/i.test(id)) {
      parts.unshift(`#${CSS_escape(id)}`);
      break;
    }
    const cls = [...cur.classList].filter((c) => !/\d{3,}|^(is|has)-|active|hover|focus/.test(c)).slice(0, 2);
    let part = cur.tagName.toLowerCase() + cls.map((c) => `.${CSS_escape(c)}`).join('');
    const parent: Element | null = cur.parentElement;
    if (parent) {
      const same = [...parent.children].filter((c) => c.tagName === cur!.tagName);
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(cur) + 1})`;
    }
    parts.unshift(part);
    cur = parent;
  }
  return parts.join(' > ');
}

const TEST_ID_ATTRS = ['data-testid', 'data-test', 'data-qa'];

/** The element a user "means" when clicking an inner span/icon: nearest interactive ancestor. */
export function interactiveTarget(el: Element): Element {
  return el.closest('a[href],button,input,select,textarea,label,summary,[role="button"],[role="link"],[role="checkbox"],[role="tab"],[role="menuitem"],[role="option"]') ?? el;
}

export function buildLocators(el: Element): { primary: Locator; fallbacks: Locator[] } {
  const doc = el.ownerDocument;
  const candidates: Omit<Locator, 'unique'>[] = [];
  const role = roleOf(el);
  const name = accessibleName(el);
  if (role && name && name.length <= 80) candidates.push({ kind: 'role', role, name });
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) {
    const lab = labelText(el);
    if (lab) candidates.push({ kind: 'label', name: lab });
    const ph = el.getAttribute('placeholder');
    if (ph) candidates.push({ kind: 'placeholder', name: ph });
  }
  const text = clean(el.textContent);
  if (text && text.length <= 60 && !['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) candidates.push({ kind: 'text', text });
  for (const a of TEST_ID_ATTRS) {
    const v = el.getAttribute(a);
    if (v) candidates.push({ kind: 'testid', testId: v });
  }
  candidates.push({ kind: 'css', css: cssPath(el) });

  const scored = candidates.map((c) => {
    const l = { ...c, unique: countMatches(doc, c as Locator) === 1 } as Locator;
    // Some of the same-named elements carry an icon glyph in their name: Playwright sees it, so the code
    // must match the name with or without it (else it finds fewer elements and picks the wrong one).
    if ((l.kind === 'role' || l.kind === 'text') && findAll(doc, l).some(hasIcon)) l.icons = true;
    return l;
  });
  let chosen = scored.find((c) => c.unique) ?? scored[0];
  // Only a position-based CSS path is unique: the name + a nearby text (banner heading, image alt) survives
  // reordering and redesigns better, so prefer it when it picks out this element.
  if (chosen.kind === 'css' && scored[0].kind !== 'css' && !scored[0].unique && findWithin(el, scored[0])) chosen = scored[0];
  let primary = chosen;
  if (!primary.unique && primary.kind !== 'css') {
    // Not unique: remember what tells this one apart, so replay and the generated test pick the same element.
    const all = rendered(findAll(doc, primary));
    const near = all.length <= 200 ? findWithin(el, primary) : null;
    primary = { ...primary, ...(near ?? {}), ...(all.indexOf(el) >= 0 ? { nth: all.indexOf(el) } : {}) };
  }
  return { primary, fallbacks: scored.filter((c) => c !== chosen) };
}
