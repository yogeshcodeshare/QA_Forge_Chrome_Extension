/**
 * Builds the project's Web Automation Document from the repo itself, so it never lags behind the code:
 *   docs/automation/<Project>-Web-Automation-Document.md  and  .pdf
 * What goes in, and in which order, is described in docs/automation/RULES.md (its three marked sections are
 * copied in as they are). Only names of settings and test data appear, never their values.
 *
 *   npm run doc:automation              Markdown + PDF (PDF through Playwright's Chromium, or the installed Chrome)
 *   npm run doc:automation -- --no-pdf  Markdown only
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { chromium } from '@playwright/test';
import config from '../../playwright.config';
import { loadProject, ROOT, type TestCase } from './core';
import { checkFile, specFiles, testsIn } from './aaa';

// ---------- a tiny document model, rendered to Markdown and HTML ----------
type Block =
  | { p: string }
  | { list: string[]; ordered?: boolean }
  | { table: { head: string[]; rows: string[][] } }
  | { code: string }
  | { diagram: string[][] }
  | { h3: string };
interface Section { title: string; blocks: Block[] }

const OUT_DIR = path.join(ROOT, 'docs', 'automation');
const RULES = path.join(OUT_DIR, 'RULES.md');

const read = (rel: string): string => {
  try {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
  } catch {
    return '';
  }
};
const readJson = <T>(rel: string, fallback: T): T => {
  try {
    return JSON.parse(read(rel)) as T;
  } catch {
    return fallback;
  }
};
const files = (dir: string, ext: RegExp): string[] => {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    return e.isDirectory() ? files(rel, ext) : ext.test(e.name) ? [rel] : [];
  });
};
const count = <T>(xs: T[], key: (x: T) => string): [string, number][] => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
};
/** The first sentence of a comment ("e.g." / "i.e." / "etc." don't end it; a closing ":" becomes "."). */
function firstSentence(raw: string): string {
  const text = raw.replace(/^(GAP-\d+|G\d+|Phase [\d.]+|M\d+|Plan \w+)[:)]\s*/i, '');
  const safe = text.replace(/\b(e\.g|i\.e|etc|vs)\./g, (m) => m.replace(/\./g, '\u2024'));
  const m = safe.match(/^(.+?\.)(\s|$)/);
  const out = (m ? m[1] : safe).replace(/\u2024/g, '.');
  const cap = out.charAt(0).toUpperCase() + out.slice(1);
  return cap.length > 220 ? `${cap.slice(0, 217)}…` : cap;
}
/** The first sentence of the JSDoc block just before `index` in `src`. */
function docBefore(src: string, index: number): string {
  const before = src.slice(0, index).trimEnd();
  if (!before.endsWith('*/')) return '';
  const start = before.lastIndexOf('/**');
  if (start < 0) return '';
  const text = before
    .slice(start + 3, -2)
    .split('\n')
    .map((l) => l.replace(/^\s*\*\s?/, '').trim())
    .filter((l) => l && !l.startsWith('@'))
    .join(' ');
  return firstSentence(text);
}
/** A file's description: the first JSDoc block before its first export. */
const headerOf = (src: string): string => {
  const end = src.search(/^export /m);
  const m = (end >= 0 ? src.slice(0, end) : src).match(/\/\*\*([\s\S]*?)\*\//);
  if (!m) return '';
  return firstSentence(m[1].split('\n').map((l) => l.replace(/^\s*\*\s?/, '').trim()).filter((l) => l && !l.startsWith('@')).join(' '));
};
/** A marked section of RULES.md, without its own heading. */
function rulesPart(name: string): string {
  const src = fs.existsSync(RULES) ? fs.readFileSync(RULES, 'utf8') : '';
  const m = src.match(new RegExp(`<!-- ${name}:start -->([\\s\\S]*?)<!-- ${name}:end -->`));
  return m ? m[1].replace(/^\s*##[^\n]*\n/, '').trim() : '';
}
/** Markdown from RULES.md as blocks (paragraphs, lists, bold sub-titles). */
function mdBlocks(md: string): Block[] {
  const out: Block[] = [];
  let list: string[] = [];
  let ordered = false;
  const flush = (): void => {
    if (list.length) out.push({ list, ordered });
    list = [];
  };
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    const item = line.match(/^([-*]|\d+\.)\s+(.*)$/);
    if (item) {
      if (!list.length) ordered = /\d/.test(item[1]);
      list.push(item[2]);
    }
    else if (!line) flush();
    else if (/^\*\*[^*]+\*\*$/.test(line)) {
      flush();
      out.push({ h3: line.slice(2, -2) });
    } else {
      flush();
      out.push({ p: line });
    }
  }
  flush();
  return out;
}

// ---------- facts from the repo ----------
const project = loadProject();
const manifest = readJson<{ templateVersion?: string; project?: { description?: string; homePath?: string; locale?: string; pageLoadSlaMs?: number }; pages?: string[]; features?: string[] }>('qa-forge.project.json', {});
const pkg = readJson<{ engines?: Record<string, string>; scripts?: Record<string, string>; devDependencies?: Record<string, string>; dependencies?: Record<string, string> }>('package.json', {});
const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
const git = (args: string[]): string => {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
};
const commit = git(['rev-parse', '--short', 'HEAD']);
const today = new Date().toISOString().slice(0, 10);
const name = project.name || 'Project';
const slug = name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'Project';
const docTitle = `${name} Web Automation Document`;

const TOOL_INFO: Record<string, string> = {
  '@playwright/test': 'Test framework and runner: browsers, auto-waiting, assertions, fixtures, reports, trace and video.',
  typescript: 'Language of the tests and framework, in strict mode.',
  tsx: 'Runs the TypeScript scripts (suites, summaries, this document) without a build step.',
  eslint: 'Code checks (lint).',
  'typescript-eslint': 'TypeScript rules for ESLint.',
  'eslint-plugin-playwright': 'Playwright rules for ESLint (missing await, fixed waits, focused tests …).',
  '@eslint/js': 'ESLint recommended JavaScript rules.',
  ajv: 'Checks every test case JSON against testcases/testcase.schema.json.',
  dotenv: 'Reads settings from .env (never committed).',
  nodemailer: 'Sends result e-mails.',
  '@types/node': 'Node.js types for TypeScript.',
  '@types/nodemailer': 'Types for nodemailer.',
};

/** Playwright features, listed only when the code uses them. */
const BUILT_INS: { name: string; use: string; re: RegExp }[] = [
  { name: 'Fixtures (test.extend)', use: 'Page objects, sign-in, pop-ups and the production guard are given to each test (replaces BaseTest).', re: /\.extend<|\.extend\(/ },
  { name: 'getByRole', use: 'Find elements by role and accessible name (first choice).', re: /getByRole\(/ },
  { name: 'getByLabel', use: 'Find form fields by their label.', re: /getByLabel\(/ },
  { name: 'getByPlaceholder', use: 'Find inputs by their placeholder.', re: /getByPlaceholder\(/ },
  { name: 'getByText', use: 'Find elements by visible text.', re: /getByText\(/ },
  { name: 'getByTestId', use: 'Find elements by test id.', re: /getByTestId\(/ },
  { name: 'locator.filter / has / hasText', use: 'Narrow a locator to the right element.', re: /\.filter\(|hasText:/ },
  { name: 'Auto-waiting actions', use: 'click, fill, selectOption … wait until the element is ready (no explicit waits).', re: /\.(click|fill|selectOption)\(/ },
  { name: 'Web-first assertions', use: 'expect(locator).toBeVisible / toHaveText / toHaveURL … retry until true.', re: /\.(toBeVisible|toHaveText|toHaveURL|toHaveTitle|toContainText|toHaveCount|toHaveAttribute)\(/ },
  { name: 'expect.soft', use: 'Report several failed checks in one test.', re: /expect\.soft\(/ },
  { name: 'expect.poll', use: 'Retry a custom check until it passes.', re: /expect\.poll\(/ },
  { name: 'test.step', use: 'Named steps in the report (visualStep adds a screenshot to each).', re: /test\.step\(/ },
  { name: 'testInfo.attach', use: 'Screenshots and notes attached to the report.', re: /\.attach\(/ },
  { name: 'Annotations', use: 'Reasons shown on a test (known bug, production guard).', re: /annotations\.push\(/ },
  { name: 'test.skip / test.fixme', use: 'Skip with a clear reason (e.g. no test account).', re: /test\.(skip|fixme)\(/ },
  { name: 'Tags', use: 'Suites, page, feature and priority on each test; runs pick tests by tag (--grep).', re: /tag:\s*\[/ },
  { name: 'Network routing (route)', use: 'Production guard: blocks payment requests on the live site.', re: /\.route\(/ },
  { name: 'storageState', use: 'Sign in once and reuse the session.', re: /storageState/ },
  { name: 'addLocatorHandler', use: 'Closes pop-ups automatically when they cover the page.', re: /addLocatorHandler\(/ },
  { name: 'waitForLoadState', use: 'Wait for the page to settle instead of a fixed time.', re: /waitForLoadState\(/ },
  { name: 'APIRequestContext (request)', use: 'Check links and responses without the browser.', re: /\brequest\.(get|post|head|fetch)\(/ },
  { name: 'Dialogs (page.on)', use: 'Handle alerts and browser events.', re: /\.on\(\s*['"](dialog|response|request|console)['"]/ },
  { name: 'Frames (frameLocator)', use: 'Work inside iframes.', re: /frameLocator\(/ },
];

function sourceFiles(): { rel: string; src: string }[] {
  return [...files('src', /\.ts$/), ...files('tests', /\.ts$/)].map((rel) => ({ rel, src: read(rel) }));
}

const FOLDER_INFO: Record<string, string> = {
  '.github/workflows': 'CI/CD: GitHub Actions workflows.',
  '.claude/agents': 'Playwright AI agents (planner, generator, healer).',
  '.claude/prompts': 'Prompts for the AI agents.',
  docs: 'Documents: recordings of features, this automation document.',
  'docs/automation': 'The Web Automation Document and its rules.',
  'docs/features': 'Feature recordings: steps with screenshots.',
  scripts: 'Command-line tools: run a suite, check test cases, summaries.',
  'scripts/qa-forge': 'QA Forge tools (CLI, MCP server, notifications, this document).',
  specs: 'Test plans (AI planner format).',
  src: 'Framework code.',
  'src/ai': 'AI helpers (optional summaries).',
  'src/config': 'Configuration: base URL, environment, settings from .env.',
  'src/fixtures': 'Fixtures: setup and cleanup for every test.',
  'src/pages': 'Page objects.',
  'src/api': 'API helper on Playwright request: test data on test environments; reads only on production.',
  'src/components': 'Components: parts shown on many pages (header, search box), used by the page objects.',
  'src/rules': 'QA Forge rules library: reusable checks for generated tests.',
  'src/utils': 'Utilities: logger, visual steps, combined UI actions, error kinds.',
  'src/constants': 'Shared timeouts, assertion messages and tags.',
  'src/data': 'Test data made on the fly (factory) and data rows for data-driven tests.',
  testcases: 'Test cases as JSON, one file per case.',
  tests: 'Playwright tests, one folder per page.',
  'test-data': 'Test data.',
  examples: 'Reference example project.',
};
const ROOT_FILE_INFO: Record<string, string> = {
  'playwright.config.ts': 'Browsers, timeouts, retries, reports, trace and video.',
  'qa-forge.project.json': 'Project settings: name, website, environments, pages, features.',
  'suites.json': 'Named suites (sanity, smoke, regression …).',
  'package.json': 'Dependencies and npm commands.',
  'tsconfig.json': 'TypeScript settings (strict).',
  'eslint.config.mjs': 'Lint rules, including the Playwright plugin.',
  '.env.example': 'Settings template (the real .env is never committed).',
  'CLAUDE.md': 'Rules for AI agents writing tests.',
  'README.md': 'Start here.',
};
function folderTree(): string {
  const SKIP = /^(node_modules|playwright-report|test-results|results|blob-report|\.git|playwright|\.playwright-mcp)$/;
  const lines: string[] = [];
  const walk = (dir: string, depth: number): void => {
    const abs = path.join(ROOT, dir);
    const entries = fs.readdirSync(abs, { withFileTypes: true }).filter((e) => !SKIP.test(e.name)).sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const e of entries) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) {
        const n = files(rel, /./).length;
        if (!n) continue;
        const info = FOLDER_INFO[rel] ?? '';
        lines.push(`${'  '.repeat(depth)}${e.name}/`.padEnd(30) + `${info}${info ? ' ' : ''}(${n} file${n === 1 ? '' : 's'})`);
        if (depth < 1) walk(rel, depth + 1);
      } else if (depth === 0 && ROOT_FILE_INFO[e.name]) lines.push(e.name.padEnd(30) + ROOT_FILE_INFO[e.name]);
    }
  };
  walk('', 0);
  return lines.join('\n');
}

function pageObjects(dir = 'src/pages'): string[][] {
  return files(dir, /\.ts$/)
    .filter((f) => !f.endsWith('index.ts'))
    .flatMap((f) => {
      const src = read(f);
      const cls = src.match(/export (?:abstract )?class (\w+)(?: extends (\w+))?/);
      if (!cls) return [];
      const methods = [...src.matchAll(/^ {2}(?:public )?async (\w+)\(/gm)].map((m) => m[1]);
      return [[cls[1], cls[2] ?? '–', methods.join(', ') || '–', docBefore(src, cls.index ?? 0) || headerOf(src) || `The ${cls[1].replace(/Page$/, '')} page.`]];
    });
}
function fixtures(): string[][] {
  const src = read('src/fixtures/test-base.ts');
  const start = src.indexOf('.extend<');
  const body = start >= 0 ? src.slice(start) : '';
  const typeDoc = (k: string): string => {
    const m = src.match(new RegExp(`^\\s+${k}\\??:`, 'm'));
    return m ? docBefore(src, m.index ?? 0) : '';
  };
  const FIXTURE_INFO: Record<string, string> = {
    page: 'The browser page, with pop-up closing added.',
    context: 'The browser context, with the production guard added.',
    storageState: 'Signed-in session for tests tagged @auth (one per site, saved once per worker).',
  };
  const own = [...body.matchAll(/^ {2}(\w+): (?:\[)?async/gm)].map((m) => {
    const k = m[1];
    const page = /Page$/.test(k) ? `The ${k.replace(/Page$/, '')} page object, ready to use.` : '';
    return [k, docBefore(body, m.index ?? 0) || typeDoc(k) || FIXTURE_INFO[k] || page || 'Prepared for every test that asks for it.'];
  });
  const others = files('src/fixtures', /\.ts$/)
    .filter((f) => !f.endsWith('test-base.ts'))
    .map((f) => [path.basename(f), headerOf(read(f))]);
  return [...own, ...others];
}
/** For rules-library functions that have no comment of their own. */
const RULE_INFO: Record<string, string> = {
  open: 'Open a page of the site (a path under the base URL) and wait for it to settle.',
  acceptCookies: 'Close the cookie banner, pressing only buttons inside it (the most private choice first).',
  click: 'Click the visible link or button with this text (optionally inside a named block).',
  fill: 'Type a value into the field with this label, placeholder or name.',
  press: 'Press a key (Enter, Escape, Tab …).',
  pageKind: 'Tell what kind of page is open: product, category, search, home or other.',
  heading: 'The main heading of the page.',
  productNames: 'The product names shown on the page.',
  expectPageKind: 'Check the page is of this kind (e.g. a product page).',
  headingContains: 'Check the main heading contains this text.',
  categoryHasProducts: 'Check a category or search page lists products.',
  categoryContainsProduct: 'Check the listed products include this one.',
  productTitleMatches: 'Check the product page title matches this name.',
  productBuyable: 'Check the product page has a price and an add-to-cart button.',
  imagesHaveAlt: 'Check images have alternative text.',
  linksNotBroken: 'Check links answer without an error (up to a limit).',
  imagesLoad: 'Check images really load.',
  select: 'Choose an option in a drop-down.',
  check: 'Tick or untick a checkbox.',
  hover: 'Move the mouse over an element (opens menus).',
  clickInFrame: 'Click by text inside an iframe.',
  fillInFrame: 'Type into a field inside an iframe.',
  urlContains: 'Check the address contains this text.',
  titleContains: 'Check the browser title contains this text.',
  countAtLeast: 'Check this text appears at least n times.',
};
function rulesLibrary(): string[][] {
  const src = read('src/rules/qa-forge-rules.ts');
  return [...src.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => [m[1], docBefore(src, m.index ?? 0) || RULE_INFO[m[1]] || '–']);
}
function utilities(): string[][] {
  return [...files('src/utils', /\.ts$/), ...files('src/api', /\.ts$/), ...files('src/constants', /\.ts$/), ...files('src/data', /\.ts$/), ...files('src/config', /\.ts$/), ...files('src/ai', /\.ts$/)].map((f) => [f, headerOf(read(f)) || '–']);
}
function envSettings(): string[] {
  const src = read('src/config/env.ts');
  return [...new Set([...src.matchAll(/read\('([A-Z0-9_]+)'/g)].map((m) => m[1]))].sort();
}
function workflows(): string[][] {
  return files('.github/workflows', /\.ya?ml$/).map((f) => {
    const src = read(f);
    const title = src.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? path.basename(f);
    const on = src.match(/^on:\s*\n((?:[ \t]+.*\n|\s*\n)+)/m)?.[1] ?? '';
    const triggers = [...on.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]);
    const cron = [...on.matchAll(/cron:\s*'([^']+)'/g)].map((m) => m[1]);
    const label: Record<string, string> = { workflow_dispatch: 'button / QA Forge', push: 'push', pull_request: 'pull request', schedule: 'schedule', repository_dispatch: 'after a deployment' };
    return [path.basename(f), title, [...triggers.map((t) => label[t] ?? t), ...cron.map((c) => `cron ${c}`)].join(', ') || '–'];
  });
}
function testDataNames(): string[] {
  const out: string[] = [];
  const walk = (v: unknown, prefix: string): void => {
    if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, x] of Object.entries(v)) walk(x, prefix ? `${prefix}.${k}` : k);
    else if (prefix) out.push(prefix);
  };
  for (const f of files('test-data', /\.json$/)) walk(readJson<unknown>(f, {}), path.basename(f, '.json') === 'data' ? '' : path.basename(f, '.json'));
  return out;
}
const specCount = (): number => files('tests', /\.spec\.ts$/).length;
const recordings = (): string[][] =>
  files('docs/features', /README\.md$/).map((f) => {
    const parts = f.split('/');
    return [parts[2] ?? '', parts[3]?.slice(0, 10) ?? '', f];
  });

// ---------- the document ----------
function buildSections(): Section[] {
  const s: Section[] = [];
  const cases = project.cases;
  const automated = cases.filter((c) => c.automation === 'automated');
  const srcs = sourceFiles();

  s.push({ title: 'Project notes', blocks: mdBlocks(rulesPart('project-notes')) });

  s.push({
    title: 'Introduction',
    blocks: [
      { p: `This document describes the automated testing of **${name}**${manifest.project?.description ? ` (${manifest.project.description})` : ''}. It is built from the project repository on every change, so it always matches the code.` },
      {
        table: {
          head: ['Item', 'Value'],
          rows: [
            ['Website', project.baseUrl + (manifest.project?.homePath ?? '')],
            ['Pages covered', (manifest.pages ?? []).join(', ') || '–'],
            ['Features covered', (manifest.features ?? []).join(', ') || '–'],
            ['Test cases', `${cases.length} (${automated.length} automated, ${cases.length - automated.length} manual or planned)`],
            ['Playwright test files', String(specCount())],
            ['Language', manifest.project?.locale ?? '–'],
            ['Page load target', manifest.project?.pageLoadSlaMs ? `${manifest.project.pageLoadSlaMs} ms` : '–'],
          ],
        },
      },
    ],
  });

  s.push({
    title: 'Tools and technologies',
    blocks: [
      {
        table: {
          head: ['Tool', 'Version', 'Used for'],
          rows: [
            ['Node.js', pkg.engines?.node ?? '–', 'Runs Playwright and the scripts.'],
            ...Object.entries(deps).map(([k, v]) => [k, v.replace(/^[\^~]/, ''), TOOL_INFO[k] ?? '–']),
            ['GitHub Actions', '–', 'Runs the suites in the cloud (see CI/CD).'],
            ['QA Forge (Chrome extension)', '–', 'Records flows, writes test cases and tests, runs suites, reports and heals.'],
          ],
        },
      },
    ],
  });

  s.push({
    title: 'Framework design',
    blocks: [
      { list: [
        '**Automation approach:** hybrid framework. Data-driven (test data and settings outside the tests), keyword-style rules library for generated tests, Page Object Model for page-specific code.',
        '**Design patterns:** Page Object Model (one class per page), fixtures (dependency injection of pages and setup, instead of a BaseTest class), AAA (Arrange, Act, Assert) inside every test.',
        '**Principle:** single responsibility: tests describe behaviour, pages know the page, fixtures prepare and clean up, the rules library holds reusable checks.',
        '**Browser handling:** Playwright starts and configures the browsers (no driver factory needed). Each parallel worker gets its own browser (no ThreadLocal needed).',
      ] },
    ],
  });

  s.push({
    title: 'Architecture and data flow',
    blocks: [
      { diagram: [
        ['qa-forge.project.json · .env · playwright.config.ts', 'Configuration: website, environment, browsers, timeouts'],
        ['src/fixtures/test-base.ts', 'Fixtures: page objects, sign-in, pop-ups, production guard'],
        ['src/pages · src/rules · src/utils', 'Page objects, rules library, utilities'],
        ['tests/<page>/*.spec.ts  ←  testcases/ · test-data/', 'Tests (AAA), linked to test cases and data'],
        ['Playwright runner  (suites.json · tags)', 'On this PC, in GitHub Actions or in Chrome (QA Forge)'],
        ['Reports: HTML · JSON · screenshots · video · trace', 'Read by QA Forge: results, alerts, bug drafts, healing'],
      ] },
      { p: 'A test imports `test` from the fixtures, gets its page objects, runs its steps through them and checks the result. Settings come from the configuration; data from test-data. The runner picks tests by tag or suite and writes the reports.' },
    ],
  });

  s.push({ title: 'Folder structure', blocks: [{ code: folderTree() }] });

  const pages = pageObjects();
  const fx = fixtures();
  const rules = rulesLibrary();
  s.push({
    title: 'Layers',
    blocks: [
      { h3: 'Configuration' },
      { p: '`src/config/env.ts` reads `qa-forge.project.json` and `.env`. Settings (names only; values are in .env or the CI secrets):' },
      { list: [envSettings().map((e) => `\`${e}\``).join(', ') || '–'] },
      { h3: 'Fixtures (setup and cleanup)' },
      { table: { head: ['Fixture', 'What it does'], rows: fx } },
      { h3: 'Page objects' },
      pages.length ? { table: { head: ['Page object', 'Extends', 'Actions', 'About'], rows: pages } } : { p: 'No page objects yet.' },
      ...(pageObjects('src/components').length
        ? [{ h3: 'Components (parts shown on many pages)' } as Block, { table: { head: ['Component', 'Extends', 'Actions', 'About'], rows: pageObjects('src/components') } } as Block]
        : []),
      { h3: `Rules library (${rules.length} reusable steps and checks)` },
      rules.length ? { table: { head: ['Function', 'What it does'], rows: rules } } : { p: 'Not present.' },
      { h3: 'Utilities' },
      { table: { head: ['File', 'What it does'], rows: utilities() } },
    ],
  });

  const used = BUILT_INS.map((b) => ({ ...b, n: srcs.filter((f) => b.re.test(f.src)).length })).filter((b) => b.n > 0);
  s.push({
    title: 'Playwright built-in features used',
    blocks: [
      { p: 'Only features found in the code are listed, with the number of files using them. Playwright already gives what Selenium frameworks build by hand (element utilities, waits, driver factory, listeners).' },
      { table: { head: ['Feature', 'What we use it for', 'Files'], rows: used.map((b) => [b.name, b.use, String(b.n)]) } },
    ],
  });

  const cfgSrc = read('playwright.config.ts');
  const ci = (key: string): string => {
    const m = cfgSrc.match(new RegExp(`${key}:\\s*isCI\\s*\\?\\s*([^:,]+?)\\s*:\\s*([^,\\n]+)`));
    return m ? `${m[1].trim()} on CI, ${m[2].trim() === 'undefined' ? 'automatic' : m[2].trim()} locally` : String((config as Record<string, unknown>)[key] ?? '–');
  };
  const use = (config.use ?? {}) as Record<string, unknown>;
  const reporters = Array.isArray(config.reporter) ? config.reporter.map((r) => (Array.isArray(r) ? String(r[0]) : String(r))).join(', ') : String(config.reporter ?? '–');
  const browsers = [...(cfgSrc.match(/const BROWSERS = \{([\s\S]*?)\n\};/)?.[1] ?? '').matchAll(/^\s+'?([\w-]+)'?:/gm)].map((m) => m[1]);
  s.push({
    title: 'Test execution settings',
    blocks: [
      {
        table: {
          head: ['Setting', 'Value'],
          rows: [
            ['Test folder', String(config.testDir ?? '–')],
            ['Runs in parallel', config.fullyParallel ? 'yes (every test on its own)' : 'per file'],
            ['Retries', ci('retries')],
            ['Workers', ci('workers')],
            ['Test time limit', `${config.timeout ?? '–'} ms`],
            ['Assertion time limit', `${(config.expect as { timeout?: number } | undefined)?.timeout ?? '–'} ms`],
            ['Action / navigation time limit', `${use.actionTimeout ?? '–'} / ${use.navigationTimeout ?? '–'} ms`],
            ['Screenshot · video · trace', `${use.screenshot ?? '–'} · ${use.video ?? '–'} · ${use.trace ?? '–'}`],
            ['Reports', reporters],
            ['Default browsers', (config.projects ?? []).map((p) => p.name).join(', ') || '–'],
            ['Browsers available (QA_BROWSERS)', browsers.join(', ') || '–'],
          ],
        },
      },
    ],
  });

  s.push({
    title: 'Environments and suites',
    blocks: [
      { table: { head: ['Environment', 'Website', 'Production'], rows: project.environments.map((e) => [e.name, e.baseUrl, e.production ? 'yes: @payment never runs, @destructive only when asked' : 'no']) } },
      { table: { head: ['Suite', 'Picks tests', 'Browsers', 'About'], rows: Object.entries(project.suites).map(([k, v]) => [k, v.grep, (v.browsers ?? []).join(', ') || 'default', v.description ?? '']) } },
    ],
  });

  // Arrange / Act / Assert: how many tests follow it (the team's rule; `npm run aaa`)
  const aaaReports = specFiles().map((f) => ({ r: checkFile(f, false), n: testsIn(fs.readFileSync(f, 'utf8').split(/\r?\n/)).length }));
  const aaaTotal = aaaReports.reduce((t, x) => t + x.n, 0);
  const aaaMissing = aaaReports.flatMap((x) => x.r.missing.map((t) => `${x.r.file}: ${t}`));
  const row = (c: TestCase): string[] => [c.id, c.title, c.priority, c.suites.join(', '), c.automation + (c.knownBug ? ' (known bug)' : ''), c.spec ?? '–'];
  s.push({
    title: 'Test cases',
    blocks: [
      { table: { head: ['By page', 'Cases'], rows: count(cases, (c) => c.page).map(([k, n]) => [k, String(n)]) } },
      { table: { head: ['By priority', 'Cases'], rows: count(cases, (c) => c.priority).map(([k, n]) => [k, String(n)]) } },
      { table: { head: ['By automation', 'Cases'], rows: count(cases, (c) => c.automation).map(([k, n]) => [k, String(n)]) } },
      { table: { head: ['By test design technique', 'Cases'], rows: count(cases, (c) => c.technique || 'not set').map(([k, n]) => [k, String(n)]) } },
      ...(cases.length && cases.every((c) => !c.technique || c.technique === 'positive')
        ? [{ p: 'Every case is a happy path so far: add negative, boundary or error cases for the important rules (QA Forge proposes them per rule).' } as Block]
        : []),
      { p: `**Arrange / Act / Assert:** ${aaaTotal - aaaMissing.length} of ${aaaTotal} tests follow it${aaaMissing.length ? '. Still to lay out:' : ' ✔'}` },
      ...(aaaMissing.length ? [{ list: aaaMissing } as Block] : []),
      ...count(cases, (c) => c.page).flatMap(([pg]): Block[] => [{ h3: `Page: ${pg}` }, { table: { head: ['Id', 'Title', 'Priority', 'Suites', 'Automation', 'Test file'], rows: cases.filter((c) => c.page === pg).map(row) } }]),
      ...(recordings().length ? [{ h3: 'Feature recordings' } as Block, { table: { head: ['Feature', 'Recorded', 'Document'], rows: recordings() } } as Block] : []),
    ],
  });

  const data = testDataNames();
  s.push({ title: 'Test data', blocks: [{ p: 'Fixed test data lives in `test-data/` (names below; values in the file). Accounts, passwords and secrets are only in `.env` or CI secrets, never in the repo.' }, { list: data.length ? data.map((d) => `\`${d}\``) : ['–'] }] });

  s.push({
    title: 'CI/CD, commands and reports',
    blocks: [
      { table: { head: ['Workflow', 'Name', 'Runs on'], rows: workflows() } },
      { table: { head: ['Command', 'Runs'], rows: Object.entries(pkg.scripts ?? {}).map(([k, v]) => [`npm run ${k}`, `\`${v}\``]) } },
      { p: 'Reports: the HTML report (`npm run report`) with step screenshots, plus video and trace of failed tests; the Allure report (`npm run report:allure`, one HTML file) and its PDF (`npm run report:allure:pdf`), built by GitHub for every run; `results/results.json` for QA Forge (results, alerts, bug drafts); `npm run summary` for a plain summary.' },
    ],
  });

  const agents = files('.claude/agents', /\.md$/).map((f) => path.basename(f, '.md'));
  const mcp = Object.keys(readJson<{ mcpServers?: Record<string, unknown> }>('.mcp.json', {}).mcpServers ?? {});
  if (agents.length || mcp.length)
    s.push({ title: 'AI agents', blocks: [{ list: [
      `**Playwright test agents:** ${agents.join(', ') || '–'}. Run with Claude Code or Codex on the tester's own plan: the planner explores and writes plans in \`specs/\`, the generator writes tests, the healer fixes failing tests through a pull request.`,
      `**MCP servers** (.mcp.json): ${mcp.join(', ') || '–'}.`,
      '**Rules for AI:** CLAUDE.md (same rules as this document).',
    ] }] });

  const tour = readJson<{ areas?: Record<string, { name: string; start: string; recorded: string; elements: string[]; pageObject: string }>; shared?: string[] }>('.qa-forge/tour.json', {});
  if (tour.areas && Object.keys(tour.areas).length) {
    s.push({
      title: 'Site tour',
      blocks: [
        { p: 'The tester walked the website area by area with QA Forge. Each area became a page object (`src/pages/tour/`) and a planner prompt (`.claude/prompts/`).' },
        { table: { head: ['Area', 'Starts at', 'Recorded', 'Page object', 'Elements'], rows: Object.values(tour.areas).map((a) => [a.name, `\`${a.start}\``, a.recorded, a.pageObject, String(a.elements.length)]) } },
        ...(tour.shared?.length ? [{ p: `Shared parts (seen in two or more areas, \`src/components/TourShared.ts\`): ${tour.shared.slice(0, 20).join(', ')}` } as Block] : []),
      ],
    });
  }
  const kit = readJson<{ kit?: number; changedByTeam?: string[]; files?: Record<string, string> }>('.qa-forge/kit.json', {});
  if (kit.kit) {
    s.push({
      title: 'Project kit',
      blocks: [
        { p: `This project is on the QA Forge kit **v${kit.kit}**: ${Object.keys(kit.files ?? {}).length} framework files QA Forge keeps up to date in every project (a newer kit comes as a pull request; files the team changed are never overwritten).` },
        ...(kit.changedByTeam?.length ? [{ p: 'Changed by the team (QA Forge leaves them as they are):' } as Block, { list: kit.changedByTeam.map((f) => `\`${f}\``) } as Block] : []),
      ],
    });
  }
  s.push({ title: 'Framework rules', blocks: mdBlocks(rulesPart('framework-rules')) });
  s.push({ title: 'How-to guides', blocks: mdBlocks(rulesPart('how-to')) });
  return s;
}

// ---------- rendering ----------
const mdCell = (t: string): string => t.replace(/\|/g, '\\|').replace(/\n/g, ' ');
function toMarkdown(sections: Section[]): string {
  const out = [`# ${docTitle}`, '', `> Built from the repository on ${today}${commit ? ` (commit ${commit})` : ''}. Do not edit: run \`npm run doc:automation\`. Rules: docs/automation/RULES.md.`, ''];
  out.push('## Contents', '', ...sections.map((x, i) => `${i + 1}. ${x.title}`), '');
  sections.forEach((sec, i) => {
    out.push(`## ${i + 1}. ${sec.title}`, '');
    for (const b of sec.blocks) {
      if ('p' in b) out.push(b.p, '');
      else if ('h3' in b) out.push(`### ${b.h3}`, '');
      else if ('list' in b) out.push(...b.list.map((l, n) => `${b.ordered ? `${n + 1}.` : '-'} ${l}`), '');
      else if ('code' in b) out.push('```', b.code, '```', '');
      else if ('diagram' in b) out.push('```', b.diagram.map(([a, d]) => `[ ${a} ]\n      ${d}`).join('\n        ↓\n'), '```', '');
      else out.push(`| ${b.table.head.join(' | ')} |`, `| ${b.table.head.map(() => '---').join(' | ')} |`, ...b.table.rows.map((r) => `| ${r.map(mdCell).join(' | ')} |`), '');
    }
  });
  return out.join('\n');
}

const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Inline Markdown used in the document: **bold** and `code`. */
const inline = (t: string): string => esc(t).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
function toHtml(sections: Section[]): string {
  const body = sections
    .map((sec, i) => {
      const blocks = sec.blocks
        .map((b) => {
          if ('p' in b) return `<p>${inline(b.p)}</p>`;
          if ('h3' in b) return `<h3>${inline(b.h3)}</h3>`;
          if ('list' in b) return `<${b.ordered ? 'ol' : 'ul'}>${b.list.map((l) => `<li>${inline(l)}</li>`).join('')}</${b.ordered ? 'ol' : 'ul'}>`;
          if ('code' in b) return `<pre>${esc(b.code)}</pre>`;
          if ('diagram' in b) return `<div class="flow">${b.diagram.map(([a, d]) => `<div class="box"><b>${esc(a)}</b><span>${esc(d)}</span></div>`).join('<div class="arrow">▼</div>')}</div>`;
          return `<table><thead><tr>${b.table.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${b.table.rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
        })
        .join('\n');
      return `<section><h2>${i + 1}. ${esc(sec.title)}</h2>${blocks}</section>`;
    })
    .join('\n');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(docTitle)}</title><style>
  body{font-family:"Segoe UI",Roboto,"Noto Sans",Arial,sans-serif;font-size:10.5pt;color:#1d2433;line-height:1.45;margin:0}
  .cover{padding:220px 48px 0;height:1000px;box-sizing:border-box;background:linear-gradient(160deg,#0f766e,#134e4a);color:#fff;page-break-after:always}
  .cover h1{font-size:30pt;margin:0 0 12px}.cover p{font-size:12pt;opacity:.9;margin:4px 0}
  h2{color:#0f766e;border-bottom:2px solid #0f766e;padding-bottom:3px;margin:22px 0 10px;font-size:15pt}
  h3{color:#134e4a;font-size:11.5pt;margin:14px 0 6px}
  h2,h3{page-break-after:avoid}.toc-page{page-break-after:always}
  table{border-collapse:collapse;width:100%;margin:6px 0 12px;font-size:9pt}
  th{background:#ccfbf1;text-align:left}th,td{border:1px solid #cbd5e1;padding:4px 6px;vertical-align:top}
  tr{page-break-inside:avoid}code{background:#f1f5f9;padding:0 3px;border-radius:3px;font-size:8.8pt}
  pre{background:#f8fafc;border:1px solid #cbd5e1;padding:10px;font-size:8.5pt;white-space:pre-wrap}
  .flow{display:flex;flex-direction:column;align-items:center;margin:10px 0}.box{width:85%;border:1px solid #0f766e;background:#f0fdfa;border-radius:6px;padding:8px 12px;text-align:center}
  .box span{display:block;font-size:9pt;color:#475569}.arrow{color:#0f766e;font-size:12pt;line-height:1.2}
  .toc li{margin:2px 0}
</style></head><body>
<div class="cover"><h1>${esc(docTitle)}</h1><p>${esc(manifest.project?.description ?? '')}</p><p>${esc(project.baseUrl)}</p><p>Built ${today}${commit ? ` · commit ${commit}` : ''}</p><p style="margin-top:40px">${project.cases.length} test cases · ${specCount()} test files · Playwright ${esc((deps['@playwright/test'] ?? '').replace(/^[\^~]/, ''))}</p></div>
<section class="toc-page"><h2>Contents</h2><ol class="toc">${sections.map((x) => `<li>${esc(x.title)}</li>`).join('')}</ol></section>
${body}
</body></html>`;
}

async function toPdf(html: string, file: string): Promise<void> {
  const launch = async (): Promise<import('@playwright/test').Browser> => {
    try {
      return await chromium.launch();
    } catch {
      return chromium.launch({ channel: 'chrome' }); // Playwright's Chromium is not installed: use Google Chrome
    }
  };
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.pdf({
      path: file,
      format: 'A4',
      printBackground: true,
      margin: { top: '16mm', bottom: '16mm', left: '14mm', right: '14mm' },
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: `<div style="font-size:8px;color:#64748b;width:100%;padding:0 14mm;display:flex;justify-content:space-between"><span>${esc(docTitle)}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
    });
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  const sections = buildSections();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const base = path.join(OUT_DIR, `${slug}-Web-Automation-Document`);
  // an older copy under another name (project renamed, or the template's placeholder name) goes
  for (const f of fs.readdirSync(OUT_DIR)) if (/-Web-Automation-Document\.(md|pdf)$/.test(f) && !path.join(OUT_DIR, f).startsWith(`${base}.`)) fs.rmSync(path.join(OUT_DIR, f));
  fs.writeFileSync(`${base}.md`, `${toMarkdown(sections)}\n`);
  console.log(`✔ ${path.relative(ROOT, `${base}.md`)}`);
  if (process.argv.includes('--no-pdf')) return;
  await toPdf(toHtml(sections), `${base}.pdf`);
  console.log(`✔ ${path.relative(ROOT, `${base}.pdf`)}`);
}

if (require.main === module) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
