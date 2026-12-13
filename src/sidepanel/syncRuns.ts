import type { GitHubClient } from '../core/github';
import { fetchResults, newGitHubRuns, type RunRecord, type SuiteDefaults } from '../core/runs';
import type { Project } from '../core/types';
import { db } from '../shared/db';

let busy: Promise<number> | null = null;

/**
 * G1: bring GitHub runs this panel didn't start (nightly, pull requests, other testers, `npm run qa -- gh`)
 * into the run list: new runs, the status of unfinished ones, and the results of a few finished ones
 * (newest first, so Trends and "last nightly" fill in). One sync at a time. Returns how many records changed.
 */
export function syncGitHubRuns(gh: GitHubClient, p: Project, resultsPerSync = 5, defaults: SuiteDefaults = {}): Promise<number> {
  busy ??= (async () => {
    let changed = 0;
    const known = await db.listRuns(p.id);
    for (const r of await newGitHubRuns(gh, p, known, defaults)) {
      await db.putRun(r);
      changed++;
    }
    const all = await db.listRuns(p.id);
    // Unfinished runs we imported: did they finish?
    for (const r of all.filter((x) => x.trigger && x.ghRunId && (x.status === 'queued' || x.status === 'in_progress'))) {
      const run = await gh.getRun(p.owner, p.repo, r.ghRunId!);
      if (run.status === 'completed') {
        await db.putRun({ ...r, status: 'completed', conclusion: run.conclusion, finishedAt: Date.parse(run.updated_at) });
        changed++;
      }
    }
    // Results of finished imported runs that have none yet.
    const need = (await db.listRuns(p.id)).filter((x) => x.trigger && x.ghRunId && x.status === 'completed' && !x.results && !x.error && x.conclusion !== 'cancelled').slice(0, resultsPerSync);
    for (const r of need) {
      const next: RunRecord = await fetchResults(gh, p, r.ghRunId!).then(
        (res) => ({ ...r, results: res, expectedCases: res.totals.total }),
        (e: Error) => ({ ...r, error: e.message }),
      );
      await db.putRun(next);
      changed++;
    }
    return changed;
  })().finally(() => {
    busy = null;
  });
  return busy;
}

/** The latest finished nightly (scheduled) run, for Home. */
export function lastNightly(runs: RunRecord[]): RunRecord | undefined {
  return runs.find((r) => r.trigger === 'schedule' && r.status === 'completed');
}
