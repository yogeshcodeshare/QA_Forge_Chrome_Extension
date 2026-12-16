import { describe, expect, it } from 'vitest';
import type { CaseResult, RunRecord } from '../../src/core/runs';
import { envOf, failingNow, filterOptions, finishedRuns, flakyTests, passRate, slowestTests, testStats, trendPoints, trendSummary } from '../../src/core/trends';

const BASE = 'https://lego.saudiblocks.com';
let n = 0;
/** A finished run; `res` = one letter per test: p passed, f failed, r passed on retry, s skipped. */
function run(suite: string, res: Record<string, string>, extra: Partial<RunRecord> = {}): RunRecord {
  n++;
  const cases: CaseResult[] = Object.entries(res).map(([id, m]) => ({
    id, title: `${id} title`, project: 'chromium', tags: [], steps: [], durationMs: id === 'TC-SLOW' ? 30_000 : 2_000 + n,
    status: ({ p: 'passed', f: 'failed', r: 'flaky', s: 'skipped' } as Record<string, CaseResult['status']>)[m],
  }));
  const count = (s: string): number => cases.filter((c) => c.status === s).length;
  return {
    id: `run${n}`, projectId: 'x', suite, grep: '', grepInvert: '', baseUrl: '', environment: 'production', expectedCases: cases.length, label: '', status: 'completed', startedAt: n * 1000,
    results: { totals: { total: cases.length, passed: count('passed'), failed: count('failed'), flaky: count('flaky'), skipped: count('skipped') }, cases }, ...extra,
  };
}

describe('G10: trends', () => {
  const runs = [
    run('sanity', { A: 'p', B: 'p', C: 'p', 'TC-SLOW': 'p' }),
    run('sanity', { A: 'f', B: 'r', C: 'p', 'TC-SLOW': 'p' }),
    run('sanity', { A: 'p', B: 'p', C: 'f', 'TC-SLOW': 's' }),
    run('sanity', { A: 'f', B: 'p', C: 'f', 'TC-SLOW': 'p' }),
    run('smoke', { A: 'p' }, { envName: 'staging' }),
    run('sanity', { A: 'p' }, { status: 'in_progress', results: undefined }),
  ];

  it('pass rate: G7 honest: passed on retry and known bugs are not passes, skipped does not count', () => {
    expect(passRate({ total: 4, passed: 2, flaky: 1, failed: 0, skipped: 1 })).toBe(67);
    expect(passRate({ total: 4, passed: 1, flaky: 0, failed: 3, skipped: 0 })).toBe(25);
    expect(passRate({ total: 0, passed: 0, flaky: 0, failed: 0, skipped: 0 })).toBe(0);
    expect(passRate({ total: 4, passed: 4, flaky: 0, failed: 0, skipped: 0, knownBug: 1 })).toBe(75);
  });

  it('filters by suite and environment (name, else the website), oldest first, finished only', () => {
    expect(finishedRuns([...runs].reverse(), {}, BASE).map((r) => r.id)).toEqual(['run1', 'run2', 'run3', 'run4', 'run5']);
    expect(finishedRuns(runs, { suite: 'sanity' }, BASE)).toHaveLength(4);
    expect(finishedRuns(runs, { env: 'staging' }, BASE).map((r) => r.suite)).toEqual(['smoke']);
    expect(envOf(runs[0], BASE)).toBe('lego.saudiblocks.com');
    expect(filterOptions(runs, BASE)).toEqual({ suites: ['sanity', 'smoke'], envs: ['lego.saudiblocks.com', 'staging'] });
  });

  it('pass rate over time and the change against earlier runs', () => {
    const pts = trendPoints(finishedRuns(runs, { suite: 'sanity' }, BASE));
    expect(pts.map((p) => p.rate)).toEqual([100, 50, 67, 50]);
    expect(trendSummary(pts)).toEqual({ runs: 4, latest: 50, average: 67, change: -22 });
    expect(trendSummary([])).toEqual({ runs: 0, latest: null, average: null, change: null });
  });

  it('flaky = passed on retry or switched pass/fail twice; a test that keeps failing is "failing now", not flaky', () => {
    const stats = testStats(finishedRuns(runs, { suite: 'sanity' }, BASE));
    expect(stats.find((s) => s.id === 'A')).toMatchObject({ history: 'pfpf', flips: 3, runs: 4, failed: 2 });
    expect(flakyTests(stats).map((s) => s.id)).toEqual(['A', 'B']);
    expect(failingNow(stats).map((s) => [s.id, s.streak])).toEqual([['C', 2], ['A', 1]]);
    expect(stats.find((s) => s.id === 'TC-SLOW')).toMatchObject({ runs: 3, avgMs: 30_000 }); // skipped run not counted
    expect(slowestTests(stats, 1).map((s) => s.id)).toEqual(['TC-SLOW']);
  });

  it('each browser is its own line', () => {
    const r = run('sanity', { A: 'p' });
    r.results!.cases.push({ ...r.results!.cases[0], project: 'mobile-safari', status: 'failed' });
    expect(testStats([r]).map((s) => `${s.id}|${s.project}|${s.history}`)).toEqual(['A|chromium|p', 'A|mobile-safari|f']);
  });
});
