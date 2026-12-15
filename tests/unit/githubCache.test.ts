import { describe, expect, it } from 'vitest';
import { GitHubClient } from '../../src/core/github';

describe('GitHub answers are never reused from the browser cache', () => {
  it('asks again every time (Library missed test cases saved a moment before)', async () => {
    const seen: RequestInit[] = [];
    const gh = new GitHubClient('t', (async (_url: string, init: RequestInit) => {
      seen.push(init);
      return new Response(JSON.stringify({ object: { sha: 'abc' } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as never);
    expect(await gh.getHeadSha('o', 'r', 'main')).toBe('abc');
    expect(seen[0].cache).toBe('no-cache');
  });
});
