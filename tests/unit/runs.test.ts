import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import lego from '../fixtures/lego-repo.json';
import { fakeFetch, newState } from './fakeGitHub.ts';
import { GitHubClient } from '../../src/core/github';
import { loadProjectData } from '../../src/core/project';
import { environmentOf, findRun, parseArtifact, phaseOf, planRun, PROD_EXCLUDE, startRun } from '../../src/core/runs';
import type { Project } from '../../src/core/types';

const project: Project = { id: 'tester/Lego_QA_Forge', owner: 'tester', repo: 'Lego_QA_Forge', name: 'LEGO KSA', baseUrl: 'https://lego.saudiblocks.com', defaultBranch: 'main', addedAt: 0 };

describe('parseArtifact (real artifact from a LEGO smoke run on GitHub Actions)', () => {
  const zip = new Uint8Array(fs.readFileSync(path.resolve(__dirname, '../fixtures/lego-run-artifact.zip')));
  const r = parseArtifact(zip);

  it('reads totals and cases', () => {
    expect(r.totals).toEqual({ total: 2, passed: 2, failed: 0, flaky: 0, skipped: 0 });
    expect(r.cases.map((c) => c.id).sort()).toEqual(['TC-HOME-001', 'TC-SEARCH-001']);
    expect(r.cases.every((c) => c.durationMs > 0 && c.project === 'chromium')).toBe(true);
  });

  it('keeps each visualStep with its screenshot', () => {
    const search = r.cases.find((c) => c.id === 'TC-SEARCH-001')!;
    expect(search.steps.map((s) => s.title)).toEqual(['Search "Game Boy"', 'Results page lists the product']);
    expect(search.steps.every((s) => s.ok && s.shot?.startsWith('data:image/png;base64,'))).toBe(true);
    expect(search.tags).toEqual(expect.arrayContaining(['@smoke', '@search']));
  });

  it('explains a zip without results', async () => {
    const { zipSync, strToU8 } = await import('fflate');
    expect(() => parseArtifact(zipSync({ 'x.txt': strToU8('hi') }))).toThrow(/no results/);
  });
});

describe('run plan and safety', () => {
  it('treats unknown hosts as production, test-looking hosts as test', () => {
    expect(environmentOf('https://lego.saudiblocks.com')).toBe('production');
    expect(environmentOf('https://staging.acme.com')).toBe('test');
    expect(environmentOf('https://acme-uat.example.com')).toBe('test');
    expect(environmentOf('http://localhost:3000')).toBe('test');
    expect(environmentOf('https://demo.qa-forge.test')).toBe('test');
    expect(environmentOf('not a url')).toBe('production');
  });

  it('splits automated/manual and excludes risky cases on production', async () => {
    const state = newState(lego as Record<string, string>);
    const data = await loadProjectData(new GitHubClient(state.token, fakeFetch(state)), 'tester', 'Lego_QA_Forge', 'main');
    const pay = { ...data.testCases[0], id: 'TC-CHECKOUT-009', title: 'Pay', page: 'checkout', feature: 'payment', suites: ['sanity' as const] };
    const cases = [...data.testCases, pay];

    const prod = planRun(cases, data.suites, 'sanity', 'https://lego.saudiblocks.com');
    expect(prod.environment).toBe('production');
    expect(prod.grepInvert).toBe(PROD_EXCLUDE);
    expect(prod.excluded.map((c) => c.id)).toEqual(['TC-CHECKOUT-009']);
    expect(prod.manual.map((c) => c.id)).toEqual(['TC-CHECKOUT-001']);
    expect(prod.automated.length).toBeGreaterThan(3);

    const staging = planRun(cases, data.suites, 'sanity', 'https://staging.lego.test');
    expect(staging.grepInvert).toBe('');
    expect(staging.excluded).toEqual([]);

    expect(planRun(cases, data.suites, 'sanity', 'https://lego.saudiblocks.com', true).grepInvert).toBe('@payment');
    expect(() => planRun(cases, data.suites, 'nope', '')).toThrow(/Unknown suite/);
  });
});

describe('dispatch → find → phase', () => {
  it('dispatches with a label and finds the run by its name', async () => {
    const state = newState(lego as Record<string, string>);
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const plan = { suite: 'smoke', grep: '@smoke', grepInvert: PROD_EXCLUDE, baseUrl: '', environment: 'production' as const, automated: [], manual: [], excluded: [] };
    const since = Date.now();
    await startRun(gh, project, plan, 'QA Forge · smoke · x1');
    expect(state.dispatches?.[0]).toMatchObject({ ref: 'main', inputs: { suite: 'smoke', grep_invert: PROD_EXCLUDE, run_label: 'QA Forge · smoke · x1' } });
    const run = await findRun(gh, project, 'QA Forge · smoke · x1', since);
    expect(run?.display_title).toBe('QA Forge · smoke · x1');
    expect(await findRun(gh, project, 'other', since)).toBeNull();
  });

  it('describes progress from the job list', () => {
    expect(phaseOf([{ name: 'verify', status: 'queued', conclusion: null }])).toBe('Waiting for a GitHub runner');
    expect(phaseOf([{ name: 'verify', status: 'in_progress', conclusion: null }])).toBe('Checking test cases (verify)');
    expect(phaseOf([{ name: 'verify', status: 'completed', conclusion: 'success' }, { name: 'test', status: 'in_progress', conclusion: null, steps: [{ name: 'Run tests', status: 'in_progress', conclusion: null, number: 7 }] }])).toBe('Running tests');
    expect(phaseOf([{ name: 'verify', status: 'completed', conclusion: 'failure' }])).toMatch(/out of sync/);
  });
});

describe('run report PDF', () => {
  it('has summary, table and a failure section with screenshots', async () => {
    const { buildRunReportPdf } = await import('../../src/core/report');
    const zip = new Uint8Array(fs.readFileSync(path.resolve(__dirname, '../fixtures/lego-run-artifact.zip')));
    const res = parseArtifact(zip);
    const failed = { ...res.cases[0], id: 'TC-HOME-004', title: 'TC-HOME-004 Product price shows SAR format', status: 'failed' as const, error: 'Expected: /^SAR/\nReceived: "SR 159"', aiNote: 'Currency label changed on the site.', failureShot: res.cases[0].steps[0].shot, steps: res.cases[0].steps.map((s, i) => ({ ...s, ok: i === 0 })) };
    const run = {
      id: 'r1', projectId: 'p', suite: 'sanity', grep: '@sanity', grepInvert: PROD_EXCLUDE, baseUrl: '', environment: 'production' as const, expectedCases: 3, label: 'x', status: 'completed' as const,
      startedAt: Date.UTC(2026, 10, 30, 10), finishedAt: Date.UTC(2026, 10, 30, 10, 3), htmlUrl: 'https://github.com/x/y/actions/runs/1',
      results: { totals: { ...res.totals, total: 3, failed: 1 }, cases: [...res.cases, failed], commit: 'abc1234def' },
    };
    const pdf = buildRunReportPdf({ run, projectName: 'LEGO KSA', repo: 'tester/Lego_QA_Forge', defaultBaseUrl: 'https://lego.saudiblocks.com' });
    const out = pdf.output();
    expect(out.startsWith('%PDF-')).toBe(true);
    expect(out).toContain('Test run report: sanity');
    expect(out).toContain('67% passed');
    expect(out).toContain('Failed: TC-HOME-004 Product price shows SAR format');
    expect(out).toContain('Currency label changed on the site.');
    expect(pdf.getNumberOfPages()).toBeGreaterThanOrEqual(3); // summary, failure, details
    expect(out.length).toBeGreaterThan(200_000); // screenshots embedded
  });
});
