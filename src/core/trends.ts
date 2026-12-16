import type { CaseResult, RunRecord, Totals } from './runs';

/**
 * G10 (Phase 2): pass rate over time, flaky tests and slowest tests, per suite and environment, from the
 * runs this panel keeps (the last 50 per project; G1 adds the scheduled / PR runs from GitHub later).
 */

export interface TrendFilter {
  suite?: string;
  env?: string;
}

const hostOf = (u: string): string => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

/** The environment a run was on: its name (G9), else the website's host. */
export function envOf(r: RunRecord, defaultBaseUrl: string): string {
  return r.envName ?? hostOf(r.baseUrl || defaultBaseUrl);
}

/** Finished runs with results that match the filter, oldest first. */
export function finishedRuns(runs: RunRecord[], f: TrendFilter, defaultBaseUrl: string): RunRecord[] {
  return runs
    .filter((r) => r.status === 'completed' && r.results && r.results.totals.total > 0)
    .filter((r) => !f.suite || r.suite === f.suite)
    .filter((r) => !f.env || envOf(r, defaultBaseUrl) === f.env)
    .sort((a, b) => a.startedAt - b.startedAt);
}

/**
 * G7 honest pass rate: share of the tests that ran which really passed, first time. Passed only on a retry
 * (flaky) and known bugs still failing are NOT passes; skipped tests did not run, so they don't count. 0–100.
 */
export function passRate(t: Totals): number {
  const ran = t.total - t.skipped;
  return ran > 0 ? Math.round(((t.passed - (t.knownBug ?? 0)) / ran) * 100) : 0;
}

export interface TrendPoint {
  id: string;
  when: number;
  suite: string;
  rate: number;
  passed: number;
  failed: number;
  flaky: number;
  total: number;
}

export function trendPoints(runs: RunRecord[]): TrendPoint[] {
  return runs.map((r) => {
    const t = r.results!.totals;
    return { id: r.id, when: r.startedAt, suite: r.suite, rate: passRate(t), passed: t.passed, failed: t.failed, flaky: t.flaky, total: t.total };
  });
}

export interface TestStat {
  key: string;
  id: string;
  title: string;
  /** Playwright project = browser (G11). */
  project: string;
  runs: number;
  passed: number;
  failed: number;
  /** Passed only on a retry. */
  flaky: number;
  /** Times the result changed between pass and fail from one run to the next. */
  flips: number;
  avgMs: number;
  maxMs: number;
  /** Oldest → newest: 'p' passed, 'f' failed, 'r' passed on retry. */
  history: string;
}

const mark = (c: CaseResult): string | null => (c.status === 'passed' ? 'p' : c.status === 'failed' ? 'f' : c.status === 'flaky' ? 'r' : null);

/** Per test (and browser): how it did across the runs. */
export function testStats(runs: RunRecord[]): TestStat[] {
  const by = new Map<string, TestStat & { totalMs: number }>();
  for (const r of runs) {
    for (const c of r.results!.cases) {
      const m = mark(c);
      if (!m) continue;
      // Known bugs that fail as expected are passes here (the test did what it should).
      const key = `${c.id || c.title}|${c.project}`;
      const s = by.get(key) ?? { key, id: c.id, title: c.title, project: c.project, runs: 0, passed: 0, failed: 0, flaky: 0, flips: 0, avgMs: 0, maxMs: 0, history: '', totalMs: 0 };
      const prev = s.history.at(-1);
      if (prev && (prev === 'f') !== (m === 'f')) s.flips++;
      s.runs++;
      s[m === 'p' ? 'passed' : m === 'f' ? 'failed' : 'flaky']++;
      s.history += m;
      s.totalMs += c.durationMs;
      s.maxMs = Math.max(s.maxMs, c.durationMs);
      by.set(key, s);
    }
  }
  return [...by.values()].map(({ totalMs, ...s }) => ({ ...s, avgMs: Math.round(totalMs / s.runs) }));
}

/**
 * Flaky: passed only on a retry at least once, or went pass → fail → pass (2+ flips). A test that started
 * failing and keeps failing is not flaky: it is "failing now" (a real change on the site or in the test).
 */
export function flakyTests(stats: TestStat[]): TestStat[] {
  return stats.filter((s) => s.flaky > 0 || s.flips >= 2).sort((a, b) => b.flaky + b.flips - (a.flaky + a.flips) || a.title.localeCompare(b.title));
}

/** Failed in the latest run where it ran; with how many runs in a row. */
export function failingNow(stats: TestStat[]): (TestStat & { streak: number })[] {
  return stats
    .filter((s) => s.history.endsWith('f'))
    .map((s) => ({ ...s, streak: s.history.length - s.history.replace(/f+$/, '').length }))
    .sort((a, b) => b.streak - a.streak || a.title.localeCompare(b.title));
}

export function slowestTests(stats: TestStat[], n = 5): TestStat[] {
  return [...stats].sort((a, b) => b.avgMs - a.avgMs).slice(0, n);
}

export interface TrendSummary {
  runs: number;
  latest: number | null;
  average: number | null;
  /** Latest pass rate minus the average of the runs before it (points). */
  change: number | null;
}

export function trendSummary(points: TrendPoint[]): TrendSummary {
  if (!points.length) return { runs: 0, latest: null, average: null, change: null };
  const avg = (p: TrendPoint[]): number => Math.round(p.reduce((s, x) => s + x.rate, 0) / p.length);
  const before = points.slice(0, -1);
  return { runs: points.length, latest: points.at(-1)!.rate, average: avg(points), change: before.length ? points.at(-1)!.rate - avg(before) : null };
}

/** The suites and environments that have finished runs (for the filters). */
export function filterOptions(runs: RunRecord[], defaultBaseUrl: string): { suites: string[]; envs: string[] } {
  const done = finishedRuns(runs, {}, defaultBaseUrl);
  return { suites: [...new Set(done.map((r) => r.suite))].sort(), envs: [...new Set(done.map((r) => envOf(r, defaultBaseUrl)))].sort() };
}
