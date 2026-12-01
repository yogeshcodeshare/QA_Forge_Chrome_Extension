import { describe, expect, it } from 'vitest';
import lego from '../fixtures/lego-repo.json';
import { fakeFetch, newState } from './fakeGitHub.ts';
import { checkProposal, emptyAiState } from '../../src/ai/feature';
import { checkPlan, generateSpec, planMarkdown, RULES_PATH } from '../../src/ai/plan';
import { saveFeature } from '../../src/ai/saveFeature';
import { GitHubClient } from '../../src/core/github';
import type { Draft } from '../../src/core/steps';
import type { Project } from '../../src/core/types';

const bannerPlan = [
  { do: 'open', path: 'https://lego.test/saudi-en/', say: 'Open the home page' },
  { do: 'forEachBannerButton', checks: ['landingMatches', 'categoryHasProducts', 'bogus'], say: 'Open every banner button and check the page matches the banner' },
];

describe('test plans (AI → checked plan steps)', () => {
  it('keeps known steps, normalises paths, drops unknown or incomplete ones with a reason', () => {
    const { plan, problems } = checkPlan([
      ...bannerPlan,
      { do: 'click', text: 'Shop now', within: 'Brick Friday', say: 'Click Shop now on Brick Friday' },
      { do: 'hack', say: 'run code' },
      { do: 'click', say: 'no text' },
      { do: 'pageKind', kind: 'weird', say: 'x' },
    ]);
    expect(plan.map((p) => p.do)).toEqual(['open', 'forEachBannerButton', 'click']);
    expect(plan[0]).toMatchObject({ path: '/saudi-en/' });
    expect(plan[1]).toMatchObject({ checks: ['landingMatches', 'categoryHasProducts'] });
    expect(problems).toEqual(['step 4 (hack): unknown action', 'step 5 (click): missing "text"', 'step 6 (pageKind): kind must be product, category, search or home']);
  });

  it('starts every plan with an open step', () => {
    expect(checkPlan([{ do: 'imagesLoad', say: 'Images load' }]).plan[0]).toMatchObject({ do: 'open', path: '/' });
  });

  it('AI proposals carry plans for automated cases only', () => {
    const cases = checkProposal({ testCases: [
      { title: 'All banners', steps: ['a'], expected: 'e', automation: 'automated', plan: bannerPlan },
      { title: 'Picture matches', steps: ['a'], expected: 'e', automation: 'manual', plan: bannerPlan },
    ] }, { page: 'home', feature: 'banner' });
    expect(cases[0].plan).toHaveLength(2);
    expect(cases[1].plan).toBeUndefined();
  });
});

describe('Playwright agent formats', () => {
  const { plan } = checkPlan(bannerPlan);
  it('spec follows the generator style plus template rules', () => {
    const code = generateSpec({ id: 'TC-HOME-007', title: 'Every banner button opens a matching page', page: 'home', feature: 'banner', priority: 'p1', suites: ['regression'], section: 'Home banners', scenarioNo: '1.1', plan });
    expect(code.split('\n').slice(0, 2)).toEqual(['// spec: specs/banner.plan.md', '// seed: tests/seed.spec.ts']);
    expect(code).toContain(`import { test } from '../../src/fixtures/test-base';`);
    expect(code).toContain(`import * as R from '../../src/rules/qa-forge-rules';`);
    expect(code).toContain(`test.describe("Home banners", () => {`);
    expect(code).toContain(`test("TC-HOME-007 Every banner button opens a matching page", { tag: ["@regression", "@home", "@banner", "@p1"] }`);
    expect(code).toContain(`    // 2. Open every banner button and check the page matches the banner\n    await visualStep(page, "Open every banner button and check the page matches the banner", async () => {\n      await R.eachBannerButton(page, ["landingMatches","categoryHasProducts"]);`);
  });

  it('fill uses test data from data.json when the plan refers to it', () => {
    const p = checkPlan([{ do: 'open', path: '/', say: 'Open' }, { do: 'fill', field: 'Search', value: '{{keyword}}', say: 'Type the keyword' }, { do: 'visible', text: 'Results', say: 'Results show' }]).plan;
    const code = generateSpec({ id: 'TC-SEARCH-009', title: 'T', page: 'search', feature: 'search', priority: 'p1', suites: ['smoke'], section: 'S', scenarioNo: '1.1', plan: p, testData: { keyword: 'Game Boy' } });
    expect(code).toContain(`import data from '../../test-data/data.json';`);
    expect(code).toContain(`await R.fill(page, "Search", d.keyword);`);
    expect(code).toContain(`import { test, expect }`);
  });

  it('plan markdown uses the planner layout', () => {
    const md = planMarkdown({ feature: 'banner', page: 'home', startUrl: 'https://lego.test/saudi-en/', cases: [
      { id: 'TC-HOME-007', title: 'All banners', scenario: 'Banners match', steps: [], expected: 'Each lands right', priority: 'p1', suites: ['regression'], automation: 'automated', plan },
      { title: 'Picture matches', scenario: 'S', steps: ['Look at banner 1'], expected: 'Same campaign', priority: 'p2', suites: ['regression'], automation: 'manual' },
    ] });
    expect(md).toContain('### 1. banner\n\n**Seed:** `tests/seed.spec.ts`');
    expect(md).toContain('#### 1.1 TC-HOME-007 All banners');
    expect(md).toContain('**Steps:**\n1. Open the home page\n2. Open every banner button');
    expect(md).toContain('#### 1.2 Picture matches');
    expect(md).toContain('**Manual** (a person checks this)');
    expect(md).toContain('**Expected Results:**\n- Each lands right');
  });
});

describe('save: specs + plan + rules in one commit', () => {
  const project: Project = { id: 'tester/Lego_QA_Forge', owner: 'tester', repo: 'Lego_QA_Forge', name: 'LEGO KSA', baseUrl: 'https://lego.test', defaultBranch: 'main', addedAt: 0 };
  const draft = { id: 'd-abc123xyz', page: 'home', feature: 'banner', startUrl: 'https://lego.test/saudi-en/', createdAt: Date.UTC(2026, 11, 1), steps: [], mode: 'feature' } as unknown as Draft;
  const ai = { ...emptyAiState(), stage: 'proposed' as const, understanding: { summary: 'Banner buttons open matching pages.', rules: [], questions: [] } };
  const cases = checkProposal({ testCases: [
    { title: 'Every banner button opens a matching page', page: 'home', feature: 'banner', steps: ['Open home', 'Open each banner button'], expected: 'Each page matches its banner', automation: 'automated', plan: bannerPlan },
    { title: 'Search finds a product', page: 'home', feature: 'banner', steps: ['Search'], testData: { keyword: 'Game Boy' }, expected: 'Results', automation: 'automated', plan: [{ do: 'fill', field: 'Search', value: '{{keyword}}', say: 'Search' }] },
    { title: 'No plan given', page: 'home', feature: 'banner', steps: ['x'], expected: 'y', automation: 'automated' },
    { title: 'Picture matches', page: 'home', feature: 'banner', steps: ['Look'], expected: 'Same campaign', automation: 'manual' },
  ] }, { page: 'home', feature: 'banner' });

  it('writes automated test cases with specs, the plan file, rules library and test data', async () => {
    const state = newState({ ...(lego as Record<string, string>), 'test-data/data.json': '{"search":{"keyword":"x"}}' });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const r = await saveFeature(gh, project, { draft: { ...draft, ai }, approved: cases, saveDoc: false, shots: {} }, 'commit');
    const repo = state.repos['tester/Lego_QA_Forge'];
    expect(r.ids).toEqual(['TC-HOME-007', 'TC-HOME-008', 'TC-HOME-009', 'TC-HOME-010']);
    expect(repo.commits).toHaveLength(2);
    const tc = (id: string): Record<string, unknown> => JSON.parse(repo.files[`testcases/home/${id}.json`]);
    expect(tc('TC-HOME-007')).toMatchObject({ automation: 'automated', spec: 'tests/home/tc-home-007.spec.ts' });
    expect(tc('TC-HOME-009').automation).toBe('planned');
    expect(tc('TC-HOME-010').automation).toBe('manual');
    expect(repo.files['tests/home/tc-home-007.spec.ts']).toContain('R.eachBannerButton(page');
    expect(repo.files['tests/home/tc-home-009.spec.ts']).toBeUndefined();
    expect(repo.files['specs/banner.plan.md']).toContain('#### 1.4 TC-HOME-010 Picture matches');
    expect(repo.files[RULES_PATH]).toMatch(/^\/\/ qa-forge-rules v1/);
    expect(JSON.parse(repo.files['test-data/data.json']).ai).toEqual({ 'TC-HOME-008': { keyword: 'Game Boy' } });
    expect(JSON.parse(repo.files['test-data/data.json']).search).toEqual({ keyword: 'x' }); // existing data kept
    expect(repo.commits[1].message).toContain('(2 automated)');
  });

  it('a second save adds a new plan section and leaves an edited rules library alone', async () => {
    const state = newState({ ...(lego as Record<string, string>), [RULES_PATH]: '// qa-forge-rules v9\n// edited by the team\n' });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    await saveFeature(gh, project, { draft: { ...draft, ai }, approved: [cases[0]], saveDoc: false, shots: {} }, 'commit');
    await saveFeature(gh, project, { draft: { ...draft, ai }, approved: [cases[0]], saveDoc: false, shots: {} }, 'commit');
    const repo = state.repos['tester/Lego_QA_Forge'];
    expect(repo.files[RULES_PATH]).toContain('edited by the team');
    const md = repo.files['specs/banner.plan.md'];
    expect(md).toContain('### 1. banner');
    expect(md).toContain('### 2. banner (2026-12-01)');
    expect(md).toContain('#### 2.1 TC-HOME-008');
    expect(repo.files['tests/home/tc-home-008.spec.ts']).toContain('// Plan scenario 2.1.');
  });
});
