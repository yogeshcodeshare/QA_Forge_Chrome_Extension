import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS module (the runner ships without a build step)
import { changedFiles, readChanges } from '../../runner/host.mjs';
import { GitHubClient } from '../../src/core/github';
import { healBranch, healPrTitle, openHealPr } from '../../src/core/healPr';
import { fakeFetch, newState } from './fakeGitHub';

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' });

describe('plan 1F: runner reads the healer changes', () => {
  it('lists edits, new files (one by one), deletions and renames; leaves out secrets and generated folders', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'qf-heal-'));
    git(d, 'init', '-q');
    git(d, 'config', 'user.email', 't@example.com');
    git(d, 'config', 'user.name', 't');
    fs.mkdirSync(path.join(d, 'tests/search'), { recursive: true });
    fs.writeFileSync(path.join(d, 'tests/search/a.spec.ts'), 'old');
    fs.writeFileSync(path.join(d, 'gone.ts'), 'x');
    fs.writeFileSync(path.join(d, 'move.ts'), 'm');
    git(d, 'add', '-A');
    git(d, 'commit', '-qm', 'init');
    fs.writeFileSync(path.join(d, 'tests/search/a.spec.ts'), 'healed');
    fs.mkdirSync(path.join(d, 'tests/new'));
    fs.writeFileSync(path.join(d, 'tests/new/b.spec.ts'), 'new');
    fs.rmSync(path.join(d, 'gone.ts'));
    git(d, 'mv', 'move.ts', 'moved.ts');
    fs.writeFileSync(path.join(d, '.env'), 'SECRET=1');
    fs.mkdirSync(path.join(d, 'test-results'));
    fs.writeFileSync(path.join(d, 'test-results/x.txt'), 'r');
    // G14: the planner's browser leaves page snapshots here (seen in a real planner run).
    fs.mkdirSync(path.join(d, '.playwright-mcp'));
    fs.writeFileSync(path.join(d, '.playwright-mcp/page-2026-12-12T22-31-25-044Z.yml'), '- generic');

    expect(changedFiles(d).map((c: { file: string }) => c.file).sort()).toEqual(['.env', '.playwright-mcp/page-2026-12-12T22-31-25-044Z.yml', 'gone.ts', 'moved.ts', 'test-results/x.txt', 'tests/new/b.spec.ts', 'tests/search/a.spec.ts']);
    const r = readChanges(d);
    const byPath = Object.fromEntries(r.files.map((f: { path: string; content: string | null }) => [f.path, f.content]));
    expect(Buffer.from(byPath['tests/search/a.spec.ts'], 'base64').toString()).toBe('healed');
    expect(Buffer.from(byPath['tests/new/b.spec.ts'], 'base64').toString()).toBe('new');
    expect(byPath['gone.ts']).toBeNull();
    expect(byPath['move.ts']).toBeNull(); // renamed: old path deleted, new path added
    expect(Buffer.from(byPath['moved.ts'], 'base64').toString()).toBe('m');
    expect(r.skipped).toEqual([{ path: '.env', reason: 'looks like a secret' }, { path: '.playwright-mcp/page-2026-12-12T22-31-25-044Z.yml', reason: 'generated folder' }, { path: 'test-results/x.txt', reason: 'generated folder' }]);
    expect(r.base).toMatch(/^[0-9a-f]{40}$/);
    fs.rmSync(d, { recursive: true, force: true });
  }, 30_000); // several real git commands: slow when the whole suite runs in parallel
});

describe('plan 1F: healer changes → pull request', () => {
  const project = { id: 'tester/Lego_QA_Forge', owner: 'tester', repo: 'Lego_QA_Forge', name: 'LEGO', baseUrl: '', defaultBranch: 'main', addedAt: 0 };
  const changes = { base: 'abc', branch: 'main', files: [{ path: 'tests/search/search.spec.ts', content: Buffer.from('healed').toString('base64') }, { path: 'old.ts', content: null }], skipped: [{ path: '.env', reason: 'looks like a secret' }] };

  it('opens a PR from a new qa-forge/heal-… branch into main, never committing to main', async () => {
    const state = newState({ 'tests/search/search.spec.ts': 'old', 'old.ts': 'x' });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const repo = state.repos['tester/Lego_QA_Forge'];
    const commitsBefore = repo.commits.length;
    const head = repo.commits.at(-1)!.sha; // the folder is on a commit GitHub has
    const r = await openHealPr(gh, project, { changes: { ...changes, base: head }, failedTitles: ['TC-SEARCH-001 Search with full product name'], summary: 'Locator updated: the card no longer has an Add to cart button.', now: new Date(2026, 11, 13, 14, 5, 9) });
    expect(r).toMatchObject({ branch: 'qa-forge/heal-20261213-140509', number: 1, files: ['tests/search/search.spec.ts', 'old.ts'], fromDefault: false });
    expect(repo.commits.length).toBe(commitsBefore); // main untouched
    expect(Object.keys(repo.branches ?? {})).toContain('qa-forge/heal-20261213-140509');
    expect(repo.branches!['qa-forge/heal-20261213-140509']).not.toBe(head); // the healer's commit sits on top of it
    const pr = state.pulls![0];
    expect(pr).toMatchObject({ title: 'Heal: TC-SEARCH-001', head: 'qa-forge/heal-20261213-140509', base: 'main' });
    for (const t of ['Playwright healer', 'TC-SEARCH-001 Search with full product name', 'Locator updated', '`tests/search/search.spec.ts`', '`.env`: looks like a secret', 'never weaken a check']) expect(pr.body).toContain(t);
  });

  it('starts from the default branch when the folder has no commit GitHub knows', async () => {
    const state = newState({ 'a.ts': 'a' });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const r = await openHealPr(gh, project, { changes: { ...changes, base: '1234567890abcdef1234567890abcdef12345678' }, failedTitles: ['TC-HOME-001 x'], summary: '' });
    expect(r.fromDefault).toBe(true);
    expect(state.pulls![0].body).toContain('starts from the default branch');
  });

  it('names', () => {
    expect(healBranch(new Date(2026, 0, 2, 3, 4, 5))).toBe('qa-forge/heal-20260102-030405');
    expect(healPrTitle(['TC-A-001 a', 'TC-B-002 b', 'TC-C-003 c', 'TC-D-004 d', 'TC-E-005 e', 'TC-F-006 f'])).toBe('Heal: TC-A-001, TC-B-002, TC-C-003, TC-D-004 and 2 more');
  });
});
