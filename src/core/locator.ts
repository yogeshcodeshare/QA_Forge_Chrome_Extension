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

const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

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

export function countMatches(doc: Document, l: Locator): number {
  return findAll(doc, l).length;
}

export type Resolved = { el: Element; used: Locator; viaFallback: boolean } | { el: null; reason: 'not-found' | 'ambiguous'; count: number };

/**
 * Find the element a recorded step meant: the primary locator if it matches exactly one
 * element, else the first fallback that does. Used by the in-tab replay (Live mode).
 */
export function resolve(doc: Document, primary: Locator, fallbacks: Locator[] = []): Resolved {
  const first = findAll(doc, primary);
  if (first.length === 1) return { el: first[0], used: primary, viaFallback: false };
  for (const f of fallbacks) {
    const m = findAll(doc, f);
    if (m.length === 1) return { el: m[0], used: f, viaFallback: true };
  }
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

  const scored = candidates.map((c) => ({ ...c, unique: countMatches(doc, c as Locator) === 1 }) as Locator);
  const primary = scored.find((c) => c.unique) ?? scored[0];
  return { primary, fallbacks: scored.filter((c) => c !== primary) };
}
