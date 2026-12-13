import { describe, expect, it } from 'vitest';
import type { GhRun, GitHubClient } from '../../src/core/github';
import { ghRunRecord, newGitHubRuns, triggerLabel, type RunRecord } from '../../src/core/runs';
import type { Project } from '../../src/core/types';

const p = { id: 'o/r', owner: 'o', repo: 'r', name: 'R', baseUrl: 'https://shop.example', defaultBranch: 'main', addedAt: 0 } as Project;
const run = (id: number, extra: Partial<GhRun>): GhRun => ({ id, display_title: 'Playwright tests (schedule)', status: 'completed', conclusion: 'success', html_url: `https://github.com/o/r/actions/runs/${id}`, created_at: '2026-12-12T03:30:00Z', run_started_at: '2026-12-12T03:31:00Z', updated_at: '2026-12-12T03:40:00Z', head_sha: 'abc', event: 'schedule', actor: { login: 'github-actions' }, ...extra });

describe('G1: all runs visible', () => {
  it('a GitHub run becomes a run record: nightly, pull request, another tester, the command line', () => {
    expect(ghRunRecord('o/r', run(1, {}), p.baseUrl)).toMatchObject({ id: 'gh-1', suite: 'sanity', trigger: 'schedule', status: 'completed', conclusion: 'success', ghRunId: 1, by: 'github-actions', startedAt: Date.parse('2026-12-12T03:31:00Z'), finishedAt: Date.parse('2026-12-12T03:40:00Z'), mode: 'cloud' });
    expect(ghRunRecord('o/r', run(2, { event: 'pull_request', status: 'in_progress', conclusion: null }), p.baseUrl)).toMatchObject({ trigger: 'pull_request', status: 'in_progress' });
    expect(ghRunRecord('o/r', run(3, { event: 'workflow_dispatch', display_title: 'QA Forge · regression · 2026-12-12 10:00 · ab12cd', actor: { login: 'priya' } }), p.baseUrl)).toMatchObject({ suite: 'regression', trigger: 'qa-forge', by: 'priya' });
    expect([triggerLabel('schedule'), triggerLabel('pull_request'), triggerLabel('push'), triggerLabel('workflow_dispatch'), triggerLabel('repository_dispatch'), triggerLabel('merge_group')]).toEqual(['nightly', 'pull request', 'push', 'started on GitHub', 'after a deployment', 'merge group']);
  });

  it('only runs the panel does not have yet (by GitHub run id, or by label while it is starting)', async () => {
    const known = [{ id: 'a', ghRunId: 11, label: 'x' }, { id: 'b', label: 'QA Forge · sanity · 2026-12-12 · zz' }] as RunRecord[];
    const gh = { listRecentRuns: async () => [run(11, {}), run(12, { display_title: 'QA Forge · sanity · 2026-12-12 · zz', event: 'workflow_dispatch' }), run(13, {})] } as unknown as GitHubClient;
    expect((await newGitHubRuns(gh, p, known)).map((r) => r.id)).toEqual(['gh-13']);
  });
});
