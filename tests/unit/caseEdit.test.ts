import { describe, expect, it } from 'vitest';
import { editChanges, ownsSpec, retireChanges, specEdited, suitesWithout } from '../../src/core/caseEdit';
import { GitHubClient } from '../../src/core/github';
import type { Project, TestCase } from '../../src/core/types';
import { fakeFetch, newState } from './fakeGitHub.ts';

// Phase 3.7: retire or edit a case from the Library
const project: Project = { id: 'tester/Lego_QA_Forge', owner: 'tester', repo: 'Lego_QA_Forge', name: 'X', baseUrl: 'https://x.test', defaultBranch: 'main', addedAt: 0 };
const tc: TestCase & { path: string } = { id: 'TC-HOME-SEARCH-003', title: 'Suggestions show', page: 'home', feature: 'search', priority: 'p0', suites: ['sanity', 'regression'], automation: 'automated', spec: 'tests/home/tc-home-search-003.spec.ts', steps: ['Open', 'Type'], expected: 'Shown', path: 'testcases/home/TC-HOME-SEARCH-003.json' };
const own = `test.describe("search", () => {\n  test("TC-HOME-SEARCH-003 Suggestions show", { tag: ["@sanity", "@regression", "@home", "@search", "@p0"] }, async ({ page }) => {});\n});\n`;
const shared = `test('TC-HOME-SEARCH-003 Suggestions show', async () => {});\ntest('TC-HOME-SEARCH-004 Other', async () => {});\n`;
const files = (spec: string): Record<string, string> => ({
  [tc.path]: JSON.stringify(tc),
  [tc.spec!]: spec,
  'suites.json': JSON.stringify({ suites: { sanity: { grep: '@sanity' }, picked: { grep: 'TC-HOME-SEARCH-003|TC-HOME-SEARCH-004' }, only: { grep: 'TC-HOME-SEARCH-003' } } }),
  'test-data/data.json': JSON.stringify({ ai: { 'TC-HOME-SEARCH-003': { q: 'lego' }, 'TC-X-001': {} } }),
  'qa-forge.project.json': JSON.stringify({ excluded: ['TC-HOME-SEARCH-003', 'TC-Y-001'] }),
});

describe('retire', () => {
  it('deletes the case and its own spec, and removes the id from suites, data and the project file', async () => {
    const state = newState(files(own));
    const c = await retireChanges(new GitHubClient(state.token, fakeFetch(state)), project, tc);
    const by = Object.fromEntries(c.changes.map((x) => [x.path, x.content]));
    expect(by[tc.path]).toBeNull();
    expect(by[tc.spec!]).toBeNull();
    const suites = JSON.parse(by['suites.json']!).suites;
    expect(suites.picked.grep).toBe('TC-HOME-SEARCH-004');
    expect(suites.only).toBeUndefined();
    expect(suites.sanity.grep).toBe('@sanity');
    expect(JSON.parse(by['test-data/data.json']!).ai).toEqual({ 'TC-X-001': {} });
    expect(JSON.parse(by['qa-forge.project.json']!).excluded).toEqual(['TC-Y-001']);
    expect(c.notes).toEqual([]);
  });
  it('a spec with other tests is left alone, with a note', async () => {
    const state = newState(files(shared));
    const c = await retireChanges(new GitHubClient(state.token, fakeFetch(state)), project, tc);
    expect(c.changes.map((x) => x.path)).not.toContain(tc.spec);
    expect(c.notes[0]).toMatch(/other tests too/);
  });
});

describe('edit', () => {
  it('changes the case, and in its own spec the title and tags', async () => {
    const state = newState(files(own));
    const c = await editChanges(new GitHubClient(state.token, fakeFetch(state)), project, tc, { title: 'Suggestions show for 3 letters', priority: 'p1', suites: ['regression'], steps: ['Open', 'Type 3 letters', ' '] });
    const by = Object.fromEntries(c.changes.map((x) => [x.path, x.content]));
    expect(JSON.parse(by[tc.path]!)).toMatchObject({ title: 'Suggestions show for 3 letters', priority: 'p1', suites: ['regression'], steps: ['Open', 'Type 3 letters'] });
    expect(by[tc.spec!]).toContain('"TC-HOME-SEARCH-003 Suggestions show for 3 letters"');
    expect(by[tc.spec!]).toContain('{ tag: ["@regression", "@home", "@search", "@p1"] }');
    expect(c.notes[0]).toMatch(/steps of the Playwright test were not changed/);
  });
  it('refuses an empty title or no steps', async () => {
    const state = newState(files(own));
    const gh = new GitHubClient(state.token, fakeFetch(state));
    await expect(editChanges(gh, project, tc, { title: '  ' })).rejects.toThrow(/title/);
    await expect(editChanges(gh, project, tc, { steps: [' '] })).rejects.toThrow(/step/);
  });
  it('helpers', () => {
    expect(ownsSpec(own, tc.id)).toBe(true);
    expect(ownsSpec(shared, tc.id)).toBe(false);
    expect(suitesWithout(JSON.stringify({ suites: { a: { grep: '@sanity' } } }), tc.id)).toBeNull();
    expect(specEdited(own, tc.id, tc, tc)).toBe(own);
  });
});
