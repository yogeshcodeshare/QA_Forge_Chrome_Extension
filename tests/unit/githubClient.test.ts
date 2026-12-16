import { describe, expect, it } from 'vitest';
import { GitHubClient } from '../../src/core/github';

// Phase 2.5
const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

describe('GitHub client', () => {
  it('waits and retries when GitHub says "slow down" (429 / Retry-After)', async () => {
    let calls = 0;
    const gh = new GitHubClient('t', (async () => (++calls === 1 ? json({ message: 'slow down' }, 429, { 'retry-after': '0.01' }) : json({ login: 'me' }))) as typeof fetch);
    expect((await gh.getUser()).login).toBe('me');
    expect(calls).toBe(2);
  });
  it('reads every page of a list', async () => {
    const urls: string[] = [];
    const gh = new GitHubClient('t', (async (u: string) => {
      urls.push(u);
      const page = Number(new URL(u).searchParams.get('page'));
      return json(Array.from({ length: page === 1 ? 100 : 7 }, (_, i) => ({ full_name: `o/r${page}-${i}` })));
    }) as typeof fetch);
    expect(await gh.listMyRepos()).toHaveLength(107);
    expect(urls).toHaveLength(2);
  });
  it('a very large repo is read folder by folder instead of missing files', async () => {
    const gh = new GitHubClient('t', (async (u: string) => {
      if (u.includes('recursive=1')) return json({ tree: [{ path: 'a.ts', type: 'blob', sha: '1' }], truncated: true });
      if (u.endsWith('/trees/root')) return json({ tree: [{ path: 'a.ts', type: 'blob', sha: '1' }, { path: 'tests', type: 'tree', sha: 't' }] });
      if (u.endsWith('/trees/t')) return json({ tree: [{ path: 'x.spec.ts', type: 'blob', sha: '2' }] });
      return json({}, 404);
    }) as typeof fetch);
    expect((await gh.getTree('o', 'r', 'root')).map((e) => e.path)).toEqual(['a.ts', 'tests', 'tests/x.spec.ts']);
  });
  it('branch names with odd characters are encoded (slashes kept)', async () => {
    let url = '';
    const gh = new GitHubClient('t', (async (u: string) => ((url = u), json({ object: { sha: 'abc' } }))) as typeof fetch);
    await gh.getHeadSha('o', 'r', 'qa-forge/fix#1');
    expect(url).toMatch(/\/git\/ref\/heads\/qa-forge\/fix%231$/);
  });
});
