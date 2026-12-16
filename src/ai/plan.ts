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

export const RULES_PATH = 'src/rules/qa-forge-rules.ts';
export const RULES_VERSION = 4;
export const SEED_PATH = 'tests/seed.spec.ts';

export type PageKind = 'product' | 'category' | 'search' | 'home' | 'page';
export type BannerCheck = 'landingMatches' | 'categoryHasProducts' | 'imagesLoad';

export type PlanStep = { say: string } & (
  | { do: 'open'; path: string }
  | { do: 'click'; text: string; within?: string }
  | { do: 'fill'; field: string; value: string }
  | { do: 'press'; key: string }
  | { do: 'back' }
  | { do: 'visible'; text: string }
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
);
export type PlanAction = PlanStep['do'];

/** The vocabulary, as shown to the AI. */
export const PLAN_VOCAB = `PLAN STEPS (each {"do": ..., "say": "the step in plain words", ...args}):
- open {path}: go to a path on the site, e.g. "/saudi-en/"
- click {text, within?}: click the link/button with this exact visible text; "within" = text of the block (e.g. banner) that contains it
- fill {field, value}: type into the field with this label/placeholder; value may be "{{key}}" from testData
- press {key}: e.g. "Enter"
- back: browser back
- visible {text}: this text, placeholder, button or link name is visible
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
Every automated case MUST end with at least one check step (anything other than open/click/fill/press/back/openAnyProduct/reopenProduct): a test without a check cannot fail and proves nothing.
Manual cases (a person must judge) have no plan.`;

const ACTIONS = new Set<PlanAction>(['open', 'click', 'fill', 'press', 'back', 'visible', 'landsOnPath', 'pageKind', 'headingContains', 'categoryHasProducts', 'categoryContainsProduct', 'productTitleMatches', 'productBuyable', 'landingMatches', 'imagesHaveAlt', 'imagesLoad', 'linksNotBroken', 'forEachBannerButton', 'openAnyProduct', 'reopenProduct', 'sectionShowsOpened', 'sectionNoDuplicates']);
const KINDS: PageKind[] = ['product', 'category', 'search', 'home', 'page'];
const BANNER_CHECKS: BannerCheck[] = ['landingMatches', 'categoryHasProducts', 'imagesLoad'];

const ACTION_ONLY = new Set<PlanAction>(['open', 'click', 'fill', 'press', 'back', 'openAnyProduct', 'reopenProduct']);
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
      case 'visible':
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
      return `await R.visible(page, ${q(p.text)});`;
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
}

export const specPath = (page: string, id: string): string => `tests/${page}/${id.toLowerCase()}.spec.ts`;

/** Playwright code from a plan: deterministic, same input → same file. */
export function generateSpec(c: SpecInput): string {
  const usesData = c.plan.some((p) => p.do === 'fill' && /^\{\{\w+\}\}$/.test(p.value)) && !!c.testData && Object.keys(c.testData).length > 0;
  const tags = [...new Set([...c.suites.map((x) => `@${x}`), `@${c.page}`, `@${c.feature}`, `@${c.priority}`, ...(c.knownBug ? ['@known-bug'] : []), ...(c.risk ? [`@${c.risk}`] : [])])];
  const L: string[] = [];
  L.push(`// spec: ${planPath(c.feature)}`, `// seed: ${SEED_PATH}`, `// Plan scenario ${c.scenarioNo}. Generated by QA Forge (rule-based, no AI code). Checks live in ${RULES_PATH}.`);
  L.push(`import { test } from '../../src/fixtures/test-base';`);
  L.push(`import { visualStep } from '../../src/utils/visualStep';`);
  L.push(`import * as R from '../../src/rules/qa-forge-rules';`);
  if (usesData) L.push(`import data from '../../test-data/data.json';`);
  L.push('');
  L.push(`test.describe(${q(c.section)}, () => {`);
  L.push(`  test(${q(`${c.id} ${c.title}`)}, { tag: [${tags.map(q).join(', ')}] }, async ({ page }) => {`);
  if (c.knownBug) {
    L.push(`    // Known bug: this test checks the EXPECTED behaviour, so it is marked as an expected failure.`);
    L.push(`    // Playwright reports it as an unexpected pass when the site is fixed: then remove this line.`);
    L.push(`    test.fail(true, ${q(`Known bug: ${c.knownBug}`)});`);
  }
  if (usesData) L.push(`    const d = (data as Record<string, Record<string, Record<string, string>>>).ai[${q(c.id)}];`);
  c.plan.forEach((p, i) => {
    if (i) L.push('');
    L.push(`    // ${i + 1}. ${p.say.replace(/\n/g, ' ')}`);
    L.push(`    await visualStep(page, ${q(p.say)}, async () => {`);
    L.push(indent(stepCode(p, usesData ? 'd' : null), 6));
    L.push(`    });`);
  });
  L.push('  });', '});', '');
  return L.join('\n');
}
