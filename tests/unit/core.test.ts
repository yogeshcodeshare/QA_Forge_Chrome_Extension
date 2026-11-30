import { describe, expect, it } from 'vitest';
import lego from '../fixtures/lego-repo.json';
import { fakeFetch, newState } from './fakeGitHub.ts';
import { GitHubClient, GitHubError, decodeBase64Utf8, parseRepoRef } from '../../src/core/github';
import { createProjectRepo, loadProjectData, repoNameFor } from '../../src/core/project';
import { casesInSuite, filterCases, groupCases, matchesGrep, stats } from '../../src/core/library';
import { pollForToken, requestDeviceCode, waitForToken } from '../../src/core/deviceFlow';
import { originPattern } from '../../src/shared/storage';
import type { TestCase } from '../../src/core/types';

const files = lego as Record<string, string>;

async function loadLego() {
  const state = newState(files);
  const gh = new GitHubClient(state.token, fakeFetch(state));
  const data = await loadProjectData(gh, 'tester', 'Lego_QA_Forge', 'main');
  return { state, gh, data };
}

describe('loadProjectData (real LEGO repo files)', () => {
  it('reads manifest, all test cases and suites', async () => {
    const { data } = await loadLego();
    expect(data.manifest?.project.name).toBe('LEGO KSA');
    expect(data.testCases).toHaveLength(10);
    expect(data.testCases.map((t) => t.id)).toContain('TC-CHECKOUT-001');
    expect(Object.keys(data.suites.suites)).toEqual(expect.arrayContaining(['sanity', 'smoke', 'regression']));
    expect(data.problems).toEqual([]);
  });

  it('reports broken files as problems instead of failing', async () => {
    const state = newState({ ...files, 'testcases/home/TC-HOME-099.json': '{ not json', 'testcases/home/TC-HOME-098.json': '{"id":"TC-HOME-098"}' });
    const data = await loadProjectData(new GitHubClient(state.token, fakeFetch(state)), 'tester', 'Lego_QA_Forge', 'main');
    expect(data.testCases).toHaveLength(10);
    expect(data.problems.join('\n')).toMatch(/TC-HOME-099\.json/);
    expect(data.problems.join('\n')).toMatch(/TC-HOME-098\.json: missing title/);
  });

  it('flags a repo that is not a QA Forge project', async () => {
    const state = newState({ 'README.md': 'hi' });
    const data = await loadProjectData(new GitHubClient(state.token, fakeFetch(state)), 'tester', 'Lego_QA_Forge', 'main');
    expect(data.manifest).toBeNull();
    expect(data.problems[0]).toMatch(/qa-forge\.project\.json not found/);
  });
});

describe('library', () => {
  it('suite membership follows the Playwright grep on tags', async () => {
    const { data } = await loadLego();
    const sanity = casesInSuite(data.testCases, data.suites, 'sanity').map((t) => t.id);
    expect(sanity).toContain('TC-HOME-001');
    expect(sanity).not.toContain('TC-HOME-005'); // regression only
    expect(casesInSuite(data.testCases, data.suites, 'smoke').map((t) => t.id).sort()).toEqual(['TC-HOME-001', 'TC-SEARCH-001']);
  });

  it('handles alternation and invalid regex in grep', () => {
    const tc: TestCase = { id: 'TC-CART-001', title: 'x', page: 'cart', feature: 'coupon', priority: 'p1', suites: ['regression'], automation: 'automated', steps: [], expected: '' };
    expect(matchesGrep(tc, '@home|@cart')).toBe(true);
    expect(matchesGrep(tc, '(')).toBe(false);
  });

  it('groups by page, feature and suite, sorted by id', async () => {
    const { data } = await loadLego();
    const byPage = groupCases(data.testCases, 'page');
    expect(byPage.map((g) => g.key)).toEqual(['checkout', 'home', 'search']);
    expect(byPage.find((g) => g.key === 'home')!.cases.map((c) => c.id)).toEqual(['TC-HOME-001', 'TC-HOME-002', 'TC-HOME-003', 'TC-HOME-004', 'TC-HOME-005', 'TC-HOME-006']);
    expect(groupCases(data.testCases, 'feature').some((g) => g.key === 'click-and-collect')).toBe(true);
    const bySuite = groupCases(data.testCases, 'suite', data.suites);
    expect(bySuite.find((g) => g.key === 'regression')!.cases.length).toBeGreaterThanOrEqual(9);
  });

  it('filters by text, priority and automation', async () => {
    const { data } = await loadLego();
    expect(filterCases(data.testCases, { text: 'sku' }).map((t) => t.id)).toEqual(['TC-SEARCH-002']);
    expect(filterCases(data.testCases, { priorities: ['p0'] }).every((t) => t.priority === 'p0')).toBe(true);
    expect(filterCases(data.testCases, { automation: 'manual' }).map((t) => t.id)).toEqual(['TC-CHECKOUT-001']);
  });

  it('computes stats', async () => {
    const { data } = await loadLego();
    const s = stats(data.testCases, data.suites);
    expect(s).toMatchObject({ total: 10, automated: 9, manual: 1 });
    expect(s.byPage[0]).toEqual({ page: 'home', count: 6 });
  });
});

describe('createProjectRepo', () => {
  it('generates from the template, writes the manifest and removes examples/ in one commit', async () => {
    const state = newState(files);
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const r = await createProjectRepo(gh, { owner: 'tester', name: 'acme-shop-tests', projectName: 'Acme Shop', baseUrl: 'https://staging.acme.test/', homePath: '/', private: false }, async () => {});
    const repo = state.repos['tester/acme-shop-tests'];
    expect(r).toMatchObject({ owner: 'tester', repo: 'acme-shop-tests', defaultBranch: 'main' });
    expect(Object.keys(repo.files).some((p) => p.startsWith('examples/'))).toBe(false);
    expect(JSON.parse(repo.files['qa-forge.project.json']).project).toMatchObject({ name: 'Acme Shop', baseUrl: 'https://staging.acme.test' });
    expect(repo.files['suites.json']).toBeDefined(); // template content kept
    expect(repo.commits).toHaveLength(2);
    expect(repo.commits[1].message).toMatch(/Set up QA Forge project "Acme Shop"/);
  });

  it('surfaces a name clash from GitHub', async () => {
    const state = newState(files);
    const gh = new GitHubClient(state.token, fakeFetch(state));
    await expect(createProjectRepo(gh, { owner: 'tester', name: 'Lego_QA_Forge', projectName: 'x', baseUrl: 'https://x.test', homePath: '/', private: false }, async () => {})).rejects.toThrow(/already exists/);
  });

  it('derives repo names', () => {
    expect(repoNameFor('Acme Shop!')).toBe('acme-shop-tests');
    expect(repoNameFor('  ')).toBe('project-tests');
  });
});

describe('GitHubClient', () => {
  it('maps 401 to GH_AUTH', async () => {
    const state = newState(files);
    const gh = new GitHubClient('wrong', fakeFetch(state));
    const err = await gh.getUser().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubError);
    expect((err as GitHubError).code).toBe('GH_AUTH');
  });

  it('maps network failure to GH_NETWORK', async () => {
    const gh = new GitHubClient('t', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(gh.getUser()).rejects.toMatchObject({ code: 'GH_NETWORK' });
  });

  it('decodes UTF-8 base64 (Arabic text survives)', () => {
    expect(decodeBase64Utf8(Buffer.from('العربية ✓', 'utf8').toString('base64'))).toBe('العربية ✓');
  });

  it('parses repo references', () => {
    expect(parseRepoRef('yogeshcodeshare/Lego_QA_Forge')).toEqual({ owner: 'yogeshcodeshare', repo: 'Lego_QA_Forge' });
    expect(parseRepoRef('https://github.com/yogeshcodeshare/Lego_QA_Forge.git')).toEqual({ owner: 'yogeshcodeshare', repo: 'Lego_QA_Forge' });
    expect(parseRepoRef('not a repo')).toBeNull();
  });
});

describe('device flow', () => {
  const respond = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });

  it('requests a code', async () => {
    const c = await requestDeviceCode('cid', respond({ device_code: 'd', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 }));
    expect(c.user_code).toBe('ABCD-1234');
  });

  it('explains a disabled device flow', async () => {
    await expect(requestDeviceCode('cid', respond({ error: 'device_flow_disabled', error_description: 'Device Flow must be explicitly enabled for this App' }, 400))).rejects.toThrow(/explicitly enabled/);
  });

  it('maps poll responses', async () => {
    expect(await pollForToken('c', 'd', respond({ error: 'authorization_pending' }))).toEqual({ status: 'pending' });
    expect(await pollForToken('c', 'd', respond({ error: 'slow_down', interval: 10 }))).toEqual({ status: 'slow_down', interval: 10 });
    expect(await pollForToken('c', 'd', respond({ access_token: 'tok', scope: 'repo,workflow' }))).toEqual({ status: 'ok', token: 'tok', scope: 'repo,workflow' });
  });

  it('waits through pending → slow_down → token', async () => {
    const seq = [{ error: 'authorization_pending' }, { error: 'slow_down', interval: 7 }, { access_token: 'tok', scope: 'repo' }];
    const slept: number[] = [];
    const r = await waitForToken('c', { device_code: 'd', user_code: 'u', verification_uri: 'v', expires_in: 900, interval: 5 }, {
      fetchImpl: async () => new Response(JSON.stringify(seq.shift())),
      sleep: async (ms) => void slept.push(ms),
    });
    expect(r.token).toBe('tok');
    expect(slept).toEqual([5000, 5000, 7000]);
  });
});

describe('originPattern', () => {
  it('builds per-site host patterns', () => {
    expect(originPattern('https://lego.saudiblocks.com/saudi-en/')).toBe('https://lego.saudiblocks.com/*');
    expect(originPattern('http://localhost:3000')).toBe('http://localhost/*');
    expect(originPattern('http://example.com')).toBeNull();
    expect(originPattern('nope')).toBeNull();
  });
});
