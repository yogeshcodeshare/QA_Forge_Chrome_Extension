import type { Triage } from './triage';
import { idOf } from './caseId';
import { riskOf, riskTag } from './risk';
import { browsersParam, cleanBrowsers, type BrowserKey } from './browsers';
import { unzipSync, strFromU8 } from 'fflate';
import type { GhJob, GhRun, GitHubClient } from './github';
import { matchesGrep } from './library';
import type { Project, SuitesFile, TestCase } from './types';

/**
 * Running suites in the project's GitHub Actions workflow (template: .github/workflows/playwright.yml).
 * Flow: consent → dispatch (with a unique run_label) → find the run by its name → poll → read the artifact.
 */

export const WORKFLOW = 'playwright.yml';
export const PROD_EXCLUDE = '@destructive|@payment';

export type RunStatus = 'starting' | 'queued' | 'in_progress' | 'completed' | 'error';

export interface CaseResult {
  id: string;
  title: string;
  project: string;
  tags: string[];
  status: 'passed' | 'failed' | 'flaky' | 'skipped';
  durationMs: number;
  error?: string;
  aiNote?: string;
  /** Step titles with their status and (if captured) screenshot data URL. */
  steps: { title: string; ok: boolean; shot?: string }[];
  /** Screenshot taken by Playwright at the moment of failure. */
  failureShot?: string;
  /**
   * A known bug (Playwright test.fail): the test checks the expected behaviour and is expected to fail while the
   * site has the bug. status "passed" = still failing as expected; "failed" = it passed, so the bug may be fixed.
   */
  knownBug?: string;
  /** Why it was skipped (e.g. "Needs a test account…", "Needs the test value TEST_OTP…"). */
  skipReason?: string;
  /** Plan 1G: what the failure is (site bug, test needs an update, …) and its bug issue. */
  triage?: Triage;
}

export interface RunRecord {
  id: string;
  projectId: string;
  suite: string;
  grep: string;
  grepInvert: string;
  baseUrl: string;
  environment: 'production' | 'test';
  /** G9: the named environment it ran on (staging, production, …). */
  envName?: string;
  expectedCases: number;
  label: string;
  /** cloud = GitHub Actions; local = QA Forge Runner on this PC. */
  mode?: 'cloud' | 'local' | 'tab';
  /** Tab-group runs: the tests (plan steps read from the specs), so "Run again" can repeat them. */
  tabCases?: import('./specPlan').SpecCase[];
  /** A selection run (raw grep, not a suite in suites.json). */
  rawGrep?: boolean;
  /** Local runs: how it ran, so "Run again" does the same. */
  localOpts?: { headed: boolean; useChrome: boolean };
  /** G11: the browsers chosen (none = Desktop Chrome). */
  browsers?: string[];
  /** Things the runner told us (e.g. videos off because ffmpeg is missing). */
  notices?: string[];
  /** The tests chosen for this run (names for the report, instead of the raw grep). */
  selected?: { id: string; title: string }[];
  /** Manual test cases in the selection: a checklist in the report. */
  manualCases?: { id: string; title: string }[];
  /** Who started the run (GitHub login). */
  by?: string;
  /** G1: a run this panel didn't start (nightly, pull request, another tester, the command line). */
  trigger?: 'schedule' | 'pull_request' | 'push' | 'workflow_dispatch' | string;
  status: RunStatus;
  ghRunId?: number;
  htmlUrl?: string;
  conclusion?: GhRun['conclusion'];
  /** Current GitHub job step, e.g. "Install deps" / "Run tests". */
  phase?: string;
  startedAt: number;
  finishedAt?: number;
  results?: { totals: Totals; cases: CaseResult[]; commit?: string };
  error?: string;
}

export interface Totals {
  total: number;
  passed: number;
  failed: number;
  flaky: number;
  skipped: number;
  /** G7: of the "passed", how many are known bugs still failing as expected (not a real pass). */
  knownBug?: number;
}

// ---------- consent: what will run, where ----------

const TEST_WORD = /^(staging|stage|stg|dev|develop|qa|test|testing|uat|preview|sandbox|demo|preprod|pre-prod)$/i;
const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$|\.(test|local|localhost|internal)$/i;
// Two-part endings (example.com.sa, example.co.uk): the site's own name is the label before them.
const SECOND_LEVEL = /^(com|co|org|net|gov|edu|ac|ltd|plc)$/i;

/**
 * Phase 0.3: anything that doesn't CLEARLY look like a test environment is production (safe default).
 * A test word only counts as a sub-domain in front of the site's own name: qa.shop.com, uat-shop.example.com,
 * shop-staging.example.com. Never the site name or the ending: shop.qa (Qatar), dev.to, demo-shop.com and
 * my-dev-store.example.com are production.
 */
export function environmentOf(url: string): 'production' | 'test' {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return 'production';
  }
  if (LOCAL.test(host)) return 'test';
  const labels = host.split('.');
  const tld = labels.length >= 3 && SECOND_LEVEL.test(labels[labels.length - 2]) && labels[labels.length - 1].length === 2 ? 2 : 1;
  const sub = labels.slice(0, Math.max(0, labels.length - tld - 1)); // labels before the site's own name
  const isTest = sub.some((l) => TEST_WORD.test(l) || l.split('-').some((part, i, all) => (i === 0 || i === all.length - 1) && TEST_WORD.test(part)));
  return isTest ? 'test' : 'production';
}

export interface RunPlan {
  suite: string;
  grep: string;
  grepInvert: string;
  baseUrl: string;
  environment: 'production' | 'test';
  automated: TestCase[];
  manual: TestCase[];
  /** Cases left out on production because they change data or pay. */
  excluded: TestCase[];
  /** A selection (not a suite in suites.json): the workflow gets the grep directly. */
  rawGrep?: boolean;
  /** G11: browsers to run in (none = the project's default: Desktop Chrome). */
  browsers: BrowserKey[];
}

/** A run of chosen test cases (e.g. the cases just saved, or one feature from the Library). */
export interface Selection {
  name: string;
  ids: string[];
}

export const idsGrep = (ids: string[]): string => `\\b(${ids.map((i) => i.replace(/[^\w-]/g, '')).join('|')})\\b`;

export function planSelection(cases: TestCase[], sel: Selection, baseUrl: string, allowDestructive = false, production?: boolean): RunPlan {
  const suites: SuitesFile = { suites: { [sel.name]: { description: 'selected test cases', grep: idsGrep(sel.ids) } } };
  return { ...planRun(cases, suites, sel.name, baseUrl, allowDestructive, production), rawGrep: true };
}

const tagsOf = (tc: TestCase): string[] => [...tc.suites.map((s) => `@${s}`), `@${tc.page}`, `@${tc.feature}`, `@${tc.priority}`, ...riskTag(riskOf(tc))];

/** `production`: what the project's environments say about this URL (G9); without it, guessed from the URL. */
export function planRun(cases: TestCase[], suites: SuitesFile, suite: string, baseUrl: string, allowDestructive = false, production?: boolean): RunPlan {
  const def = suites.suites[suite];
  if (!def) throw new Error(`Unknown suite "${suite}"`);
  const environment = production === undefined ? environmentOf(baseUrl) : production ? 'production' : 'test';
  const inSuite = cases.filter((tc) => matchesGrep(tc, def.grep));
  const risky = (tc: TestCase): boolean => tagsOf(tc).some((t) => (allowDestructive ? t === '@payment' : t === '@payment' || t === '@destructive'));
  const excluded = environment === 'production' ? inSuite.filter(risky) : [];
  const runnable = inSuite.filter((tc) => !excluded.includes(tc));
  return {
    suite,
    grep: def.grep,
    // Payment is never run on production; destructive only with explicit confirmation.
    // The ids too: a spec saved before G1 may not carry its tag yet.
    grepInvert: environment === 'production' ? [allowDestructive ? '@payment' : PROD_EXCLUDE, ...excluded.map((t) => `\\b${t.id.replace(/[^\w-]/g, '')}\\b`)].join('|') : '',
    baseUrl,
    environment,
    automated: runnable.filter((t) => t.automation === 'automated'),
    manual: runnable.filter((t) => t.automation !== 'automated'),
    excluded,
    browsers: cleanBrowsers(def.browsers),
  };
}

// ---------- dispatch + find + poll ----------

export function newLabel(suite: string): string {
  return `QA Forge · ${suite} · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} · ${Math.random().toString(36).slice(2, 8)}`;
}

export async function startRun(gh: GitHubClient, p: Project, plan: RunPlan, label: string): Promise<void> {
  await gh.dispatchWorkflow(p.owner, p.repo, WORKFLOW, p.defaultBranch, {
    suite: plan.rawGrep ? 'sanity' : plan.suite,
    grep: plan.rawGrep ? plan.grep : '',
    grep_invert: plan.grepInvert,
    base_url: plan.baseUrl === '' ? '' : plan.baseUrl,
    run_label: label,
    // Only when chosen: a project workflow older than G11 has no "browsers" input and GitHub refuses unknown inputs.
    ...(browsersParam(plan.browsers) ? { browsers: browsersParam(plan.browsers) } : {}),
  });
}

/** G1: "nightly", "pull request", … for a run started outside this panel. */
export const TRIGGER_LABEL: Record<string, string> = { schedule: 'nightly', pull_request: 'pull request', push: 'push', workflow_dispatch: 'started on GitHub', repository_dispatch: 'after a deployment' };

/** G3: the suites the project runs nightly and after a deployment (qa-forge.project.json; default sanity). */
export type SuiteDefaults = { schedule?: string; deploy?: string };
export const suiteDefaultsOf = (m: { schedule?: { suite?: string }; deploy?: { suite?: string } } | null | undefined): SuiteDefaults => ({ schedule: m?.schedule?.suite, deploy: m?.deploy?.suite });
export const triggerLabel = (t?: string): string => (t ? TRIGGER_LABEL[t] ?? t.replace(/_/g, ' ') : '');

/** A GitHub run → a run record (suite from a QA Forge label, else the workflow's default: sanity). */
export function ghRunRecord(projectId: string, run: GhRun, baseUrl: string, defaults: SuiteDefaults = {}): RunRecord {
  const parts = run.display_title.split(' · ');
  const qaForge = parts[0] === 'QA Forge' && parts.length >= 3;
  const done = run.status === 'completed';
  const started = Date.parse(run.run_started_at ?? run.created_at);
  return {
    id: `gh-${run.id}`,
    projectId,
    suite: qaForge ? parts[1] : (run.event === 'schedule' ? defaults.schedule : run.event === 'repository_dispatch' ? defaults.deploy : undefined) || 'sanity',
    grep: '',
    grepInvert: '',
    baseUrl,
    environment: 'production',
    expectedCases: 0,
    label: run.display_title,
    mode: 'cloud',
    ...(run.actor?.login ? { by: run.actor.login } : {}),
    trigger: qaForge && run.event === 'workflow_dispatch' ? 'qa-forge' : run.event ?? 'workflow_dispatch',
    status: done ? 'completed' : run.status === 'in_progress' ? 'in_progress' : 'queued',
    ghRunId: run.id,
    htmlUrl: run.html_url,
    conclusion: run.conclusion,
    startedAt: started,
    ...(done ? { finishedAt: Date.parse(run.updated_at) } : {}),
  };
}

/**
 * G1: GitHub runs the panel doesn't know yet (nightly, pull requests, other testers, the command line).
 * Returns the new records; runs already in the panel (same GitHub run id) are left alone.
 */
export async function newGitHubRuns(gh: GitHubClient, p: Project, known: RunRecord[], defaults: SuiteDefaults = {}): Promise<RunRecord[]> {
  const have = new Set(known.map((r) => r.ghRunId).filter(Boolean));
  const labels = new Set(known.filter((r) => !r.ghRunId).map((r) => r.label));
  const runs = await gh.listRecentRuns(p.owner, p.repo, WORKFLOW);
  return runs.filter((r) => !have.has(r.id) && !labels.has(r.display_title)).map((r) => ghRunRecord(p.id, r, p.baseUrl, defaults));
}

/** The dispatch API returns no id: find our run by its name (run-name = run_label). */
export async function findRun(gh: GitHubClient, p: Project, label: string, since: number): Promise<GhRun | null> {
  const iso = new Date(since - 60_000).toISOString().replace(/\.\d+Z$/, 'Z');
  const runs = await gh.listWorkflowRuns(p.owner, p.repo, WORKFLOW, iso);
  return runs.find((r) => r.display_title === label) ?? null;
}

/** Human phase from the job list: "Waiting for a runner", "Installing", "Running tests"… */
export function phaseOf(jobs: GhJob[]): string {
  const test = jobs.find((j) => j.name === 'test');
  const verify = jobs.find((j) => j.name === 'verify');
  if (test?.status === 'in_progress') {
    const step = test.steps?.find((s) => s.status === 'in_progress')?.name ?? '';
    if (/playwright install|npm ci|setup|checkout/i.test(step)) return 'Preparing browser';
    if (/run tests/i.test(step)) return 'Running tests';
    if (/summar|upload/i.test(step)) return 'Collecting results';
    return step || 'Running';
  }
  if (verify?.status === 'in_progress') return 'Checking test cases (verify)';
  if (verify?.conclusion === 'failure') return 'Verify failed: test cases and specs are out of sync';
  if (test?.status === 'queued' || verify?.status === 'queued') return 'Waiting for a GitHub runner';
  return '';
}

// ---------- results ----------

type PwAttachment = { name: string; contentType: string; path?: string; body?: string };
type PwStep = { title: string; error?: unknown; steps?: PwStep[] };
type PwResult = { status: string; duration: number; error?: { message?: string }; retry: number; steps?: PwStep[]; attachments?: PwAttachment[] };
type PwTest = { projectName: string; results: PwResult[]; status: string; expectedStatus?: string; annotations?: { type: string; description?: string }[] };
type PwSpec = { title: string; tags?: string[]; tests: PwTest[] };
type PwSuite = { specs?: PwSpec[]; suites?: PwSuite[] };

// eslint-disable-next-line no-control-regex
const stripAnsi = (s = ''): string => s.replace(/\u001b\[[0-9;]*m/g, '');

/** Read the workflow's artifact zip: summary.json (totals, AI notes) + results.json (steps, screenshots). */
export function parseArtifact(zip: Uint8Array): { totals: Totals; cases: CaseResult[] } {
  const files = unzipSync(zip);
  const text = (name: string): string | null => {
    const key = Object.keys(files).find((k) => k === name || k.endsWith(`/${name}`));
    return key ? strFromU8(files[key]) : null;
  };
  const resultsJson = text('results/results.json');
  if (!resultsJson) throw new Error('The run produced no results (results/results.json missing). Open the run on GitHub to see why.');
  const summaryText = text('results/summary.json');

  const fileData = (absPath: string): string | undefined => {
    const i = absPath.replace(/\\/g, '/').lastIndexOf('test-results/');
    if (i < 0) return undefined;
    const rel = absPath.replace(/\\/g, '/').slice(i);
    const key = Object.keys(files).find((k) => k.endsWith(rel));
    return key ? `data:image/png;base64,${b64(files[key])}` : undefined;
  };

  return parseResults(JSON.parse(resultsJson), summaryText ? JSON.parse(summaryText) : null, fileData);
}

export type PwReport = { suites: PwSuite[] };

/** Playwright JSON report → cases. Shared by the cloud artifact and the local runner (which sends no screenshots). */
export function parseResults(
  report: PwReport,
  summary: { rows: { title: string; project: string; aiNote?: string }[] } | null = null,
  fileData: (absPath: string) => string | undefined = () => undefined,
): { totals: Totals; cases: CaseResult[] } {
  const cases: CaseResult[] = [];
  const walk = (s: PwSuite): void => {
    for (const spec of s.specs ?? []) {
      for (const t of spec.tests) {
        const last = t.results[t.results.length - 1];
        const status: CaseResult['status'] = t.status === 'skipped' ? 'skipped' : t.status === 'flaky' ? 'flaky' : t.status === 'expected' ? 'passed' : 'failed';
        // test.fail(): Playwright expects a failure. "expected" = it still fails (the known bug is still there).
        const knownBug = t.expectedStatus === 'failed' ? (t.annotations ?? []).find((a) => a.type === 'fail')?.description?.replace(/^Known bug:\s*/, '') || 'known bug' : undefined;
        const shots = (last?.attachments ?? []).filter((a) => a.name.startsWith('step: ') && a.body);
        const topSteps = (last?.steps ?? []).filter((st) => !/^(Before|After) Hooks$/.test(st.title));
        const steps = topSteps.map((st) => {
          const shot = shots.find((a) => a.name === `step: ${st.title}`);
          return { title: st.title, ok: !st.error, shot: shot?.body ? `data:${shot.contentType};base64,${shot.body}` : undefined };
        });
        const failAtt = (last?.attachments ?? []).find((a) => a.name === 'screenshot' && a.contentType.startsWith('image/'));
        cases.push({
          id: idOf(spec.title),
          title: spec.title,
          project: t.projectName,
          // Playwright's JSON report lists tags without the "@".
          tags: (spec.tags ?? []).map((t) => (t.startsWith('@') ? t : `@${t}`)),
          status,
          durationMs: t.results.reduce((a, r) => a + r.duration, 0),
          error: knownBug && status === 'failed' ? `Known bug "${knownBug}" seems fixed: the test passed. Remove test.fail() from the spec.` : status === 'failed' ? stripAnsi(last?.error?.message).split('\n').slice(0, 8).join('\n') : undefined,
          ...(knownBug ? { knownBug } : {}),
          ...(status === 'skipped' && (t.annotations ?? []).find((a) => a.type === 'skip')?.description ? { skipReason: (t.annotations ?? []).find((a) => a.type === 'skip')!.description } : {}),
          aiNote: summary?.rows.find((r) => r.title === spec.title && r.project === t.projectName)?.aiNote,
          steps,
          failureShot: failAtt ? (failAtt.body ? `data:${failAtt.contentType};base64,${failAtt.body}` : failAtt.path ? fileData(failAtt.path) : undefined) : undefined,
        });
      }
    }
    for (const c of s.suites ?? []) walk(c);
  };
  report.suites.forEach(walk);

  const count = (st: CaseResult['status']): number => cases.filter((c) => c.status === st).length;
  return { totals: { total: cases.length, passed: count('passed'), failed: count('failed'), flaky: count('flaky'), skipped: count('skipped'), knownBug: cases.filter((c) => c.knownBug && c.status === 'passed').length }, cases };
}

function b64(u8: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}

export interface AllureFiles {
  html?: { name: string; bytes: Uint8Array };
  pdf?: { name: string; bytes: Uint8Array };
}

/**
 * Phase 4b: the Allure report the project's workflow builds (allure-report/index.html, one file, and its PDF).
 * Projects made before Allure have none: both are then undefined.
 */
export function allureFromArtifact(zip: Uint8Array): AllureFiles {
  const files = unzipSync(zip, { filter: (f) => /(^|\/)allure-report\/[^/]+\.(html|pdf)$/.test(f.name) });
  const key = (re: RegExp): string | undefined => Object.keys(files).find((k) => re.test(k));
  const html = key(/(^|\/)allure-report\/index\.html$/);
  const pdf = key(/(^|\/)allure-report\/[^/]+\.pdf$/);
  return {
    ...(html ? { html: { name: 'index.html', bytes: files[html] } } : {}),
    ...(pdf ? { pdf: { name: pdf.split('/').pop()!, bytes: files[pdf] } } : {}),
  };
}

/** The Allure report files of a completed cloud run. */
export async function fetchAllure(gh: GitHubClient, p: Project, runId: number): Promise<AllureFiles> {
  const arts = await gh.listRunArtifacts(p.owner, p.repo, runId);
  const art = arts.find((a) => a.name === 'qa-forge-results' && !a.expired);
  if (!art) throw new Error('The results of this run are gone (GitHub keeps them 14 days).');
  return allureFromArtifact(await gh.downloadArtifact(p.owner, p.repo, art.id));
}

/** Download and parse the results of a completed run. */
export async function fetchResults(gh: GitHubClient, p: Project, runId: number): Promise<{ totals: Totals; cases: CaseResult[] }> {
  const arts = await gh.listRunArtifacts(p.owner, p.repo, runId);
  const art = arts.find((a) => a.name === 'qa-forge-results' && !a.expired);
  if (!art) throw new Error('No results artifact on this run (it may have failed before the tests, or expired after 14 days).');
  return parseArtifact(await gh.downloadArtifact(p.owner, p.repo, art.id));
}
