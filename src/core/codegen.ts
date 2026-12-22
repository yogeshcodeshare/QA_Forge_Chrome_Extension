import { aaaComments, aaaSections, aaaTail, type StepPhase } from './aaa';
import { pagePattern } from './urlMatch';
import { signedInDraft } from './login';
import { SECRET_VALUE } from './sensitive';
import { riskOf, riskTag } from './risk';
import { describeStep, describeTarget, pathOf, type Draft, type Locator, type Step } from './steps';
import type { TestCase } from './types';

/**
 * Deterministic Playwright code generator (same input → same code; no AI).
 * Output follows the QA Forge template conventions (CLAUDE.md in the template):
 *   tests/<page>/<id>.spec.ts            one spec per recorded case (no merge conflicts)
 *   src/pages/locators/<page>.locators.ts recorded locators kept out of specs, reused across cases
 *   test-data/data.json                    typed values under "recorded" → "<TC id>"
 *   testcases/<page>/<TC id>.json          the readable test case (spec path filled in)
 */

export interface RepoFiles {
  /** Current text of src/pages/locators/<page>.locators.ts, if it exists. */
  locators?: string;
  /** Current text of test-data/data.json, if it exists. */
  data?: string;
  /** Repo-relative paths that already exist (to avoid overwriting a spec). */
  paths?: Set<string>;
}

export interface GeneratedFile {
  path: string;
  content: string;
  kind: 'testcase' | 'spec' | 'locators' | 'data' | 'schema';
  isNew: boolean;
}

export interface Generated {
  files: GeneratedFile[];
  /** Steps whose locator may be ambiguous or brittle: show before saving. */
  warnings: string[];
}

const ident = (s: string): string => {
  const words = s
    .normalize('NFKD')
    .replace(/[^\w\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5);
  const camel = words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join('');
  const safe = camel.replace(/^[^a-zA-Z_]+/, '');
  return safe || 'element';
};

/**
 * A TypeScript string literal for any text (Phase 0.7: page text and AI output are untrusted). Every line
 * terminator is escaped, so a name can never end the string or the line and become code.
 */
export const str = (s: string): string =>
  `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}'`;
/** Text for a `// comment`: one line, whatever it contains (\r, \u2028 and \u2029 also end a line in JavaScript). */
export const oneLine = (s: string): string => s.replace(/[\r\n\u2028\u2029]+/g, ' ');
/** Text inside a CSS attribute value in double quotes. */
const cssq = (s: string): string => oneLine(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Test data of a recording: every typed value (not passwords) and chosen option, with a stable
 * key (e.g. "enterKeywordOrItem"). Shared by the test-case form and the code generator, so a
 * value edited in the form is the value the generated test uses.
 */
export function dataEntries(draft: Draft): { stepId: string; key: string; value: string; label: string }[] {
  const out: { stepId: string; key: string; value: string; label: string }[] = [];
  const used = new Set<string>();
  for (const s of draft.steps) {
    if (!((s.type === 'fill' && !s.masked) || s.type === 'select')) continue;
    let k = s.locator ? locatorKey(s.locator).replace(/(Field|Textbox|Searchbox|Combobox)$/, '') || 'value' : 'value';
    for (let n = 2; used.has(k); n++) k = `${k.replace(/\d+$/, '')}${n}`;
    used.add(k);
    out.push({ stepId: s.id, key: k, value: s.value ?? '', label: describeTarget(s.locator) });
  }
  return out;
}

/** Playwright expression for a recorded locator (without the leading `page.`). */
export function locatorExpr(l: Locator): string {
  const base = baseExpr(l);
  if (l.unique || (l.within === undefined && l.nth === undefined)) return base;
  // The name matches several elements: the one in the nearest block with this text (or image), as recorded.
  if (l.within) {
    const near = l.withinAlt ? `has: page.locator(${str(`img[alt*="${cssq(l.within)}" i]`)})` : `hasText: ${str(l.within)}`;
    // visible only: carousels keep hidden copies of each slide with the same text
    return `locator('*').filter({ ${near} }).filter({ has: page.${base}.filter({ visible: true }) }).last().${base}.filter({ visible: true }).${l.nthIn ? `nth(${l.nthIn})` : 'first()'}`;
  }
  return `${base}.filter({ visible: true }).nth(${l.nth})`;
}

/**
 * GAP-13: the recorder saves backup locators for every element (test id, label, text, CSS path). A unique main
 * locator gets up to two unique backups with Playwright's `.or()`, so a renamed button or a changed CSS class
 * doesn't break the test. Not used when the main locator needs a position (several matches): `.or()` would
 * mix those matches with the backup's.
 */
export function locatorWithBackups(l: Locator, fallbacks: Locator[] = []): string {
  const main = locatorExpr(l);
  if (!l.unique) return main;
  const backups = fallbacks.filter((f) => f.unique && f.kind !== l.kind).slice(0, 2).map((f) => `.or(page.${baseExpr(f)})`);
  return backups.length ? `${main}${backups.join('')}.first()` : main;
}
const mainPart = (expr: string): string => expr.replace(/\.or\(page\..*$/, '');

/** The exact name as a regex that also allows icon-font glyphs (and spaces) around and between the words. */
export function iconSafe(name: string): string {
  const g = '[\\s\\uE000-\\uF8FF]';
  const words = oneLine(name).split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'));
  return `/^${g}*${words.join(`${g}+`)}${g}*$/`;
}

function baseExpr(l: Locator): string {
  switch (l.kind) {
    case 'role':
      return l.icons ? `getByRole(${str(l.role!)}, { name: ${iconSafe(l.name!)} })` : `getByRole(${str(l.role!)}, { name: ${str(l.name!)}, exact: true })`;
    case 'label':
      return `getByLabel(${str(l.name!)}, { exact: true })`;
    case 'placeholder':
      return `getByPlaceholder(${str(l.name!)}, { exact: true })`;
    case 'text':
      return l.icons ? `getByText(${iconSafe(l.text!)})` : `getByText(${str(l.text!)}, { exact: true })`;
    case 'testid':
      return `locator(${str(`[data-testid="${cssq(l.testId!)}"], [data-test="${cssq(l.testId!)}"], [data-qa="${cssq(l.testId!)}"]`)})`;
    case 'css':
      return `locator(${str(l.css!)})`;
  }
}

export function locatorKey(l: Locator): string {
  switch (l.kind) {
    case 'role':
      return ident(l.name!) + cap(ident(l.role!));
    case 'label':
    case 'placeholder':
      return ident(l.name!) + 'Field';
    case 'text':
      return ident(l.text!) + 'Text';
    case 'testid':
      return ident(l.testId!);
    case 'css':
      return 'element';
  }
}

const LOCATOR_LINE = /^ {2}(\w+): \(page: Page\) => page\.(.+),$/;

/** Parse a generated locators file into key → expression. Returns null if it isn't in our format. */
export function parseLocators(text: string): Map<string, string> | null {
  if (!/export const L = \{/.test(text)) return null;
  const map = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(LOCATOR_LINE);
    if (m) map.set(m[1], m[2]);
  }
  return map;
}

export function renderLocators(page: string, entries: Map<string, string>): string {
  const lines = [...entries.entries()].map(([k, e]) => `  ${k}: (page: Page) => page.${e},`);
  return [
    `import type { Page } from '@playwright/test';`,
    ``,
    `/**`,
    ` * Recorded locators for the "${page}" page, generated by QA Forge and shared by its specs.`,
    ` * Fix a changed locator here once and every test using it recovers.`,
    ` * Keep one entry per line in this format so QA Forge can add new ones.`,
    ` */`,
    `export const L = {`,
    ...lines,
    `};`,
    ``,
  ].join('\n');
}

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Generate all files for one recorded case.
 * `tc` must already carry its final id; `baseUrl` decides which navigations become relative paths.
 */
export function generate(recorded: Draft, tc: TestCase, baseUrl: string | string[], repo: RepoFiles = {}): Generated {
  // G7: a recording that signs in → the test starts signed in (@auth) instead of replaying the sign-in.
  const { draft, login } = signedInDraft(recorded);
  const warnings: string[] = [];
  const page = tc.page;
  const files: GeneratedFile[] = [];
  const tcPath = `testcases/${page}/${tc.id}.json`;

  // Manual cases (OTP, CAPTCHA, payment) are tracked as test cases only, per the template rules.
  if (tc.automation === 'manual') {
    const json = { ...tc };
    delete json.spec;
    files.push({ path: tcPath, content: JSON.stringify(json, null, 2) + '\n', kind: 'testcase', isNew: !repo.paths?.has(tcPath) });
    return { files, warnings: ['Contains manual steps: saved as a manual test case without a Playwright test.'] };
  }

  // ---- locators (merge into the page's locator file) ----
  const locPath = `src/pages/locators/${page}.locators.ts`;
  let entries = new Map<string, string>();
  if (repo.locators) {
    const parsed = parseLocators(repo.locators);
    if (!parsed) throw new Error(`${locPath} exists but is not in QA Forge's locator format, so it can't be extended safely. Rename it or restore the format.`);
    entries = parsed;
  }
  // matched on the main locator, so the same element recorded again (with or without backups) reuses its key
  const byExpr = new Map([...entries.entries()].map(([k, e]) => [mainPart(e), k]));
  const keyOf = (l: Locator, fallbacks?: Locator[]): string => {
    const expr = locatorWithBackups(l, fallbacks);
    const found = byExpr.get(mainPart(expr));
    if (found) {
      if (expr.length > (entries.get(found) ?? '').length) entries.set(found, expr); // gained backups
      return found;
    }
    let key = locatorKey(l);
    for (let n = 2; entries.has(key); n++) key = `${locatorKey(l)}${n}`;
    entries.set(key, expr);
    byExpr.set(mainPart(expr), key);
    return key;
  };

  // ---- data (typed values): same keys as the test case's "Test data"; edited values win ----
  const values: Record<string, string> = {};
  const keys = new Map(dataEntries(draft).map((e) => [e.stepId, e.key]));
  const valueOf = (s: Step): string => {
    const k = keys.get(s.id)!;
    values[k] = String(tc.testData?.[k] ?? s.value ?? '');
    return k;
  };

  // ---- steps → code ----
  let usesData = false;
  let usesEnv = false;
  let usesTestValue = false;
  // Every site of the project (production, QA, dev…) counts as "this site": its addresses become paths, so a
  // test recorded on QA runs on whichever site a run picks (BASE_URL).
  const origins = new Set(
    (Array.isArray(baseUrl) ? baseUrl : [baseUrl]).flatMap((b) => {
      try {
        return [new URL(b).origin];
      } catch {
        return [];
      }
    }),
  );
  const foreign = new Set<string>();

  const body: string[] = [];
  const action = (s: Step): string | null => {
    const l = s.locator;
    const loc = l ? `L.${keyOf(l, s.fallbacks)}(page)` : '';
    switch (s.type) {
      case 'navigate': {
        const u = (() => {
          try {
            return new URL(s.url);
          } catch {
            return null;
          }
        })();
        if (u && origins.has(u.origin)) return `await page.goto(${str(pathOf(s.url))});`;
        if (u && /^https?:$/.test(u.protocol)) foreign.add(u.host);
        return `await page.goto(${str(s.url)});`;
      }
      case 'click':
        return `await ${loc}.click();`;
      case 'fill': {
        if (s.masked && s.secret) {
          // Phase 1.1: a card / code / PIN is never recorded; the test uses the site team's TEST_ value (skipped without it)
          usesTestValue = true;
          return `await ${loc}.fill(testValue(${str(SECRET_VALUE[s.secret])}));`;
        }
        if (s.masked) {
          usesEnv = true;
          return `await ${loc}.fill(env.user.password);`;
        }
        const k = valueOf(s);
        usesData = true;
        return `await ${loc}.fill(d.${k});`;
      }
      case 'select': {
        const k = valueOf(s);
        usesData = true;
        return `await ${loc}.selectOption({ label: d.${k} });`;
      }
      case 'check':
        return `await ${loc}.check();`;
      case 'uncheck':
        return `await ${loc}.uncheck();`;
      case 'press':
        return `await ${loc}.press(${str(s.value ?? 'Enter')});`;
      case 'assert':
        switch (s.check) {
          case 'urlContains':
            return `await expect(page).toHaveURL(new RegExp(${str(escapeRegex(s.value ?? ''))}));`;
          case 'visible':
            return `await expect(${loc}).toBeVisible();`;
          case 'hasText':
            return `await expect(${loc}).toHaveText(${str(s.value ?? '')});`;
          case 'containsText':
            return `await expect(${loc}).toContainText(${str(s.value ?? '')});`;
          case 'hasValue':
            return `await expect(${loc}).toHaveValue(${str(s.value ?? '')});`;
          case 'count':
            return `await expect(${loc}).toHaveCount(${Number(s.value ?? 1)});`;
          default:
            return `await expect(${loc}).toBeVisible();`;
        }
      case 'landed': {
        const path = (() => {
          try {
            return new URL(s.url).pathname;
          } catch {
            return s.url;
          }
        })();
        // Path must end there: "/adults-gifts" or "/adults-gifts?p=2", not "/adults-gifts-sale".
        // parts that change on every visit ("/referer/<encoded>", tokens) match any value
        const url = `await expect(page).toHaveURL(new RegExp(${str(pagePattern(path, escapeRegex))}));`;
        return s.value ? `${url}
      await expect(page.locator('h1').first()).toContainText(${str(s.value)}, { ignoreCase: true });` : url;
      }
      case 'shot':
        // The tester's own screenshot: visualStep attaches the picture of this moment to the report.
        return `await page.waitForLoadState('domcontentloaded');`;
      case 'note':
      case 'manual':
        return null;
    }
  };

  // GAP-12: Arrange / Act / Assert. Opening the page and closing the cookie / pop-up banner before the first
  // action are the arrangement; checks after the last action are the assertions.
  const coded = draft.steps.map((s) => ({ s, code: action(s) })).filter((x): x is { s: Step; code: string } => !!x.code);
  const phases: StepPhase[] = [];
  coded.forEach(({ s }, i) => {
    const banner = /cookie|accept|consent|close|dismiss|no thanks|got it/i.test(s.locator?.name ?? '') && !phases.includes('action');
    phases.push(
      s.type === 'assert' || s.type === 'landed' ? 'check'
        : s.type === 'navigate' || (s.type === 'click' && banner) ? 'setup'
          : s.type === 'shot' ? (phases[i - 1] ?? 'setup')
            : 'action',
    );
  });
  const sections = aaaSections(phases).map((x, i) => (coded[i].s.type === 'shot' ? { ...x, guard: false } : x));
  const arrangeNote = login || tc.login ? 'signed in by the @auth fixture' : '';
  for (const [i, { s, code }] of coded.entries()) {
    body.push(...aaaComments(sections, i, '    ', arrangeNote));
    if (s.locator && ((!s.locator.unique && !s.locator.within) || s.locator.kind === 'css')) {
      warnings.push(`Step ${s.idx} (${describeStep(s)}): ${s.locator.unique ? 'uses a CSS path, which breaks easily' : 'locator matched more than one element'}. Review it in ${locPath}.`);
    }
    const note = s.note ? `    // ${oneLine(s.note)}\n` : '';
    body.push(`${note}    await visualStep(page, ${str(describeStep(s))}, async () => {\n      ${code}\n    });`);
  }

  body.push(...aaaTail(sections, '    '));
  for (const h of foreign) warnings.push(`Opens ${h}, which is not one of this project's sites: the test always goes there, whatever site a run picks. If it is your dev or QA site, add it in Settings → Environments first.`);
  const noCheck = !draft.steps.some((s) => s.type === 'assert');
  if (noCheck) {
    warnings.push('No check recorded: the test only clicks through, so it is saved as "planned" and skipped in runs. Add a check (Alt+C) so it can actually fail.');
  }

  const specPath = `tests/${page}/${tc.id.toLowerCase()}.spec.ts`;
  if (repo.paths?.has(specPath)) throw new Error(`${specPath} already exists. Pick another id.`);

  const tags = [...tc.suites.map((s) => `@${s}`), `@${page}`, `@${tc.feature}`, `@${tc.priority}`, ...(login || tc.login ? ['@auth'] : []), ...riskTag(riskOf(tc))];
  const uniqTags = [...new Set(tags)];
  const imports = [
    `import { test, expect } from '../../src/fixtures/test-base';`,
    `import { visualStep } from '../../src/utils/visualStep';`,
    `import { L } from '../../src/pages/locators/${page}.locators';`,
    ...(usesEnv ? [`import { env } from '../../src/config/env';`] : []),
    ...(usesData ? [`import data from '../../test-data/data.json';`] : []),
  ];
  const spec = [
    `// Generated by QA Forge from a recording (${new Date(draft.createdAt).toISOString().slice(0, 10)}). Edit freely.`,
    ...imports,
    ``,
    ...(usesData ? [`const d = data.recorded[${str(tc.id)}];`, ``] : []),
    `test.describe(${str(cap(page))}, () => {`,
    `  test(${str(`${tc.id} ${tc.title}`)}, { tag: [${uniqTags.map(str).join(', ')}] }, async ({ page${usesTestValue ? ', testValue' : ''} }) => {`,
    // G2: a test with no check can never fail: it is kept as "planned" and skipped (not counted as passed)
    ...(noCheck ? [`    test.fixme(true, 'No check recorded yet: add one (Alt+C while recording) so this test can fail.');`] : []),
    body.join('\n'),
    `  });`,
    `});`,
    ``,
  ].join('\n');

  files.push({ path: tcPath, content: JSON.stringify({ ...tc, ...(login ? { login: true } : {}), spec: specPath }, null, 2) + '\n', kind: 'testcase', isNew: !repo.paths?.has(tcPath) });
  files.push({ path: specPath, content: spec, kind: 'spec', isNew: true });
  files.push({ path: locPath, content: renderLocators(page, entries), kind: 'locators', isNew: !repo.locators });

  if (usesData) {
    let data: Record<string, unknown> = {};
    if (repo.data) {
      try {
        data = JSON.parse(repo.data) as Record<string, unknown>;
      } catch {
        throw new Error('test-data/data.json is not valid JSON, so recorded values can\'t be added. Fix it first.');
      }
    }
    const recorded = { ...((data.recorded as Record<string, unknown>) ?? {}), [tc.id]: values };
    files.push({ path: 'test-data/data.json', content: JSON.stringify({ ...data, recorded }, null, 2) + '\n', kind: 'data', isNew: !repo.data });
  }

  return { files, warnings };
}
