import { describe, expect, it } from 'vitest';
import { fakeFetch, newState } from './fakeGitHub.ts';
import { GitHubClient } from '../../src/core/github';
import { renameChanges, renamePlan, replaceIds } from '../../src/core/renameIds';
import { idOf, isCasePath, withoutId } from '../../src/core/caseId';
import type { Project } from '../../src/core/types';

describe('test case ids: TC-<PAGE>-<FEATURE>-<NNN>, old ids still read', () => {
  it('reads both formats', () => {
    expect(idOf('TC-HOME-SEARCH-003 Search works')).toBe('TC-HOME-SEARCH-003');
    expect(idOf('TC-HOME-007 Old one')).toBe('TC-HOME-007');
    expect(withoutId('TC-HOME-GEN-001 Home loads')).toBe('Home loads');
    expect(isCasePath('testcases/home/TC-HOME-BANNER-001.json')).toBe(true);
    expect(isCasePath('testcases/home/TC-HOME-001.json')).toBe(true);
  });
  it('plans the renames per page + feature, in the old order; new ids are left alone', () => {
    const map = renamePlan([
      { id: 'TC-HOME-002', page: 'home', feature: 'search' },
      { id: 'TC-HOME-001', page: 'home', feature: 'banner' },
      { id: 'TC-HOME-003', page: 'home', feature: 'banner' },
      { id: 'TC-HOME-BANNER-001', page: 'home', feature: 'banner' },
      { id: 'TC-PDP-001', page: 'pdp', feature: 'pdp' },
    ]);
    expect([...map]).toEqual([['TC-HOME-001', 'TC-HOME-BANNER-002'], ['TC-HOME-002', 'TC-HOME-SEARCH-001'], ['TC-HOME-003', 'TC-HOME-BANNER-003'], ['TC-PDP-001', 'TC-PDP-GEN-001']]);
    expect(replaceIds('TC-HOME-001 and tests/home/tc-home-001.spec.ts, not TC-HOME-0011', map)).toBe('TC-HOME-BANNER-002 and tests/home/tc-home-banner-002.spec.ts, not TC-HOME-0011');
  });
  it('renames in one commit: case files, specs, plans, data, project file; keeps legacyId', async () => {
    const files: Record<string, string> = {
      'testcases/home/TC-HOME-001.json': JSON.stringify({ id: 'TC-HOME-001', title: 'Banner', page: 'home', feature: 'banner', spec: 'tests/home/tc-home-001.spec.ts' }),
      'tests/home/tc-home-001.spec.ts': 'test("TC-HOME-001 Banner", async () => {});',
      'specs/banner.plan.md': '#### 1.1 TC-HOME-001 Banner',
      'test-data/data.json': '{"ai":{"TC-HOME-001":{"k":"v"}}}',
      'qa-forge.project.json': '{"excluded":["TC-HOME-001"]}',
      'suites.json': '{"release-sanity":["TC-HOME-001"]}',
      'testcases/testcase.schema.json': JSON.stringify({ properties: { id: { type: 'string', pattern: '^TC-[A-Z]+-\\d{3}$' } } }),
    };
    const state = newState(files);
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const project: Project = { id: 'tester/Lego_QA_Forge', owner: 'tester', repo: 'Lego_QA_Forge', name: 'X', baseUrl: 'https://x.test', defaultBranch: 'main', addedAt: 0 };
    const { changes, map } = await renameChanges(gh, project);
    expect([...map]).toEqual([['TC-HOME-001', 'TC-HOME-BANNER-001']]);
    const by = Object.fromEntries(changes.map((c) => [c.path, c.content]));
    expect(by['testcases/home/TC-HOME-001.json']).toBeNull();
    expect(JSON.parse(by['testcases/home/TC-HOME-BANNER-001.json']!)).toMatchObject({ id: 'TC-HOME-BANNER-001', legacyId: 'TC-HOME-001', spec: 'tests/home/tc-home-banner-001.spec.ts' });
    expect(by['tests/home/tc-home-001.spec.ts']).toBeNull();
    expect(by['tests/home/tc-home-banner-001.spec.ts']).toContain('TC-HOME-BANNER-001 Banner');
    expect(by['specs/banner.plan.md']).toContain('TC-HOME-BANNER-001');
    expect(by['test-data/data.json']).toContain('"TC-HOME-BANNER-001"');
    expect(by['qa-forge.project.json']).toContain('TC-HOME-BANNER-001');
    expect(by['suites.json']).toContain('TC-HOME-BANNER-001'); // Phase 2.7
    expect(JSON.parse(by['testcases/testcase.schema.json']!).properties.legacyId).toBeTruthy();
  });
  it('stops (changes nothing) when a new name is already taken', async () => {
    const state = newState({
      'testcases/home/TC-HOME-001.json': JSON.stringify({ id: 'TC-HOME-001', title: 'Banner', page: 'home', feature: 'banner' }),
      // a stray file with the new name, not a valid case (so the plan still picks 001)
      'testcases/home/TC-HOME-BANNER-001.json': 'not json',
    });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const project: Project = { id: 'tester/Lego_QA_Forge', owner: 'tester', repo: 'Lego_QA_Forge', name: 'X', baseUrl: 'https://x.test', defaultBranch: 'main', addedAt: 0 };
    await expect(renameChanges(gh, project)).rejects.toThrow(/already exists/);
  });
});
