import { describe, expect, it } from 'vitest';
import { browserLabel, browsersLabel, browsersParam, cleanBrowsers, enginesFor } from '../../src/core/browsers';
import { explainFailure } from '../../src/core/failure';
import { GitHubClient } from '../../src/core/github';
import { planRun, startRun } from '../../src/core/runs';
import lego from '../fixtures/lego-repo.json';
import { fakeFetch, newState } from './fakeGitHub';

const project = { id: 'tester/Lego_QA_Forge', owner: 'tester', repo: 'Lego_QA_Forge', name: 'LEGO', baseUrl: 'https://lego.saudiblocks.com', defaultBranch: 'main', addedAt: 0 };

describe('G11: browsers', () => {
  it('keeps known browsers only, once, in a fixed order', () => {
    expect(cleanBrowsers(['mobile-safari', 'opera', 'chromium', 'mobile-safari'])).toEqual(['chromium', 'mobile-safari']);
    expect(cleanBrowsers(undefined)).toEqual([]);
    expect(cleanBrowsers('webkit')).toEqual([]);
  });

  it('sends nothing for the default (Desktop Chrome), so older project workflows keep working', () => {
    expect(browsersParam([])).toBe('');
    expect(browsersParam(['chromium'])).toBe('');
    expect(browsersParam(['chromium', 'mobile-chrome'])).toBe('chromium,mobile-chrome');
  });

  it('labels and downloads', () => {
    expect(browserLabel('mobile-safari')).toBe('Mobile Safari (iPhone 14)');
    expect(browsersLabel([])).toBe('Desktop Chrome');
    expect(browsersLabel(['webkit', 'firefox'])).toBe('Desktop Safari, Firefox');
    expect(enginesFor([])).toEqual(['chromium']);
    expect(enginesFor(['mobile-chrome', 'mobile-safari', 'webkit'])).toEqual(['chromium', 'webkit']);
  });

  it("a suite's browsers come from suites.json and go to the workflow", async () => {
    const suites = { suites: { 'mobile-sanity': { grep: '@sanity', browsers: ['mobile-chrome', 'mobile-safari', 'nokia'] }, sanity: { grep: '@sanity' } } };
    const plan = planRun([], suites, 'mobile-sanity', project.baseUrl);
    expect(plan.browsers).toEqual(['mobile-chrome', 'mobile-safari']);
    expect(planRun([], suites, 'sanity', project.baseUrl).browsers).toEqual([]);

    const state = newState(lego as Record<string, string>);
    const gh = new GitHubClient(state.token, fakeFetch(state));
    await startRun(gh, project, { ...plan, baseUrl: '' }, 'L1');
    await startRun(gh, project, { ...plan, baseUrl: '', browsers: ['chromium'] }, 'L2');
    expect(state.dispatches?.[0].inputs.browsers).toBe('mobile-chrome,mobile-safari');
    expect(state.dispatches?.[1].inputs).not.toHaveProperty('browsers');
  });

  it('a browser that cannot start on this PC: run it on GitHub Actions', () => {
    const e = "Error: browserType.launch: spawn UNKNOWN\nCall log:\n  - <launching> C:\\ms-playwright\\firefox-1572\\firefox\\firefox.exe -no-remote";
    expect(explainFailure({ status: 'failed', error: e, project: 'firefox' })).toMatchObject({ category: 'setup', reason: 'Firefox could not start on this PC, so no test step ran.', next: expect.stringContaining('GitHub Actions') });
    expect(explainFailure({ status: 'failed', error: e, project: 'chromium' }).next).toContain('Use my installed Google Chrome');
  });
});
