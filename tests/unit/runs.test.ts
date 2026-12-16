import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import lego from '../fixtures/lego-repo.json';
import { fakeFetch, newState } from './fakeGitHub.ts';
import { GitHubClient } from '../../src/core/github';
import { loadProjectData } from '../../src/core/project';
import { environmentOf, findRun, parseArtifact, parseResults, phaseOf, planRun, PROD_EXCLUDE, startRun } from '../../src/core/runs';
import type { Project } from '../../src/core/types';

const project: Project = { id: 'tester/Lego_QA_Forge', owner: 'tester', repo: 'Lego_QA_Forge', name: 'LEGO KSA', baseUrl: 'https://lego.saudiblocks.com', defaultBranch: 'main', addedAt: 0 };

describe('parseArtifact (real artifact from a LEGO smoke run on GitHub Actions)', () => {
  const zip = new Uint8Array(fs.readFileSync(path.resolve(__dirname, '../fixtures/lego-run-artifact.zip')));
  const r = parseArtifact(zip);

  it('reads totals and cases', () => {
    expect(r.totals).toEqual({ total: 2, passed: 2, failed: 0, flaky: 0, skipped: 0, knownBug: 0 });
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
    expect(prod.grepInvert).toBe(`${PROD_EXCLUDE}|\\bTC-CHECKOUT-001\\b|\\bTC-CHECKOUT-009\\b`); // ids too: older specs may lack the tag
    // TC-CHECKOUT-001 (go to checkout, OTP, place the order) is seen as a payment test by the G1 rules
    expect(prod.excluded.map((c) => c.id)).toEqual(['TC-CHECKOUT-001', 'TC-CHECKOUT-009']);
    expect(prod.manual.map((c) => c.id)).toEqual([]);
    expect(prod.automated.length).toBeGreaterThan(3);

    const staging = planRun(cases, data.suites, 'sanity', 'https://staging.lego.test');
    expect(staging.grepInvert).toBe('');
    expect(staging.excluded).toEqual([]);

    expect(planRun(cases, data.suites, 'sanity', 'https://lego.saudiblocks.com', true).grepInvert).toBe('@payment|\\bTC-CHECKOUT-001\\b|\\bTC-CHECKOUT-009\\b');
    expect(() => planRun(cases, data.suites, 'nope', '')).toThrow(/Unknown suite/);
  });
});

describe('dispatch → find → phase', () => {
  it('dispatches with a label and finds the run by its name', async () => {
    const state = newState(lego as Record<string, string>);
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const plan = { suite: 'smoke', grep: '@smoke', grepInvert: PROD_EXCLUDE, baseUrl: '', environment: 'production' as const, automated: [], manual: [], excluded: [], browsers: [] };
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
    const known = { ...res.cases[0], id: 'TC-HOME-008', title: 'TC-HOME-008 Short search does nothing', knownBug: '1-2 characters open a results page' };
    const runV2 = { ...run, by: 'tester', manualCases: [{ id: 'TC-CHECKOUT-001', title: 'Click & Collect with OTP' }], selected: [{ id: 'TC-HOME-004', title: 'Product price shows SAR format' }], results: { ...run.results, cases: [...run.results.cases, known] } };
    const testCases = [{ id: 'TC-HOME-004', title: 'Product price shows SAR format', page: 'home', feature: 'price-format', priority: 'p1', suites: ['sanity'], automation: 'automated', steps: [], expected: 'Prices start with SAR' }] as never;
    const pdf = buildRunReportPdf({ run: runV2, projectName: 'LEGO KSA', repo: 'tester/Lego_QA_Forge', defaultBaseUrl: 'https://lego.saudiblocks.com', testCases });
    const out = pdf.output();
    expect(out.startsWith('%PDF-')).toBe(true);
    for (const t of ['(Test run report)', '(sanity)', 'FAILED: 1 of', '(1 known bug)', '(1 manual \\(not run\\))', 'Expected: Prices start with SAR', 'The site shows something different from what is expected', 'Expected /^SAR/, but the page shows "SR 159".', 'Likely cause \\(AI\\): Currency label changed on the site.', '(Known bugs)', '(still there)', 'Manual checks', 'TC-CHECKOUT-001 Click & Collect with OTP', 'Started by', '(price-format)', 'GitHub Actions \\(Chromium on a GitHub server\\)']) expect(out).toContain(t);
    expect(pdf.getNumberOfPages()).toBe(3); // summary + table, one page for the failure, known bugs + manual + details
    expect(out.length).toBeGreaterThan(200_000); // screenshots embedded
  });
});

describe('plan 1D: known bugs and manual cases in the results data', () => {
  const rep = (status: string, expectedStatus: string) => ({
    suites: [{ specs: [{ title: 'TC-HOME-008 Short search does nothing', tags: ['@regression'], tests: [{ projectName: 'chromium', status, expectedStatus, annotations: [{ type: 'fail', description: 'Known bug: 1-2 characters open a results page' }], results: [{ status: 'failed', duration: 1000, retry: 0, steps: [], attachments: [] }] }] }] }],
  });

  it('test.fail still failing → passed, marked as a known bug', () => {
    const [c] = parseResults(rep('expected', 'failed')).cases;
    expect(c).toMatchObject({ status: 'passed', knownBug: '1-2 characters open a results page' });
    expect(c.error).toBeUndefined();
  });

  it('test.fail that passed → failed: the known bug may be fixed', () => {
    const [c] = parseResults(rep('unexpected', 'failed')).cases;
    expect(c).toMatchObject({ status: 'failed', knownBug: '1-2 characters open a results page' });
    expect(c.error).toContain('seems fixed');
  });

  it('G7/G8: a skipped test says why (no test account, no test OTP…)', () => {
    const why = 'Needs the test value TEST_OTP from the site team (GitHub secret, or .env on your PC). Never use a real one.';
    const r = { suites: [{ specs: [{ title: 'TC-LOGIN-002 OTP sign-in', tags: ['@regression'], tests: [{ projectName: 'chromium', status: 'skipped', expectedStatus: 'skipped', annotations: [{ type: 'skip', description: why }], results: [{ status: 'skipped', duration: 0, retry: 0, steps: [], attachments: [] }] }] }] }] };
    expect(parseResults(r).cases[0]).toMatchObject({ status: 'skipped', skipReason: why });
    expect(parseResults(rep('expected', 'passed')).cases[0].skipReason).toBeUndefined();
  });

  it('a normal test has no known bug', () => {
    const [c] = parseResults(rep('expected', 'passed')).cases;
    expect(c.knownBug).toBeUndefined();
  });

  it("puts the runner's screenshots back on the failed test (local runs)", async () => {
    const { withShots } = await import('../../src/sidepanel/screens/LocalRun');
    const res = { cases: [{ id: 'TC-SEARCH-001', title: 'TC-SEARCH-001 Search', project: 'chromium', tags: [], status: 'failed' as const, durationMs: 1, steps: [{ title: 'Search "Game Boy"', ok: true }, { title: 'Results page lists the product', ok: false }] }] };
    withShots(res, [
      { title: 'TC-SEARCH-001 Search', project: 'chromium', name: 'step: Results page lists the product', contentType: 'image/jpeg', data: 'AAA' },
      { title: 'TC-SEARCH-001 Search', project: 'chromium', name: 'screenshot', contentType: 'image/png', data: 'BBB' },
    ]);
    expect(res.cases[0].steps[1]).toMatchObject({ shot: 'data:image/jpeg;base64,AAA' });
    expect(res.cases[0]).toMatchObject({ failureShot: 'data:image/png;base64,BBB' });
  });

  it('explains failures in plain words (setup, missing element, known bug fixed, different content)', async () => {
    const { explainFailure } = await import('../../src/core/failure');
    expect(explainFailure({ status: 'failed', error: "browserContext.newPage: Executable doesn't exist at C:/x/ffmpeg-1013/ffmpeg-win64.exe" }).category).toBe('setup');
    expect(explainFailure({ status: 'failed', error: "expect(locator).toBeVisible() failed\nLocator: getByRole('link', { name: /Game Boy/i })\nError: element(s) not found" })).toMatchObject({ category: 'missing', reason: '"Game Boy" was not found on the page.' });
    expect(explainFailure({ status: 'failed', knownBug: 'x', error: 'Known bug "x" seems fixed' }).category).toBe('fixed');
    // A chained locator (card with an "Add to cart" button → its "Game Boy" link): the last name is what was looked for.
    const chained = "Error: expect(locator).toBeVisible() failed\n\nLocator: getByRole('main').getByRole('listitem').filter({ has: getByRole('button', { name: /add to cart/i }) }).getByRole('heading').getByRole('link', { name: /Game Boy/i }).first()\nExpected: visible\nError: element(s) not found\n\nCall log:\n  - waiting for getByRole('button', { name: /other/i })";
    expect(explainFailure({ status: 'failed', error: chained }).reason).toBe('"Game Boy" was not found on the page.');
    expect(explainFailure({ status: 'failed', error: 'Step 4 "Heading" failed: page heading should contain "Cyber Monday" (it is "Brick Friday offers")' }).reason).toBe('The page heading should contain "Cyber Monday", but it is "Brick Friday offers".');
  });
});

describe('plan 1D: report text helpers', () => {
  it('took(): seconds and minutes', async () => {
    const { took } = await import('../../src/core/report');
    expect([took(34_400), took(300_000), took(275_000)]).toEqual(['34 s', '5 min', '4 min 35 s']);
  });
  it('shortError(): no colour codes, no call log', async () => {
    const { shortError } = await import('../../src/core/failure');
    expect(shortError('Error: \u001b[2mexpect(\u001b[22mlocator).toBeVisible() failed\n\nLocator: x\n\nCall log:\n  - waiting')).toBe('Error: expect(locator).toBeVisible() failed\nLocator: x');
  });
});
