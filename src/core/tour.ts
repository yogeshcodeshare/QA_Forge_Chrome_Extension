/**
 * Phase 6: the site tour (optional, recommended). The tester walks the website area by area with the voice
 * recorder (one "whole feature" recording per area, feature `tour-<area>`); QA Forge turns the recordings into:
 *   - a page object per area (`src/pages/tour/<Area>Page.ts`): the elements the tester used, main locator +
 *     recorded backups, and the page's address;
 *   - one component for the parts seen in two or more areas (`src/components/TourShared.ts`: header, menu…);
 *   - the site profile `.qa-forge/tour.json` (areas, addresses, elements; the document shows it);
 *   - a planner prompt per area (`.claude/prompts/tour-<area>.md`) for the Playwright planner agent.
 * Positive test cases per area come from the existing AI feature flow on each recording (the tester picks them).
 * Nothing here submits anything: on production the recorder stops before payment and never stores secrets.
 */
import type { Draft, Locator, Step } from './steps';
import { locatorExpr, locatorWithBackups, locatorKey } from './codegen';

export interface TourArea {
  id: string;
  name: string;
  /** Page id used in test cases and tags. */
  page: string;
  hint: string;
}

export const TOUR_AREAS: TourArea[] = [
  { id: 'home', name: 'Home', page: 'home', hint: 'Open the home page. Show the header, menu, banners and the main blocks; say what each one must do.' },
  { id: 'login', name: 'Login / register', page: 'login', hint: 'Open sign-in and register. Show the fields and buttons. Use a test account only; the password is never recorded.' },
  { id: 'search', name: 'Search', page: 'search', hint: 'Search a product, show the suggestions and the results; say what a good result is.' },
  { id: 'listing', name: 'Category / product list', page: 'plp', hint: 'Open a category. Show filters, sorting and the product cards.' },
  { id: 'product', name: 'Product page', page: 'pdp', hint: 'Open a product. Show price, images, options, stock and Add to cart.' },
  { id: 'cart', name: 'Cart', page: 'cart', hint: 'Add a product and open the cart. Show quantity, remove and the totals.' },
  { id: 'checkout', name: 'Checkout (stop before payment)', page: 'checkout', hint: 'Go to checkout and show the steps. Stop before payment: never place an order on the live site.' },
  { id: 'account', name: 'My account', page: 'account', hint: 'Signed in with a test account: show orders, addresses and profile.' },
  { id: 'other', name: 'Other workflows', page: 'other', hint: 'Anything else the site does (store locator, wishlist, contact…). Say its name when you start.' },
];

export const TOUR_PREFIX = 'tour-';
export const tourFeature = (area: string): string => `${TOUR_PREFIX}${area}`;
/** The tour area of a recording; a tester's own feature that only starts with "tour-" (e.g. tour-booking) is not one. */
export const tourAreaOf = (d: Pick<Draft, 'feature'>): string | undefined => {
  const id = d.feature.startsWith(TOUR_PREFIX) ? d.feature.slice(TOUR_PREFIX.length) : '';
  return TOUR_AREAS.some((a) => a.id === id) ? id : undefined;
};

/** The latest recording of each area (recordings still in progress don't count). */
export function tourProgress(drafts: Draft[]): Map<string, Draft> {
  const out = new Map<string, Draft>();
  for (const d of [...drafts].sort((a, b) => a.updatedAt - b.updatedAt)) {
    const a = tourAreaOf(d);
    if (a && d.status !== 'recording' && d.steps.length) out.set(a, d);
  }
  return out;
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const pascal = (s: string): string => s.split(/[^a-zA-Z0-9]+/).filter(Boolean).map(cap).join('') || 'Area';
const ACTIONS = new Set(['click', 'fill', 'select', 'check', 'uncheck', 'press', 'assert']);

export interface TourElement {
  key: string;
  expr: string;
  /** Plain words for people: what the element is. */
  label: string;
  areas: string[];
}

const labelOf = (l: Locator): string => l.name ?? l.text ?? l.testId ?? l.css ?? l.kind;
/** The same element across recordings: the main locator without its backups. */
const sameElement = (l: Locator): string => locatorExpr(l);

/** Elements per area (deduplicated), and those seen in two or more areas (shared parts). */
export function tourElements(recs: Map<string, Draft>): { byArea: Map<string, TourElement[]>; shared: TourElement[] } {
  const all = new Map<string, TourElement>();
  const byArea = new Map<string, TourElement[]>();
  for (const [area, d] of recs) {
    const mine = new Map<string, TourElement>();
    for (const s of d.steps as Step[]) {
      if (!ACTIONS.has(s.type) || !s.locator || s.masked) continue;
      const id = sameElement(s.locator);
      const el: TourElement = all.get(id) ?? { key: locatorKey(s.locator), expr: locatorWithBackups(s.locator, s.fallbacks), label: labelOf(s.locator), areas: [] };
      if (!el.areas.includes(area)) el.areas.push(area);
      all.set(id, el);
      mine.set(id, el);
    }
    byArea.set(area, [...mine.values()]);
  }
  const shared = [...all.values()].filter((e) => e.areas.length > 1);
  return { byArea, shared };
}

/**
 * Names the generated class already has, from itself or from BasePage / BaseComponent: a recorded element must
 * never take one ("page", "path", "log", ...), or the file would not compile.
 */
const RESERVED = new Set(['path', 'shared', 'page', 'log', 'open', 'dismissOverlays', 'expectLoaded', 'root', 'isShown', 'constructor', 'element']);

/** Unique, valid property names in order (a second "search" becomes "search2", unless that name is taken too). */
function uniqueKeys(els: TourElement[]): string[] {
  const used = new Set<string>();
  return els.map((e) => {
    const base = /^[a-zA-Z_]\w*$/.test(e.key) && !RESERVED.has(e.key) ? e.key : `${/^[a-zA-Z_]\w*$/.test(e.key) ? e.key : 'element'}El`;
    let k = base;
    for (let n = 2; used.has(k) || RESERVED.has(k); n++) k = `${base}${n}`;
    used.add(k);
    return k;
  });
}

function pathOf(url: string, baseUrls: string[]): string {
  try {
    const u = new URL(url);
    const base = baseUrls.map((b) => new URL(b)).find((b) => b.host === u.host);
    const prefix = base ? base.pathname.replace(/\/$/, '') : '';
    const p = u.pathname.startsWith(prefix) ? u.pathname.slice(prefix.length) : u.pathname;
    return (p || '/') + u.search;
  } catch {
    return '/';
  }
}

const tsStr = (s: string): string => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/[\r\n]+/g, ' ')}'`;

export function pageObjectFile(area: TourArea, d: Draft, els: TourElement[], shared: TourElement[], baseUrls: string[]): { path: string; content: string; className: string } {
  const className = `Tour${pascal(area.id)}Page`;
  const own = els.filter((e) => !shared.includes(e));
  const keys = uniqueKeys(own);
  const usesShared = els.some((e) => shared.includes(e));
  const lines = [
    `import type { Locator, Page } from '@playwright/test';`,
    `import { BasePage } from '../BasePage';`,
    ...(usesShared ? [`import { TourShared } from '../../components/TourShared';`] : []),
    ``,
    `/**`,
    ` * ${area.name}: built by QA Forge from the site tour recording of ${new Date(d.updatedAt).toISOString().slice(0, 10)}.`,
    ` * The elements the tester used, each with its recorded backups. Rename, add methods and checks as the`,
    ` * framework rules say (methods return data or the next page; checks stay in the tests).`,
    ` */`,
    `export class ${className} extends BasePage {`,
    `  readonly path = ${tsStr(pathOf(d.startUrl, baseUrls))};`,
    ...(usesShared ? [`  readonly shared: TourShared;`] : []),
    ...own.map((e, i) => `  /** ${e.label.replace(/\*\//g, '* /').slice(0, 80)} */\n  readonly ${keys[i]}: Locator;`),
    ``,
    `  constructor(page: Page) {`,
    `    super(page, ${tsStr(className)});`,
    ...(usesShared ? [`    this.shared = new TourShared(page);`] : []),
    ...own.map((e, i) => `    this.${keys[i]} = page.${e.expr};`),
    `  }`,
    `}`,
    ``,
  ];
  return { path: `src/pages/tour/${className}.ts`, content: lines.join('\n'), className };
}

export function sharedComponentFile(shared: TourElement[]): { path: string; content: string } | undefined {
  if (!shared.length) return undefined;
  const keys = uniqueKeys(shared);
  const lines = [
    `import type { Locator, Page } from '@playwright/test';`,
    `import { BaseComponent } from './BaseComponent';`,
    ``,
    `/**`,
    ` * Parts the site tour found in two or more areas (header, menu, search…), built by QA Forge. Move them into`,
    ` * SiteHeader / SearchBox or a component of their own when you know what they belong to.`,
    ` */`,
    `export class TourShared extends BaseComponent {`,
    ...shared.map((e, i) => `  /** ${e.label.replace(/\*\//g, '* /').slice(0, 80)} (in: ${e.areas.join(', ')}) */\n  readonly ${keys[i]}: Locator;`),
    ``,
    `  constructor(page: Page) {`,
    `    super(page, page.locator('body'), 'TourShared');`,
    ...shared.map((e, i) => `    this.${keys[i]} = page.${e.expr};`),
    `  }`,
    `}`,
    ``,
  ];
  return { path: 'src/components/TourShared.ts', content: lines.join('\n') };
}

/** The voice notes and steps of an area, in words, for the planner prompt and the site profile. */
function walkthrough(d: Draft): string[] {
  return d.steps
    .filter((s) => s.type !== 'shot' && s.type !== 'landed')
    .map((s) => {
      const what = s.type === 'navigate' ? `open ${s.url}` : s.type === 'note' ? `note: ${s.note ?? ''}` : `${s.type} ${s.locator ? labelOf(s.locator) : ''}${s.value && !s.masked ? ` "${s.value}"` : ''}`;
      return (what + (s.note && s.type !== 'note' ? ` (said: ${s.note})` : '')).replace(/\s+/g, ' ').trim();
    })
    .slice(0, 60);
}

export function plannerPrompt(area: TourArea, d: Draft, pageObject: string): { path: string; content: string } {
  return {
    path: `.claude/prompts/tour-${area.id}.md`,
    content: [
      `# Site tour: ${area.name}`,
      ``,
      `Use the **playwright-test-planner** agent. Start from \`tests/seed.spec.ts\`, open ${d.startUrl} and explore the "${area.name}" area the way the tester showed it below.`,
      `Write the plan to \`specs/tour-${area.id}.plan.md\`: **positive scenarios only** (the happy paths the tester walked and explained), each with numbered steps and expected results, and the test-case ids (\`TC-${area.page.toUpperCase()}-<FEATURE>-<NNN>\`) and tags you intend to use.`,
      ``,
      `Rules: the page object is \`${pageObject}\`; every test follows Arrange / Act / Assert; never submit payment or place an order on the live site; never type real passwords (tests that need an account use the @auth tag).`,
      ``,
      `## What the tester did and said`,
      ...walkthrough(d).map((w, i) => `${i + 1}. ${w}`),
      ``,
    ].join('\n'),
  };
}

export interface TourBuild {
  files: { path: string; content: string; kind: 'page' | 'component' | 'profile' | 'prompt' }[];
}

/** Everything the tour produces, from the latest recording of each area. */
export function buildTour(drafts: Draft[], baseUrls: string[], at = Date.now()): TourBuild {
  const recs = tourProgress(drafts);
  const { byArea, shared } = tourElements(recs);
  const files: TourBuild['files'] = [];
  const profile: { areas: Record<string, unknown>; shared: string[]; builtAt: string } = { areas: {}, shared: shared.map((e) => e.label), builtAt: new Date(at).toISOString() };
  for (const area of TOUR_AREAS) {
    const d = recs.get(area.id);
    if (!d) continue;
    const po = pageObjectFile(area, d, byArea.get(area.id) ?? [], shared, baseUrls);
    files.push({ path: po.path, content: po.content, kind: 'page' });
    files.push({ ...plannerPrompt(area, d, po.path), kind: 'prompt' });
    profile.areas[area.id] = { name: area.name, page: area.page, start: pathOf(d.startUrl, baseUrls), recorded: new Date(d.updatedAt).toISOString().slice(0, 10), elements: (byArea.get(area.id) ?? []).map((e) => e.label), pageObject: po.className };
  }
  const comp = sharedComponentFile(shared);
  if (comp) files.push({ ...comp, kind: 'component' });
  files.push({ path: '.qa-forge/tour.json', content: JSON.stringify(profile, null, 2) + '\n', kind: 'profile' });
  return { files };
}
