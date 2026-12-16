import { describe, expect, it } from 'vitest';
import { GitHubClient } from '../../src/core/github';
import { bugBody, bugTitle, EVIDENCE_BRANCH, fileBug, openBugIssues, suggestVerdict, verdictFromHealer } from '../../src/core/triage';
import { fakeFetch, newState } from './fakeGitHub';

const gameBoy = {
  id: 'TC-SEARCH-001', title: 'TC-SEARCH-001 Search with full product name', project: 'chromium', tags: [], status: 'failed' as const, durationMs: 34_000,
  error: "Error: expect(locator).toBeVisible() failed\nLocator: getByRole('link', { name: /Game Boy/i })\nError: element(s) not found",
  steps: [{ title: 'Search "Game Boy"', ok: true, shot: 'data:image/jpeg;base64,AAAA' }, { title: 'Results page lists the product', ok: false, shot: 'data:image/jpeg;base64,BBBB' }],
  failureShot: 'data:image/png;base64,CCCC',
};
const tc = { id: 'TC-SEARCH-001', title: 'Search with full product name', page: 'search', feature: 'search', priority: 'p0', suites: ['sanity'], automation: 'automated', steps: ['Open the home page', 'Search "Game Boy"'], expected: 'Results list "LEGO® Game Boy™"' } as never;
const run = { id: 'r1', startedAt: Date.UTC(2026, 11, 13, 10), baseUrl: '', environment: 'production' as const, mode: 'local' as const, suite: 'sanity', results: { commit: '4362b38aa' } };
const project = { owner: 'tester', repo: 'Lego_QA_Forge', defaultBranch: 'main' };

describe('plan 1G: sort failures', () => {
  it('suggests a verdict from the error', () => {
    expect(suggestVerdict({ status: 'failed', error: "browserType.launch: Executable doesn't exist" })).toBe('setup');
    expect(suggestVerdict({ status: 'failed', error: 'page heading should contain "Cyber Monday" (it is "Brick Friday")' })).toBe('site-bug');
    expect(suggestVerdict({ status: 'failed', error: 'Expected: "SAR"\nReceived: "SR"' })).toBe('site-bug');
    expect(suggestVerdict({ status: 'failed', error: 'page.goto: net::ERR_CONNECTION_RESET' })).toBe('timing');
    expect(suggestVerdict({ status: 'failed', error: gameBoy.error })).toBe('test-update'); // element missing: a guess, the tester decides
    expect(suggestVerdict({ status: 'failed', knownBug: 'x', error: 'Known bug "x" seems fixed' })).toBe('test-update');
    expect(suggestVerdict({ status: 'passed' })).toBeUndefined();
  });

  it("reads the healer's verdict", () => {
    expect(verdictFromHealer('The test is correct: this is a real site bug. Game Boy is not on page 1.')).toBe('site-bug');
    expect(verdictFromHealer('Marked the test with test.fail() since the application is broken.')).toBe('site-bug');
    expect(verdictFromHealer('Updated the locator: product cards no longer have an Add to cart button.')).toBe('test-update');
    expect(verdictFromHealer('Done.')).toBeUndefined();
  });
});

describe('plan 1G: draft bug issues', () => {
  it('body: steps, expected vs actual, where and when, screenshots', () => {
    const b = bugBody({ c: gameBoy, tc, run, defaultBaseUrl: 'https://lego.saudiblocks.com', shots: [{ url: 'https://x/fail.png', caption: 'Screen at the failure' }] });
    for (const t of ['<!-- qa-forge-bug:TC-SEARCH-001 -->', 'Draft from QA Forge', 'https://lego.saudiblocks.com (production)', '1. Open the home page', '2. Search "Game Boy"', 'Results list "LEGO® Game Boy™"', '"Game Boy" was not found on the page.', '![Screen at the failure](https://x/fail.png)', 'a tester PC', '`4362b38`']) expect(b).toContain(t);
    expect(bugTitle(gameBoy)).toBe('[TC-SEARCH-001] Search with full product name: site bug');
  });

  it('first time: screenshots on the evidence branch (main untouched), new issue with labels; next time: a comment on the same issue', async () => {
    const state = newState({ 'a.ts': 'a' });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const repo = state.repos['tester/Lego_QA_Forge'];
    const mainCommits = repo.commits.length;
    const first = await fileBug(gh, project, { c: gameBoy, tc, run, defaultBaseUrl: 'https://lego.saudiblocks.com' }, Date.UTC(2026, 11, 13, 10, 0, 0));
    expect(first).toEqual({ number: 1, url: 'https://github.com/tester/Lego_QA_Forge/issues/1', created: true });
    expect(repo.commits.length).toBe(mainCommits);
    expect(repo.branches?.[EVIDENCE_BRANCH]).toBeTruthy();
    const issue = state.issues![0];
    expect(issue.labels).toEqual(['qa-forge-bug', 'draft']);
    expect(issue.body).toContain(`https://github.com/tester/Lego_QA_Forge/blob/${EVIDENCE_BRANCH}/bugs/TC-SEARCH-001/2026-12-13T10-00-00-000Z-fail.png?raw=true`);
    expect(issue.body).toContain('-before.jpg?raw=true'); // the step before the failure
    expect(state.labels).toEqual(['qa-forge-bug', 'draft']);

    const again = await fileBug(gh, project, { c: gameBoy, tc, run: { ...run, startedAt: Date.UTC(2026, 11, 14) }, defaultBaseUrl: '' }, Date.UTC(2026, 11, 14));
    expect(again).toMatchObject({ number: 1, created: false });
    expect(state.issues).toHaveLength(1);
    expect(state.issues![0].comments[0]).toContain('Seen again');
    expect((await openBugIssues(gh, project)).get('TC-SEARCH-001')).toEqual({ number: 1, url: 'https://github.com/tester/Lego_QA_Forge/issues/1' });
  });

  it('no screenshots: no evidence branch, still an issue', async () => {
    const state = newState({ 'a.ts': 'a' });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    await fileBug(gh, project, { c: { ...gameBoy, failureShot: undefined, steps: gameBoy.steps.map((s) => ({ ...s, shot: undefined })) }, run, defaultBaseUrl: 'x' });
    expect(state.repos['tester/Lego_QA_Forge'].branches?.[EVIDENCE_BRANCH]).toBeUndefined();
    expect(state.issues![0].body).not.toContain('### Screenshots');
  });

  it('Phase 1.7: the tester left the screenshots out (public repo): nothing is published', async () => {
    const state = newState({ 'a.ts': 'a' });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    await fileBug(gh, project, { c: gameBoy, tc, run, defaultBaseUrl: 'x' }, Date.now(), { shots: false });
    expect(state.repos['tester/Lego_QA_Forge'].branches?.[EVIDENCE_BRANCH]).toBeUndefined();
    expect(state.issues![0].body).not.toContain('?raw=true');
  });
});
