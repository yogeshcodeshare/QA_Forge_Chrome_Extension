/**
 * QA Forge tools for this project, shared by the MCP server (mcp.ts: Claude Code, Codex, Cursor…) and the
 * command line (cli.ts: `npm run qa -- …`). G16 / M8 / M9 of the QA Forge plan.
 *
 * What they can do: read the project (test cases, suites, environments), run tests on this PC or on GitHub
 * Actions, and read the results with plain failure reasons. The same safety rules as the extension:
 * on production, @payment tests never run and @destructive ones only when asked for explicitly.
 */
import { spawn, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export const ROOT = path.resolve(__dirname, '..', '..');

export interface TestCase {
  id: string;
  title: string;
  page: string;
  feature: string;
  priority: string;
  suites: string[];
  automation: 'automated' | 'manual' | string;
  spec?: string;
  steps?: string[];
  expected?: string;
  knownBug?: string;
  login?: boolean;
  /** Test-design technique: positive, negative, boundary, equivalence, state, error. */
  technique?: string;
  file: string;
}

export interface SuiteDef {
  description?: string;
  grep: string;
  browsers?: string[];
}

export interface Environment {
  name: string;
  baseUrl: string;
  production: boolean;
  suites?: string[];
}

export interface Project {
  name: string;
  baseUrl: string;
  environments: Environment[];
  suites: Record<string, SuiteDef>;
  cases: TestCase[];
  problems: string[];
}

const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T;

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.json') && !e.name.includes('schema') ? [path.join(dir, e.name)] : []));
}

const TEST_HOST = /(^|[.-])(staging|stage|stg|dev|develop|qa|test|testing|uat|preview|sandbox|demo)([.-]|$)|^localhost$|^127\.0\.0\.1$|\.(test|local|localhost)$/i;
const hostOf = (u: string): string => {
  try {
    return new URL(u).hostname.toLowerCase();
  } catch {
    return '';
  }
};

/** Read qa-forge.project.json, suites.json and testcases/. */
export function loadProject(root = ROOT): Project {
  const problems: string[] = [];
  let manifest: { project?: { name?: string; baseUrl?: string }; environments?: Partial<Environment>[] } = {};
  try {
    manifest = readJson(path.join(root, 'qa-forge.project.json'));
  } catch {
    problems.push('qa-forge.project.json is missing or not valid JSON.');
  }
  let suites: Record<string, SuiteDef> = {};
  try {
    suites = readJson<{ suites: Record<string, SuiteDef> }>(path.join(root, 'suites.json')).suites ?? {};
  } catch {
    problems.push('suites.json is missing or not valid JSON.');
  }
  const cases: TestCase[] = [];
  for (const f of walk(path.join(root, 'testcases'))) {
    try {
      const tc = readJson<TestCase>(f);
      if (tc.id && tc.title) cases.push({ ...tc, suites: tc.suites ?? [], file: path.relative(root, f).replace(/\\/g, '/') });
    } catch {
      problems.push(`${path.relative(root, f)} is not valid JSON.`);
    }
  }
  cases.sort((a, b) => a.id.localeCompare(b.id));
  const baseUrl = (process.env.BASE_URL?.trim() || manifest.project?.baseUrl || '').replace(/\/+$/, '');
  const main = (manifest.project?.baseUrl ?? baseUrl).replace(/\/+$/, '');
  const environments: Environment[] = (manifest.environments ?? [])
    .filter((e): e is Environment => !!e?.name && !!e.baseUrl && /^https?:\/\//.test(e.baseUrl))
    .map((e) => ({ name: e.name, baseUrl: e.baseUrl.replace(/\/+$/, ''), production: hostOf(e.baseUrl) === hostOf(main) ? true : e.production ?? !TEST_HOST.test(hostOf(e.baseUrl)), ...(e.suites?.length ? { suites: e.suites } : {}) }));
  if (main && !environments.some((e) => hostOf(e.baseUrl) === hostOf(main))) environments.unshift({ name: 'production', baseUrl: main, production: !TEST_HOST.test(hostOf(main)) });
  return { name: manifest.project?.name ?? path.basename(root), baseUrl, environments, suites, cases, problems };
}

export const tagsOf = (tc: TestCase): string[] => [...tc.suites.map((s) => `@${s}`), `@${tc.page}`, `@${tc.feature}`, `@${tc.priority}`, ...(tc.login ? ['@auth'] : [])];

export function matchesGrep(tc: TestCase, grep: string): boolean {
  try {
    return new RegExp(grep).test(`${tc.id} ${tc.title} ${tagsOf(tc).join(' ')}`);
  } catch {
    return false;
  }
}

export interface CaseFilter {
  text?: string;
  page?: string;
  feature?: string;
  suite?: string;
  priority?: string;
  automation?: 'automated' | 'manual';
}

export function findCases(p: Project, f: CaseFilter = {}): TestCase[] {
  const text = f.text?.toLowerCase().trim();
  return p.cases.filter(
    (tc) =>
      (!text || `${tc.id} ${tc.title} ${tc.page} ${tc.feature}`.toLowerCase().includes(text)) &&
      (!f.page || tc.page === f.page) &&
      (!f.feature || tc.feature === f.feature) &&
      (!f.priority || tc.priority === f.priority) &&
      (!f.automation || (f.automation === 'automated') === (tc.automation === 'automated')) &&
      (!f.suite || (p.suites[f.suite] ? matchesGrep(tc, p.suites[f.suite].grep) : tc.suites.includes(f.suite))),
  );
}

const ID = /^TC-[A-Z0-9]+(?:-[A-Z0-9]+)?-\d+$/;

export interface RunRequest {
  /** A suite name from suites.json … */
  suite?: string;
  /** … or test case ids. */
  ids?: string[];
  /** Environment name (qa-forge.project.json) or a website address; default: the project's website. */
  env?: string;
  browsers?: string[];
  /** Production only: also run @destructive tests (they change real data). @payment never runs on production. */
  allowDestructive?: boolean;
}

export interface RunPlan {
  name: string;
  grep: string;
  grepInvert: string;
  baseUrl: string;
  envName: string;
  production: boolean;
  browsers: string[];
  automated: TestCase[];
  manual: TestCase[];
  excluded: TestCase[];
  /** The suite name the workflow knows (not set for a list of ids). */
  suite?: string;
}

const BROWSERS = ['chromium', 'mobile-chrome', 'webkit', 'mobile-safari', 'firefox'];

/** What would run, where, and what the safety rules leave out. Throws with a plain message on a bad request. */
export function planRun(p: Project, r: RunRequest): RunPlan {
  let grep: string;
  let name: string;
  if (r.ids?.length) {
    const bad = r.ids.filter((i) => !ID.test(i));
    if (bad.length) throw new Error(`Not test case ids: ${bad.join(', ')} (expected like TC-HOME-001).`);
    grep = `\\b(${r.ids.join('|')})\\b`;
    name = r.ids.length === 1 ? r.ids[0] : `${r.ids.length} test cases`;
  } else {
    const suite = r.suite ?? 'sanity';
    if (!p.suites[suite]) throw new Error(`Unknown suite "${suite}". Suites: ${Object.keys(p.suites).join(', ')}.`);
    grep = p.suites[suite].grep;
    name = suite;
  }
  const env = r.env ? p.environments.find((e) => e.name.toLowerCase() === r.env!.toLowerCase()) : p.environments[0];
  let baseUrl: string;
  let production: boolean;
  let envName: string;
  if (env) {
    baseUrl = env.baseUrl;
    production = env.production;
    envName = env.name;
    if (!r.ids?.length && env.suites && !env.suites.includes(name)) throw new Error(`"${name}" is not allowed on ${env.name}. Allowed there: ${env.suites.join(', ')}.`);
  } else if (r.env && /^https?:\/\//.test(r.env)) {
    baseUrl = r.env.replace(/\/+$/, '');
    const known = p.environments.find((e) => hostOf(e.baseUrl) === hostOf(baseUrl));
    production = known ? known.production : !TEST_HOST.test(hostOf(baseUrl));
    envName = known?.name ?? hostOf(baseUrl);
  } else if (r.env) {
    throw new Error(`Unknown environment "${r.env}". Environments: ${p.environments.map((e) => e.name).join(', ')} (or give a website address).`);
  } else {
    baseUrl = p.baseUrl;
    production = !TEST_HOST.test(hostOf(baseUrl));
    envName = hostOf(baseUrl);
  }
  const browsers = (r.browsers?.length ? r.browsers : (!r.ids?.length && p.suites[name]?.browsers) || []).map(String);
  const badB = browsers.filter((b) => !BROWSERS.includes(b));
  if (badB.length) throw new Error(`Unknown browser: ${badB.join(', ')}. Use: ${BROWSERS.join(', ')}.`);
  const inRun = p.cases.filter((tc) => matchesGrep(tc, grep));
  const risky = (tc: TestCase): boolean => tagsOf(tc).some((t) => t === '@payment' || (!r.allowDestructive && t === '@destructive'));
  const excluded = production ? inRun.filter(risky) : [];
  const runnable = inRun.filter((tc) => !excluded.includes(tc));
  return {
    name,
    grep,
    grepInvert: production ? (r.allowDestructive ? '@payment' : '@destructive|@payment') : '',
    baseUrl,
    envName,
    production,
    browsers: [...new Set(browsers)],
    automated: runnable.filter((t) => t.automation === 'automated'),
    manual: runnable.filter((t) => t.automation !== 'automated'),
    excluded,
    ...(r.ids?.length ? {} : { suite: name }),
  };
}

// ---------- results ----------

export interface CaseResult {
  id: string;
  title: string;
  browser: string;
  status: 'passed' | 'failed' | 'flaky' | 'skipped';
  durationMs: number;
  error?: string;
  reason?: string;
  knownBug?: string;
  skipReason?: string;
}

export interface Results {
  /** passed includes knownBug (a known bug failing as expected is Playwright's "expected"); see cleanPassed(). */
  totals: { total: number; passed: number; failed: number; flaky: number; skipped: number; knownBug?: number };
  cases: CaseResult[];
}

type PwSpec = { title: string; tests: { projectName: string; status: string; annotations?: { type: string; description?: string }[]; results: { duration: number; error?: { message?: string } }[] }[] };
type PwSuite = { specs?: PwSpec[]; suites?: PwSuite[] };

/** Strip colours and Playwright's call log: the first useful lines of an error. */
export function shortError(e: string): string {
  return e
    // eslint-disable-next-line no-control-regex -- terminal colour codes
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split(/\n\s*Call log:/)[0]
    .replace(/\n{2,}/g, '\n')
    .trim()
    .slice(0, 600);
}

/** The failure in plain words (same categories as the extension's report). */
export function plainReason(e: string): string {
  if (/Executable doesn't exist|requires ffmpeg|browserType\.launch|Failed to launch|spawn (UNKNOWN|EACCES|EPERM)/i.test(e)) return 'Setup problem on this PC: the browser could not start (run `npx playwright install`).';
  if (/net::ERR|ERR_NAME_NOT_RESOLVED|ECONNREFUSED|page\.goto: Timeout|Navigation failed/i.test(e)) return 'The website did not load (network error or the site was down).';
  if (/toHaveURL|should land on/.test(e)) return 'The page address was not the expected one.';
  if (/element\(s\) not found|waiting for (getBy|locator)|Timeout \d+ms exceeded/i.test(e)) return 'An element on the page was not found (the site changed, or it loaded too slowly).';
  const exp = /Expected(?: string| substring| pattern| value)?: (.+)\n\s*Received(?: string| value)?: (.+)/.exec(e);
  if (exp) return `Expected ${exp[1].trim()}, but the page shows ${exp[2].trim()}.`;
  return shortError(e).split('\n')[0];
}

export function parseResults(json: { suites?: PwSuite[] }): Results {
  const cases: CaseResult[] = [];
  const visit = (s: PwSuite): void => {
    for (const spec of s.specs ?? []) {
      for (const t of spec.tests) {
        const last = t.results.at(-1);
        const status: CaseResult['status'] = t.status === 'skipped' ? 'skipped' : t.status === 'flaky' ? 'flaky' : t.status === 'expected' ? 'passed' : 'failed';
        const err = last?.error?.message ? shortError(last.error.message) : undefined;
        const fail = t.annotations?.find((a) => a.type === 'fail');
        cases.push({
          id: /^(TC-[A-Z0-9]+(?:-[A-Z0-9]+)?-\d+)/.exec(spec.title)?.[1] ?? '',
          title: spec.title,
          browser: t.projectName,
          status,
          durationMs: t.results.reduce((n, r) => n + r.duration, 0),
          ...(err && status === 'failed' ? { error: err, reason: plainReason(last!.error!.message!) } : {}),
          ...(fail ? { knownBug: fail.description ?? 'known bug' } : {}),
          ...(status === 'skipped' && t.annotations?.find((a) => a.type === 'skip')?.description ? { skipReason: t.annotations.find((a) => a.type === 'skip')!.description } : {}),
        });
      }
    }
    s.suites?.forEach(visit);
  };
  json.suites?.forEach(visit);
  const n = (st: CaseResult['status']): number => cases.filter((c) => c.status === st).length;
  return { totals: { total: cases.length, passed: n('passed'), failed: n('failed'), flaky: n('flaky'), skipped: n('skipped'), knownBug: cases.filter((c) => c.knownBug && c.status === 'passed').length }, cases };
}

/**
 * One counting rule (same as the extension): only clean passes count as passed. A known bug (the test checks the
 * expected behaviour and the site still fails it) and a flaky test (passed only on a retry) are shown apart.
 */
export function cleanPassed(t: Results['totals']): number {
  return t.passed - (t.knownBug ?? 0);
}

export function summaryText(r: Results, header = ''): string {
  const t = r.totals;
  const lines = [`${header}${cleanPassed(t)}/${t.total - t.skipped} passed${t.failed ? `, ${t.failed} failed` : ''}${t.knownBug ? `, ${t.knownBug} known bug${t.knownBug > 1 ? 's' : ''}` : ''}${t.flaky ? `, ${t.flaky} flaky (passed on retry)` : ''}${t.skipped ? `, ${t.skipped} skipped` : ''}.`];
  for (const c of r.cases.filter((x) => x.status === 'failed')) lines.push(`✗ ${c.title} [${c.browser}]: ${c.reason}${c.error ? `\n    ${c.error.split('\n').slice(0, 4).join('\n    ')}` : ''}`);
  for (const c of r.cases.filter((x) => x.status === 'flaky')) lines.push(`≈ ${c.title} [${c.browser}]: passed only on a retry.`);
  for (const c of r.cases.filter((x) => x.knownBug && x.status === 'passed')) lines.push(`🐞 ${c.title}: known bug still there (${c.knownBug}).`);
  const why = new Map<string, string[]>();
  for (const c of r.cases.filter((x) => x.skipReason)) why.set(c.skipReason!, [...(why.get(c.skipReason!) ?? []), c.id || c.title]);
  for (const [reason, ids] of why) lines.push(`⏭ ${[...new Set(ids)].join(', ')}: ${reason}`);
  return lines.join('\n');
}

export const RESULTS_FILE = path.join(ROOT, 'results', 'results.json');

export function lastLocalResults(file = RESULTS_FILE): Results | null {
  try {
    return parseResults(readJson(file));
  } catch {
    return null;
  }
}

// ---------- running ----------

const playwrightCli = (root: string): string => path.join(root, 'node_modules', '@playwright', 'test', 'cli.js');

/** Run on this PC with Playwright (headless unless headed). Resolves when the run ends. */
export function runLocal(plan: RunPlan, opts: { headed?: boolean; root?: string; onLine?: (l: string) => void } = {}): Promise<{ code: number; results: Results | null }> {
  const root = opts.root ?? ROOT;
  const cli = playwrightCli(root);
  if (!fs.existsSync(cli)) return Promise.reject(new Error('Packages are not installed in this folder: run `npm ci` first.'));
  if (!plan.automated.length) return Promise.reject(new Error('No automated tests to run (manual cases are run by a tester).'));
  const out = path.join(root, 'results', 'results.json');
  const args = [cli, 'test', '--grep', plan.grep, '--reporter=list,json', ...(plan.grepInvert ? ['--grep-invert', plan.grepInvert] : []), ...(opts.headed ? ['--headed', '--workers=1'] : [])];
  const env = { ...process.env, BASE_URL: plan.baseUrl, PLAYWRIGHT_JSON_OUTPUT_NAME: out, FORCE_COLOR: '0', ...(plan.browsers.length ? { QA_BROWSERS: plan.browsers.join(',') } : {}) };
  if (!plan.browsers.length) delete (env as Record<string, string | undefined>).QA_BROWSERS;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '';
    const line = (d: Buffer): void => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i).trimEnd();
        buf = buf.slice(i + 1);
        if (l.trim()) opts.onLine?.(l);
      }
    };
    child.stdout.on('data', line);
    child.stderr.on('data', line);
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, results: lastLocalResults(out) }));
  });
}

// ---------- GitHub Actions (through the GitHub CLI, `gh`, signed in once) ----------

function gh(args: string[], root = ROOT): string {
  const r = spawnSync('gh', args, { cwd: root, encoding: 'utf8', shell: false });
  if (r.error) throw new Error('The GitHub CLI (gh) is not installed. Install it from https://cli.github.com and run `gh auth login` once.');
  if (r.status !== 0) throw new Error(`gh ${args[0]} ${args[1] ?? ''} failed: ${(r.stderr || r.stdout).trim().split('\n').slice(-3).join(' ')}`);
  return r.stdout;
}

/** Start the project's "Playwright tests" workflow; returns the run's id and address. */
export async function runOnGitHub(plan: RunPlan, opts: { root?: string; wait?: (ms: number) => Promise<void> } = {}): Promise<{ id: number; url: string; label: string }> {
  const root = opts.root ?? ROOT;
  const wait = opts.wait ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const label = `QA Forge · ${plan.name} · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} · ${Math.random().toString(36).slice(2, 8)}`;
  const inputs = [
    '-f', `suite=${plan.suite ?? 'sanity'}`,
    '-f', `grep=${plan.suite ? '' : plan.grep}`,
    '-f', `grep_invert=${plan.grepInvert}`,
    '-f', `base_url=${plan.baseUrl}`,
    '-f', `run_label=${label}`,
    ...(plan.browsers.length ? ['-f', `browsers=${plan.browsers.join(',')}`] : []),
  ];
  gh(['workflow', 'run', 'playwright.yml', ...inputs], root);
  for (let i = 0; i < 20; i++) {
    await wait(3000);
    const runs = JSON.parse(gh(['run', 'list', '--workflow', 'playwright.yml', '--limit', '20', '--json', 'databaseId,displayTitle,url'], root)) as { databaseId: number; displayTitle: string; url: string }[];
    const run = runs.find((r) => r.displayTitle === label);
    if (run) return { id: run.databaseId, url: run.url, label };
  }
  throw new Error('The run was started but did not show up on GitHub within a minute. Look in the Actions tab.');
}

/** A GitHub run's state, and its results once finished. */
export function gitHubResults(id: number, root = ROOT): { status: string; conclusion: string | null; url: string; results: Results | null } {
  const v = JSON.parse(gh(['run', 'view', String(id), '--json', 'status,conclusion,url'], root)) as { status: string; conclusion: string | null; url: string };
  if (v.status !== 'completed') return { ...v, results: null };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-forge-gh-'));
  try {
    gh(['run', 'download', String(id), '-n', 'qa-forge-results', '-D', dir], root);
    return { ...v, results: lastLocalResults(path.join(dir, 'results', 'results.json')) };
  } catch {
    return { ...v, results: null };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function planText(plan: RunPlan): string {
  return [
    `Run "${plan.name}" on ${plan.envName} (${plan.baseUrl})${plan.production ? ' — production: safety rules on' : ' — test environment'}.`,
    `${plan.automated.length} automated test(s): ${plan.automated.map((t) => t.id).join(', ') || 'none'}.`,
    ...(plan.manual.length ? [`${plan.manual.length} manual (for a tester): ${plan.manual.map((t) => t.id).join(', ')}.`] : []),
    ...(plan.excluded.length ? [`Left out on production (@payment / @destructive): ${plan.excluded.map((t) => t.id).join(', ')}.`] : []),
    ...(plan.browsers.length ? [`Browsers: ${plan.browsers.join(', ')}.`] : []),
  ].join('\n');
}
