/**
 * Test plans in the Playwright agents' format, and rule-based Playwright code from them.
 *
 * The AI (or the tester) describes each test case as a list of PLAN STEPS from a fixed vocabulary
 * (open, click, landsOnPath, landingMatches, forEachBannerButton …). No AI writes code:
 *   - planMarkdown()  → specs/<feature>.plan.md in the playwright-test-planner format
 *                        (### 1. Section / **Seed:** / #### 1.1 Scenario / **Steps:** / expected)
 *   - generateSpec()  → a spec in the playwright-test-generator style (// spec:, // seed:, describe = section,
 *                        test = scenario, a "// n. step" comment before each step) plus the template rules
 *                        (TC id title, tags, visualStep, fixtures import)
 * Checks run through src/rules/qa-forge-rules.ts in the project, so the same rules hold everywhere and the
 * Playwright healer can fix them in one place.
 */
import { aaaComments, aaaSections, aaaTail, type StepPhase } from '../core/aaa';

export const RULES_PATH = 'src/rules/qa-forge-rules.ts';
export const RULES_VERSION = 7;
export const SEED_PATH = 'tests/seed.spec.ts';

export type PageKind = 'product' | 'category' | 'search' | 'home' | 'page';
export type BannerCheck = 'landingMatches' | 'categoryHasProducts' | 'imagesLoad';

export type PlanStep = { say: string } & (
  | { do: 'open'; path: string }
  | { do: 'click'; text: string; within?: string }
  | { do: 'fill'; field: string; value: string }
  | { do: 'press'; key: string }
  | { do: 'back' }
  | { do: 'visible'; text: string; exact?: boolean }
  | { do: 'landsOnPath'; path: string }
  | { do: 'pageKind'; kind: PageKind }
  | { do: 'headingContains'; text: string }
  | { do: 'categoryHasProducts' }
  | { do: 'categoryContainsProduct'; name: string }
  | { do: 'productTitleMatches'; text: string }
  | { do: 'productBuyable' }
  | { do: 'landingMatches'; linkText: string; bannerText: string; imageFiles?: string[] }
  | { do: 'imagesHaveAlt' }
  | { do: 'imagesLoad' }
  | { do: 'linksNotBroken' }
  | { do: 'forEachBannerButton'; checks: BannerCheck[] }
  | { do: 'openAnyProduct'; within?: string }
  | { do: 'reopenProduct'; n: number }
  | { do: 'sectionShowsOpened'; section: string }
  | { do: 'sectionNoDuplicates'; section: string }
  // G4: general steps for any site (forms, web apps, banking, content)
  | { do: 'select'; field: string; option: string }
  | { do: 'check'; field: string; on: boolean }
  | { do: 'hover'; text: string }
  | { do: 'clickNewTab'; text: string }
  | { do: 'clickInFrame'; frame: string; text: string }
  | { do: 'fillInFrame'; frame: string; field: string; value: string }
  | { do: 'urlContains'; text: string }
  | { do: 'titleContains'; text: string }
  | { do: 'textIn'; region: string; text: string }
  | { do: 'countAtLeast'; text: string; n: number }
  | { do: 'waitGone'; text: string }
  | { do: 'fieldError'; field: string; text?: string }
  | { do: 'tableHas'; cells: string[] }
  | { do: 'download'; text: string; file?: string }
);
export type PlanAction = PlanStep['do'];

/** The vocabulary, as shown to the AI. */
export const PLAN_VOCAB = `PLAN STEPS (each {"do": ..., "say": "the step in plain words", ...args}):
- open {path}: go to a path on the site, e.g. "/" or "/en/account"
- click {text, within?}: click the link/button with this exact visible text; "within" = text of the block (e.g. banner) that contains it
- fill {field, value}: type into the field with this label/placeholder; value may be "{{key}}" from testData
- press {key}: e.g. "Enter"
- back: browser back
- visible {text, exact?}: this text (whole words), placeholder, button or link name is visible; exact:true = an element's whole text is exactly this
- landsOnPath {path}: URL path is exactly this (query/hash ignored)
- pageKind {kind}: product | category | search | home
- headingContains {text}
- categoryHasProducts: the listing shows products
- categoryContainsProduct {name}
- productTitleMatches {text}: it is a product page whose title matches
- productBuyable: price and add-to-cart visible
- landingMatches {linkText, bannerText, imageFiles?}: the page opened from a banner matches it (heading has the button text, OR shares words with banner text/image name, OR is the banner's product, OR the listing has the banner's product)
- imagesHaveAlt | imagesLoad | linksNotBroken: for the main content
- forEachBannerButton {checks: ["landingMatches","categoryHasProducts","imagesLoad"]}: at run time, find EVERY banner button on the current page, open each and run the checks (covers banners that change after recording)
- openAnyProduct {within?}: open ANY product shown on the current page that this test has not opened yet (within = heading of the block to pick from, e.g. "Recommended For You"); its name is remembered. USE THIS instead of click on a product name whenever the tester means "any item" or the clicked item was just an example: listed products change, a named one will be gone later
- reopenProduct {n}: open again the n-th product this test opened (1 = first)
- sectionShowsOpened {section}: the block with this heading (e.g. "Recently Viewed") lists every product this test opened (the open one may be left out)
- sectionNoDuplicates {section}: no product is listed twice in the block with this heading
- select {field, option}: choose an option in a dropdown | check {field, on}: tick (on:true) or untick a checkbox/switch | hover {text}
- clickNewTab {text}: click a link that opens a new tab; the next steps run in that tab
- clickInFrame {frame, text} | fillInFrame {frame, field, value}: inside an embedded frame (frame = its title, name or part of its address)
- urlContains {text}: the address contains this | titleContains {text}: the page title contains this
- textIn {region, text}: the block/dialog/section with this heading or label contains the text
- countAtLeast {text, n}: at least n visible elements with this text or name (e.g. rows, results)
- waitGone {text}: a spinner, toast or dialog with this text disappears
- fieldError {field, text?}: the field shows a validation error (optionally with this text)
- tableHas {cells}: a table row contains all these cell texts
- download {text, file?}: clicking this starts a download (file name containing "file")
Every automated case MUST end with at least one check step (anything other than open/click/fill/press/back/openAnyProduct/reopenProduct): a test without a check cannot fail and proves nothing.
Manual cases (a person must judge) have no plan.`;

const ACTIONS = new Set<PlanAction>(['open', 'click', 'fill', 'press', 'back', 'visible', 'landsOnPath', 'pageKind', 'headingContains', 'categoryHasProducts', 'categoryContainsProduct', 'productTitleMatches', 'productBuyable', 'landingMatches', 'imagesHaveAlt', 'imagesLoad', 'linksNotBroken', 'forEachBannerButton', 'openAnyProduct', 'reopenProduct', 'sectionShowsOpened', 'sectionNoDuplicates', 'select', 'check', 'hover', 'clickNewTab', 'clickInFrame', 'fillInFrame', 'urlContains', 'titleContains', 'textIn', 'countAtLeast', 'waitGone', 'fieldError', 'tableHas', 'download']);
const KINDS: PageKind[] = ['product', 'category', 'search', 'home', 'page'];
const BANNER_CHECKS: BannerCheck[] = ['landingMatches', 'categoryHasProducts', 'imagesLoad'];

const ACTION_ONLY = new Set<PlanAction>(['open', 'click', 'fill', 'press', 'back', 'openAnyProduct', 'reopenProduct', 'select', 'check', 'hover', 'clickNewTab', 'clickInFrame', 'fillInFrame']);
/** True when the plan checks something: a plan of only actions passes whatever the site does. */
export const hasCheck = (plan: PlanStep[]): boolean => plan.some((p) => !ACTION_ONLY.has(p.do));

const s = (v: unknown, max = 300): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Validate an AI plan. Unknown or incomplete steps are dropped and reported, never guessed. */
/**
 * `known`: element names really seen while recording (recorded steps, page links/buttons/products). When given,
 * a click/fill on a name that was never seen is dropped (the AI invented it) and reported.
 */
export function checkPlan(raw: unknown, known?: Set<string>): { plan: PlanStep[]; problems: string[] } {
  const problems: string[] = [];
  const norm = (t: string): string => t.toLowerCase().replace(/[®™©]/g, '').replace(/\s+/g, ' ').trim();
  const knownN = known ? new Set([...known].map(norm)) : null;
  const seen = (t: string): boolean => !knownN || knownN.has(norm(t)) || [...knownN].some((k) => k.length > 3 && (k.includes(norm(t)) || norm(t).includes(k)));
  const plan: PlanStep[] = [];
  (Array.isArray(raw) ? raw : []).slice(0, 40).forEach((x, i) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const act = s(o.do, 40) as PlanAction;
    const say = s(o.say) || act;
    const bad = (why: string): void => void problems.push(`step ${i + 1} (${act || '?'}): ${why}`);
    if (!ACTIONS.has(act)) return bad('unknown action');
    const need = (k: string): string | null => {
      const v = s(o[k], 300);
      if (!v) bad(`missing "${k}"`);
      return v || null;
    };
    switch (act) {
      case 'open':
      case 'landsOnPath': {
        const p = need('path');
        if (!p) return;
        let path = p;
        try {
          if (/^https?:/.test(p)) path = new URL(p).pathname;
        } catch {
          return bad('bad path');
        }
        if (!path.startsWith('/')) path = `/${path}`;
        return void plan.push({ do: act, say, path });
      }
      case 'click': {
        const text = need('text');
        if (!text) return;
        if (!seen(text)) return bad(`no element named "${text}" was seen while recording`);
        const within = s(o.within, 200);
        return void plan.push({ do: 'click', say, text, ...(within ? { within } : {}) });
      }
      case 'fill': {
        const field = need('field');
        if (!field) return;
        if (!seen(field)) return bad(`no field named "${field}" was seen while recording`);
        return void plan.push({ do: 'fill', say, field, value: s(o.value, 300) });
      }
      case 'press': {
        const key = need('key');
        if (key) plan.push({ do: 'press', say, key });
        return;
      }
      case 'visible': {
        const text = need('text');
        if (text) plan.push({ do: 'visible', say, text, ...(o.exact === true ? { exact: true } : {}) });
        return;
      }
      case 'headingContains': {
        const text = need('text');
        if (text) plan.push({ do: act, say, text });
        return;
      }
      case 'productTitleMatches': {
        const text = need('text');
        if (text) plan.push({ do: act, say, text });
        return;
      }
      case 'categoryContainsProduct': {
        const name = need('name');
        if (name) plan.push({ do: act, say, name });
        return;
      }
      case 'pageKind': {
        const kind = s(o.kind, 20) as PageKind;
        if (!KINDS.includes(kind)) return bad('kind must be product, category, search or home');
        return void plan.push({ do: 'pageKind', say, kind });
      }
      case 'landingMatches': {
        const linkText = need('linkText');
        if (!linkText) return;
        const imageFiles = (Array.isArray(o.imageFiles) ? o.imageFiles : []).map((f) => s(f, 200)).filter(Boolean).slice(0, 4);
        return void plan.push({ do: 'landingMatches', say, linkText, bannerText: s(o.bannerText, 300), ...(imageFiles.length ? { imageFiles } : {}) });
      }
      case 'forEachBannerButton': {
        const checks = (Array.isArray(o.checks) ? o.checks : []).map(String).filter((c): c is BannerCheck => BANNER_CHECKS.includes(c as BannerCheck));
        return void plan.push({ do: 'forEachBannerButton', say, checks: checks.length ? [...new Set(checks)] : ['landingMatches'] });
      }
      case 'openAnyProduct': {
        const within = s(o.within, 120);
        return void plan.push({ do: 'openAnyProduct', say, ...(within ? { within } : {}) });
      }
      case 'reopenProduct': {
        const n = Math.max(1, Math.min(20, Math.round(Number(o.n) || 1)));
        return void plan.push({ do: 'reopenProduct', say, n });
      }
      case 'sectionShowsOpened':
      case 'sectionNoDuplicates': {
        const section = need('section');
        if (section) plan.push({ do: act, say, section });
        return;
      }
      // G4 general steps: required texts must be given (an empty check would always pass)
      case 'select':
      case 'fillInFrame':
      case 'check':
      case 'fieldError': {
        const field = need('field');
        if (!field) return;
        if (!seen(field)) return bad(`no field named "${field}" was seen while recording`);
        if (act === 'select') {
          const option = need('option');
          return void (option && plan.push({ do: 'select', say, field, option }));
        }
        if (act === 'fillInFrame') {
          const frame = need('frame');
          return void (frame && plan.push({ do: 'fillInFrame', say, frame, field, value: s(o.value, 300) }));
        }
        if (act === 'check') return void plan.push({ do: 'check', say, field, on: o.on !== false });
        const text = s(o.text, 200);
        return void plan.push({ do: 'fieldError', say, field, ...(text ? { text } : {}) });
      }
      case 'hover':
      case 'clickNewTab':
      case 'clickInFrame':
      case 'urlContains':
      case 'titleContains':
      case 'waitGone':
      case 'download': {
        const text = need('text');
        if (!text) return;
        if ((act === 'hover' || act === 'clickNewTab' || act === 'download') && !seen(text)) return bad(`no element named "${text}" was seen while recording`);
        if (act === 'clickInFrame') {
          const frame = need('frame');
          return void (frame && plan.push({ do: 'clickInFrame', say, frame, text }));
        }
        if (act === 'download') {
          const file = s(o.file, 120);
          return void plan.push({ do: 'download', say, text, ...(file ? { file } : {}) });
        }
        return void plan.push({ do: act, say, text } as PlanStep);
      }
      case 'textIn': {
        const region = need('region');
        const text = need('text');
        return void (region && text && plan.push({ do: 'textIn', say, region, text }));
      }
      case 'countAtLeast': {
        const text = need('text');
        const n = Math.max(1, Math.min(500, Math.round(Number(o.n) || 1)));
        return void (text && plan.push({ do: 'countAtLeast', say, text, n }));
      }
      case 'tableHas': {
        const cells = (Array.isArray(o.cells) ? o.cells : []).map((c) => s(c, 120)).filter(Boolean).slice(0, 8);
        if (!cells.length) return bad('missing "cells"');
        return void plan.push({ do: 'tableHas', say, cells });
      }
      default:
        return void plan.push({ do: act, say } as PlanStep);
    }
  });
  if (plan.length && plan[0].do !== 'open') plan.unshift({ do: 'open', say: 'Open the start page', path: '/' });
  if (plan.length && !hasCheck(plan)) problems.push('no check step: this test could never fail, so it is not automated (add a check such as visible, pageKind or sectionShowsOpened)');
  return { plan, problems };
}

// ---------- planner format (specs/*.plan.md) ----------

export interface PlanCase {
  id?: string;
  title: string;
  scenario: string;
  steps: string[];
  expected: string;
  priority: string;
  suites: string[];
  automation: 'automated' | 'manual';
  plan?: PlanStep[];
  covers?: string[];
}

export const planPath = (feature: string): string => `specs/${feature}.plan.md`;

/**
 * Same layout the playwright-test-planner writes, so the planner/generator/healer agents can read and extend it.
 * One section per feature, one scenario per test case; manual cases are listed and marked.
 */
export function planMarkdown(o: { feature: string; page: string; summary?: string; startUrl: string; cases: PlanCase[] }): string {
  const L: string[] = [];
  L.push(`# ${o.feature} test plan`, '');
  L.push('## Application Overview', '');
  L.push(`${o.summary ?? `The ${o.feature} feature on the ${o.page} page.`}`, '', `Start: ${o.startUrl}. Written by QA Forge from a recorded walkthrough; approved by the tester.`, '');
  L.push('## Test Scenarios', '');
  L.push(`### 1. ${o.feature}`, '', `**Seed:** \`${SEED_PATH}\``, '');
  o.cases.forEach((c, i) => {
    L.push(`#### 1.${i + 1} ${c.id ? `${c.id} ` : ''}${c.title}`, '');
    L.push(`**Scenario:** ${c.scenario || c.title}  `, `**Priority:** ${c.priority} · **Suites:** ${c.suites.join(', ')}${c.covers?.length ? ` · **Covers:** ${c.covers.join(', ')}` : ''}${c.automation === 'manual' ? ' · **Manual** (a person checks this)' : ''}`, '');
    L.push('**Steps:**');
    const steps = c.plan?.length ? c.plan.map((p) => p.say) : c.steps;
    steps.forEach((t, n) => L.push(`${n + 1}. ${t}`));
    L.push('', '**Expected Results:**', `- ${c.expected}`, '');
  });
  return L.join('\n');
}

// ---------- generator ----------

const q = (v: string): string => JSON.stringify(v);
/** Text for a `// comment`: one line (Phase 0.7: \r, \u2028 and \u2029 also end a line in JavaScript). */
const oneLine = (s: string): string => s.replace(/[\r\n\u2028\u2029]+/g, ' ');
const indent = (code: string, n: number): string => code.split('\n').map((l) => (l ? ' '.repeat(n) + l : l)).join('\n');

function stepCode(p: PlanStep, dataVar: string | null): string {
  switch (p.do) {
    case 'open':
      return `await R.open(page, ${q(p.path)});`;
    case 'click':
      return `await R.click(page, ${q(p.text)}${p.within ? `, ${q(p.within)}` : ''});`;
    case 'fill': {
      const m = /^\{\{(\w+)\}\}$/.exec(p.value);
      return `await R.fill(page, ${q(p.field)}, ${m && dataVar ? `${dataVar}.${m[1]}` : q(p.value)});`;
    }
    case 'press':
      return `await R.press(page, ${q(p.key)});`;
    case 'back':
      return `await page.goBack({ waitUntil: 'domcontentloaded' });`;
    case 'visible':
      return p.exact ? `await R.visible(page, ${q(p.text)}, { exact: true });` : `await R.visible(page, ${q(p.text)});`;
    case 'landsOnPath':
      return `await R.landsOnPath(page, ${q(p.path)});`;
    case 'pageKind':
      return `await R.expectPageKind(page, ${q(p.kind)});`;
    case 'headingContains':
      return `await R.headingContains(page, ${q(p.text)});`;
    case 'categoryHasProducts':
      return `await R.categoryHasProducts(page);`;
    case 'categoryContainsProduct':
      return `await R.categoryContainsProduct(page, ${q(p.name)});`;
    case 'productTitleMatches':
      return `await R.productTitleMatches(page, ${q(p.text)});`;
    case 'productBuyable':
      return `await R.productBuyable(page);`;
    case 'landingMatches':
      return `await R.landingMatches(page, { linkText: ${q(p.linkText)}, bannerText: ${q(p.bannerText)}${p.imageFiles?.length ? `, imageFiles: ${JSON.stringify(p.imageFiles)}` : ''} });`;
    case 'imagesHaveAlt':
      return `await R.imagesHaveAlt(page);`;
    case 'imagesLoad':
      return `await R.imagesLoad(page);`;
    case 'linksNotBroken':
      return `await R.linksNotBroken(page);`;
    case 'forEachBannerButton':
      // Every banner button found at run time is opened and checked on its own; all failures are reported.
      return `await R.eachBannerButton(page, ${JSON.stringify(p.checks)});`;
    case 'openAnyProduct':
      return `await R.openAnyProduct(page${p.within ? `, ${q(p.within)}` : ''});`;
    case 'reopenProduct':
      return `await R.reopenProduct(page, ${p.n});`;
    case 'sectionShowsOpened':
      return `await R.sectionShowsOpened(page, ${q(p.section)});`;
    case 'sectionNoDuplicates':
      return `await R.sectionNoDuplicates(page, ${q(p.section)});`;
    case 'select':
      return `await R.select(page, ${q(p.field)}, ${q(p.option)});`;
    case 'check':
      return `await R.check(page, ${q(p.field)}, ${p.on});`;
    case 'hover':
      return `await R.hover(page, ${q(p.text)});`;
    case 'clickNewTab':
      return `page = await R.clickNewTab(page, ${q(p.text)});`;
    case 'clickInFrame':
      return `await R.clickInFrame(page, ${q(p.frame)}, ${q(p.text)});`;
    case 'fillInFrame':
      return `await R.fillInFrame(page, ${q(p.frame)}, ${q(p.field)}, ${q(p.value)});`;
    case 'urlContains':
      return `await R.urlContains(page, ${q(p.text)});`;
    case 'titleContains':
      return `await R.titleContains(page, ${q(p.text)});`;
    case 'textIn':
      return `await R.textIn(page, ${q(p.region)}, ${q(p.text)});`;
    case 'countAtLeast':
      return `await R.countAtLeast(page, ${q(p.text)}, ${p.n});`;
    case 'waitGone':
      return `await R.waitGone(page, ${q(p.text)});`;
    case 'fieldError':
      return `await R.fieldError(page, ${q(p.field)}${p.text ? `, ${q(p.text)}` : ''});`;
    case 'tableHas':
      return `await R.tableHas(page, ${JSON.stringify(p.cells)});`;
    case 'download':
      return `await R.download(page, ${q(p.text)}${p.file ? `, ${q(p.file)}` : ''});`;
  }
}

export interface SpecInput {
  id: string;
  title: string;
  page: string;
  feature: string;
  priority: string;
  suites: string[];
  /** Section title in the plan (the feature). */
  section: string;
  /** Scenario number in the plan, e.g. "1.2". */
  scenarioNo: string;
  plan: PlanStep[];
  testData?: Record<string, string>;
  /** The site doesn't behave as expected yet: the test checks the expected behaviour and is marked test.fail(). */
  knownBug?: string;
  /** G1: written as @payment / @destructive so production runs leave it out. */
  risk?: 'payment' | 'destructive' | null;
  /** G6: starts signed in with the project's test account. */
  login?: boolean;
}

export const specPath = (page: string, id: string): string => `tests/${page}/${id.toLowerCase()}.spec.ts`;

/** Playwright code from a plan: deterministic, same input → same file. */
export function generateSpec(c: SpecInput): string {
  const usesData = c.plan.some((p) => p.do === 'fill' && /^\{\{\w+\}\}$/.test(p.value)) && !!c.testData && Object.keys(c.testData).length > 0;
  const tags = [...new Set([...c.suites.map((x) => `@${x}`), `@${c.page}`, `@${c.feature}`, `@${c.priority}`, ...(c.knownBug ? ['@known-bug'] : []), ...(c.risk ? [`@${c.risk}`] : []), ...(c.login ? ['@auth'] : [])])];
  const L: string[] = [];
  L.push(`// spec: ${oneLine(planPath(c.feature))}`, `// seed: ${SEED_PATH}`, `// Plan scenario ${oneLine(String(c.scenarioNo))}. Generated by QA Forge (rule-based, no AI code). Checks live in ${RULES_PATH}.`);
  L.push(`import { test } from '../../src/fixtures/test-base';`);
  L.push(`import { visualStep } from '../../src/utils/visualStep';`);
  L.push(`import * as R from '../../src/rules/qa-forge-rules';`);
  if (usesData) L.push(`import data from '../../test-data/data.json';`);
  L.push('');
  L.push(`test.describe(${q(c.section)}, () => {`);
  // a step that opens a new tab switches `page`, so the test gets its own variable
  const newTab = c.plan.some((p) => p.do === 'clickNewTab');
  L.push(`  test(${q(`${c.id} ${c.title}`)}, { tag: [${tags.map(q).join(', ')}] }, async ({ page${newTab ? ': start' : ''} }) => {`);
  if (newTab) L.push(`    let page = start;`);
  if (c.knownBug) {
    L.push(`    // Known bug: this test checks the EXPECTED behaviour, so it is marked as an expected failure.`);
    L.push(`    // Playwright reports it as an unexpected pass when the site is fixed: then remove this line.`);
    L.push(`    test.fail(true, ${q(`Known bug: ${c.knownBug}`)});`);
  }
  // a flow through several pages on a slow site needs more than the default test time
  if (c.plan.filter((p) => ['open', 'openAnyProduct', 'reopenProduct', 'clickNewTab', 'back'].includes(p.do)).length >= 3) L.push(`    test.slow(); // opens several pages`);
  // data.json may hold other keys too (e.g. the template's "$comment" text): read only its "ai" block
  if (usesData) L.push(`    const d = (data as unknown as { ai: Record<string, Record<string, string>> }).ai[${q(c.id)}];`);
  // GAP-12: Arrange / Act / Assert
  const sections = aaaSections(c.plan.map(phaseOf));
  c.plan.forEach((p, i) => {
    if (i) L.push('');
    L.push(...aaaComments(sections, i, '    ', c.login ? 'signed in by the @auth fixture' : ''));
    L.push(`    // ${i + 1}. ${oneLine(p.say)}`);
    L.push(`    await visualStep(page, ${q(p.say)}, async () => {`);
    L.push(indent(stepCode(p, usesData ? 'd' : null), 6));
    L.push(`    });`);
  });
  L.push(...aaaTail(sections, '    '));
  L.push('  });', '});', '');
  return L.join('\n');
}

const CHECKS = new Set(['visible', 'landsOnPath', 'pageKind', 'headingContains', 'categoryHasProducts', 'categoryContainsProduct', 'productTitleMatches', 'productBuyable', 'landingMatches', 'imagesHaveAlt', 'imagesLoad', 'linksNotBroken', 'forEachBannerButton', 'sectionShowsOpened', 'sectionNoDuplicates', 'urlContains', 'titleContains', 'textIn', 'countAtLeast', 'fieldError', 'tableHas', 'download']);
/** GAP-12: which part of Arrange / Act / Assert a plan step belongs to. */
export function phaseOf(p: PlanStep): StepPhase {
  if (p.do === 'open') return 'setup';
  return CHECKS.has(p.do) ? 'check' : 'action';
}
