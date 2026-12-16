import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import lego from '../fixtures/lego-repo.json';
import { fakeFetch, newState } from './fakeGitHub.ts';
import { generate, locatorExpr, parseLocators } from '../../src/core/codegen';
import { GitHubClient } from '../../src/core/github';
import { prepareSave, saveToGitHub } from '../../src/core/save';
import type { Draft, Locator, Step } from '../../src/core/steps';
import { draftToTestCase, type CaseInput } from '../../src/core/testcase';
import type { Project } from '../../src/core/types';

const BASE = 'https://lego.saudiblocks.com';
const role = (r: string, name: string): Locator => ({ kind: 'role', role: r, name, unique: true });
let n = 0;
const st = (p: Partial<Step>): Step => ({ id: `s${++n}`, idx: n, type: 'click', url: `${BASE}/saudi-en/`, ts: n, ...p });

/** What a tester recording "search by product name" on the real LEGO site produces. */
export const legoSearchDraft: Draft = {
  id: 'd-lego',
  projectId: 'tester/Lego_QA_Forge',
  page: 'search',
  feature: 'search',
  title: '',
  status: 'review',
  startUrl: `${BASE}/saudi-en/`,
  createdAt: Date.UTC(2026, 10, 30),
  updatedAt: 0,
  steps: [
    st({ type: 'navigate' }),
    st({ type: 'click', locator: role('button', 'Accept Necessary Cookies') }),
    st({ type: 'fill', locator: role('combobox', 'Enter Keyword or Item'), value: 'Retro Camera', note: 'search box in the header' }),
    st({ type: 'press', locator: role('combobox', 'Enter Keyword or Item'), value: 'Enter' }),
    st({ type: 'assert', check: 'urlContains', value: '/saudi-en/search/', url: `${BASE}/saudi-en/search/Retro%20Camera` }),
    st({ type: 'assert', check: 'containsText', locator: role('heading', "Search results for: 'Retro Camera'"), value: 'Retro Camera', url: `${BASE}/saudi-en/search/Retro%20Camera` }),
  ],
};

export const legoMeta: CaseInput = {
  title: 'Search by product name shows results',
  page: 'search',
  feature: 'search',
  priority: 'p1',
  suites: ['sanity', 'regression'],
  expected: 'Results page for the keyword is shown',
  preconditions: [],
};

describe('code generator', () => {
  const tc = draftToTestCase(legoSearchDraft, legoMeta, 'TC-SEARCH-004');

  it('writes test case, spec, locators and data in template conventions', () => {
    const out = generate(legoSearchDraft, tc, BASE, { data: '{"search":{"x":1}}' });
    const byKind = Object.fromEntries(out.files.map((f) => [f.kind, f]));
    expect(out.files.map((f) => f.path)).toEqual([
      'testcases/search/TC-SEARCH-004.json',
      'tests/search/tc-search-004.spec.ts',
      'src/pages/locators/search.locators.ts',
      'test-data/data.json',
    ]);
    expect(JSON.parse(byKind.testcase.content)).toMatchObject({ id: 'TC-SEARCH-004', spec: 'tests/search/tc-search-004.spec.ts', automation: 'automated' });

    const spec = byKind.spec.content;
    expect(spec).toContain(`test('TC-SEARCH-004 Search by product name shows results', { tag: ['@sanity', '@regression', '@search', '@p1'] }, async ({ page }) => {`);
    expect(spec).toContain(`await page.goto('/saudi-en/');`); // same-origin navigation becomes relative to baseURL
    expect(spec).toContain('await L.acceptNecessaryCookiesButton(page).click();');
    expect(spec).toContain('await L.enterKeywordOrItemCombobox(page).fill(d.enterKeywordOrItem);');
    expect(spec).toContain('    // search box in the header');
    expect(spec).toContain("await L.enterKeywordOrItemCombobox(page).press('Enter');");
    expect(spec).toContain("await expect(page).toHaveURL(new RegExp('/saudi-en/search/'));");
    expect(spec).toContain("await expect(L.searchResultsForRetroCameraHeading(page)).toContainText('Retro Camera');");
    expect(spec).not.toMatch(/waitForTimeout|force: true/);

    const loc = parseLocators(byKind.locators.content)!;
    expect(loc.get('enterKeywordOrItemCombobox')).toBe("getByRole('combobox', { name: 'Enter Keyword or Item', exact: true })");
    expect(loc.size).toBe(3); // combobox recorded twice → one entry

    expect(JSON.parse(byKind.data.content)).toEqual({ search: { x: 1 }, recorded: { 'TC-SEARCH-004': { enterKeywordOrItem: 'Retro Camera' } } });
    expect(out.warnings).toEqual([]);
  });

  it('reuses existing locator entries and never clobbers other keys', () => {
    const existing = generate(legoSearchDraft, tc, BASE).files.find((f) => f.kind === 'locators')!.content.replace('};', "  myOwn: (page: Page) => page.locator('#x'),\n};");
    const out = generate(legoSearchDraft, { ...tc, id: 'TC-SEARCH-005' }, BASE, { locators: existing });
    const loc = parseLocators(out.files.find((f) => f.kind === 'locators')!.content)!;
    expect(loc.get('myOwn')).toBe("locator('#x')");
    expect(loc.size).toBe(4);
  });

  it('refuses to edit a hand-written locator file it cannot parse', () => {
    expect(() => generate(legoSearchDraft, tc, BASE, { locators: 'export class X {}' })).toThrow(/not in QA Forge's locator format/);
  });

  it('uses env for passwords and warns about brittle locators and missing checks', () => {
    const d: Draft = {
      ...legoSearchDraft,
      steps: [st({ type: 'fill', masked: true, value: '', locator: role('textbox', 'Password') }), st({ type: 'click', locator: { kind: 'css', css: 'main > ul > li:nth-of-type(2) > button', unique: true } })],
    };
    const out = generate(d, draftToTestCase(d, legoMeta, 'TC-SEARCH-006'), BASE);
    const spec = out.files.find((f) => f.kind === 'spec')!.content;
    expect(spec).toContain('.fill(env.user.password)');
    expect(spec).toContain("import { env } from '../../src/config/env';");
    expect(out.warnings.join('\n')).toMatch(/CSS path/);
    expect(out.warnings.join('\n')).toMatch(/No check recorded/);
  });

  it('saves manual cases as JSON only', () => {
    const d = { ...legoSearchDraft, steps: [...legoSearchDraft.steps, st({ type: 'manual', instruction: 'Enter the OTP' })] };
    const out = generate(d, draftToTestCase(d, legoMeta, 'TC-CHECKOUT-002'), BASE);
    expect(out.files.map((f) => f.kind)).toEqual(['testcase']);
    expect(JSON.parse(out.files[0].content).spec).toBeUndefined();
  });

  it('escapes quotes in names', () => {
    expect(locatorExpr(role('link', "Peanuts: Snoopy's Doghouse"))).toBe("getByRole('link', { name: 'Peanuts: Snoopy\\'s Doghouse', exact: true })");
  });

  // Writes the generated files so they can be dropped into a real project and run (see README "Verify generated code").
  it('exports generated LEGO files when QA_FORGE_GEN_OUT is set', () => {
    const out = process.env.QA_FORGE_GEN_OUT;
    if (!out) return;
    const repo = (p: string): string | undefined => (fs.existsSync(path.join(out, p)) ? fs.readFileSync(path.join(out, p), 'utf8') : undefined);
    const gen = generate(legoSearchDraft, tc, BASE, { data: repo('test-data/data.json'), locators: repo('src/pages/locators/search.locators.ts') });
    for (const f of gen.files) {
      fs.mkdirSync(path.dirname(path.join(out, f.path)), { recursive: true });
      fs.writeFileSync(path.join(out, f.path), f.content);
    }
  });
});

describe('save to GitHub', () => {
  const project: Project = { id: 'tester/Lego_QA_Forge', owner: 'tester', repo: 'Lego_QA_Forge', name: 'LEGO KSA', baseUrl: BASE, defaultBranch: 'main', addedAt: 0 };

  it('an id waiting in an open pull request is not given out again (Phase 2.6)', async () => {
    const state = newState(lego as Record<string, string>);
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const r1 = await saveToGitHub(gh, project, legoSearchDraft, legoMeta, 'pr');
    expect(r1.id).toBe('TC-SEARCH-GEN-001');
    // not merged yet: the next save (by anyone) must take 002
    expect((await prepareSave(gh, project, legoSearchDraft, legoMeta)).id).toBe('TC-SEARCH-GEN-002');
  });

  it('picks the next free id from the repo and commits everything in one commit', async () => {
    const state = newState(lego as Record<string, string>);
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const prep = await prepareSave(gh, project, legoSearchDraft, legoMeta);
    expect(prep.id).toBe('TC-SEARCH-GEN-001'); // new format: numbered per page + feature

    const r = await saveToGitHub(gh, project, legoSearchDraft, legoMeta, 'commit');
    const repo = state.repos['tester/Lego_QA_Forge'];
    expect(repo.commits).toHaveLength(2);
    expect(repo.commits[1].message).toMatch(/^Add TC-SEARCH-GEN-001 Search by product name shows results/);
    expect(Object.keys(repo.files)).toEqual(expect.arrayContaining(r.files));
    expect(repo.files['tests/search/tc-search-gen-001.spec.ts']).toContain('TC-SEARCH-GEN-001');

    // A second save of a similar recording gets the next id and reuses the locator file.
    const r2 = await saveToGitHub(gh, project, legoSearchDraft, { ...legoMeta, title: 'Again' }, 'commit');
    expect(r2.id).toBe('TC-SEARCH-GEN-002');
    expect(parseLocators(repo.files['src/pages/locators/search.locators.ts'])!.size).toBe(3);
    expect(Object.keys(JSON.parse(repo.files['test-data/data.json']).recorded)).toEqual(['TC-SEARCH-GEN-001', 'TC-SEARCH-GEN-002']);
  });

  it('opens a pull request on a new branch without touching main', async () => {
    const state = newState(lego as Record<string, string>);
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const r = await saveToGitHub(gh, project, legoSearchDraft, legoMeta, 'pr');
    expect(r.prUrl).toMatch(/\/pull\/1$/);
    expect(state.repos['tester/Lego_QA_Forge'].commits).toHaveLength(1); // main unchanged
    expect(state.pulls?.[0]).toMatchObject({ title: 'TC-SEARCH-GEN-001 Search by product name shows results', base: 'main' });
    expect(state.pulls?.[0].body).toContain('`tests/search/tc-search-gen-001.spec.ts`');
  });
});

describe('landed steps', () => {
  it('turn into URL + heading checks', () => {
    const d: Draft = { ...legoSearchDraft, steps: [st({ type: 'navigate' }), st({ type: 'click', locator: role('link', 'Adults gifts') }), st({ type: 'landed', url: `${BASE}/saudi-en/adults-gifts`, value: 'ADULTS GIFTS', pageKind: 'category' })] };
    const spec = generate(d, draftToTestCase(d, legoMeta, 'TC-HOME-007'), BASE).files.find((f) => f.kind === 'spec')!.content;
    expect(spec).toContain(`await visualStep(page, 'Lands on category page "ADULTS GIFTS"', async () => {`);
    // The generated pattern must match the landing URL (also with a query string), but not a longer path.
    const urlLine = spec.split('\n').find((l) => l.includes('toHaveURL('))!;
    const pattern = new Function(`return ${urlLine.match(/new RegExp\((.*)\)\);/)![1]}`)() as string;
    expect(new RegExp(pattern).test('https://lego.saudiblocks.com/saudi-en/adults-gifts?p=2')).toBe(true);
    expect(new RegExp(pattern).test('https://lego.saudiblocks.com/saudi-en/adults-gifts')).toBe(true);
    expect(new RegExp(pattern).test('https://lego.saudiblocks.com/saudi-en/adults-gifts-sale')).toBe(false);
    expect(spec).toContain("await expect(page.locator('h1').first()).toContainText('ADULTS GIFTS', { ignoreCase: true });");
  });
});
