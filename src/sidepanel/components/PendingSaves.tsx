import { useCallback, useEffect, useState } from 'react';
import type { GhCheckRun, GhOpenPull } from '../../core/github';
import { applyRepairs, describeRepairs, planRepairs, repairViaPull, type RepairPlan } from '../../core/specRepair';
import { useApp } from '../state';

type Row = { pr?: GhOpenPull; branch: string; label: string; checks: GhCheckRun[]; repair: RepairPlan | null };

const failedCheck = (c: GhCheckRun): boolean => c.status === 'completed' && ['failure', 'timed_out', 'cancelled', 'action_required'].includes(String(c.conclusion));

/**
 * Saves waiting in a pull request (and the main branch): whether GitHub's check passed, and, when tests that an
 * older QA Forge generated have a known mistake, a "Repair" that fixes them on the same branch. The check then
 * runs again by itself. Shown in Library, and opened from the save message.
 */
export function PendingSaves() {
  const app = useApp();
  const p = app.active;
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!app.gh || !p || p.local) return;
    setErr(null);
    try {
      const pulls = await app.gh.listOpenPulls(p.owner, p.repo);
      const list: Row[] = await Promise.all(
        pulls.map(async (pr) => ({
          pr,
          branch: pr.head.ref,
          label: `#${pr.number} ${pr.title}`,
          checks: await app.gh!.checkRuns(p.owner, p.repo, pr.head.sha).catch(() => []),
          repair: await planRepairs(app.gh!, p, pr.head.ref).catch(() => null),
        })),
      );
      // main: only when no repair pull request is already open (it would list the same files again)
      if (!pulls.some((x) => x.head.ref.startsWith('qa-forge/repair-'))) {
        const main = await planRepairs(app.gh, p, p.defaultBranch).catch(() => null);
        if (main?.changes.length) list.push({ branch: p.defaultBranch, label: `${p.defaultBranch} branch`, checks: [], repair: main });
      }
      setRows(list);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [app.gh, p]);

  useEffect(() => void load(), [load]);

  if (!p || p.local || !app.gh) return null;
  if (!rows && !err) return null;
  if (rows && !rows.length && !done) return null;

  async function repair(r: Row): Promise<void> {
    if (!r.repair || !app.gh || !p) return;
    setBusy(r.branch);
    setErr(null);
    try {
      const n = `${r.repair.changes.length} test file${r.repair.changes.length === 1 ? '' : 's'}`;
      if (r.pr) {
        await applyRepairs(app.gh, p, r.repair);
        setDone(`✓ Repaired ${n} on pull request #${r.pr.number}. GitHub runs its check again now (about a minute); refresh to see it.`);
      } else {
        const url = await repairViaPull(app.gh, p, r.repair);
        setDone(`✓ Opened a pull request that repairs ${n} on ${r.branch}${url ? `: ${url}` : ''}. Merge it once its check passes.`);
      }
      await load();
      await app.refresh();
    } catch (e) {
      setErr(`Could not repair: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="box stack" aria-label="Waiting to merge">
      <div className="row">
        <b className="grow">Waiting to merge</b>
        <button className="linkbtn" onClick={() => void load()}>↻ Refresh</button>
      </div>
      {err && <div className="alert warn">{err}</div>}
      {done && <div className="alert ok" role="status">{done}</div>}
      {rows?.map((r) => {
        const failed = r.checks.filter(failedCheck);
        const running = r.checks.some((c) => c.status !== 'completed');
        const passed = r.checks.length > 0 && !failed.length && !running;
        return (
          <div key={r.branch} className="stack" aria-label={`Save ${r.label}`} style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
            <div className="row">
              <span className="grow">{r.pr ? <a href={r.pr.html_url} target="_blank" rel="noreferrer">{r.label}</a> : r.label}</span>
              {r.pr && (failed.length ? <span className="pill bad">check failed</span> : running ? <span className="pill warn">check running</span> : passed ? <span className="pill ok">check passed</span> : <span className="pill">no check yet</span>)}
            </div>
            {failed.map((c) => (
              <small key={c.name} className="muted">✗ <a href={c.html_url} target="_blank" rel="noreferrer">{c.name}</a> failed (open it to see the log).</small>
            ))}
            {r.repair?.changes.length ? (
              <div className="alert warn stack">
                <span><b>QA Forge can repair this.</b> Tests made by an older QA Forge have a known mistake: {describeRepairs(r.repair)}.</span>
                <div className="row">
                  <button className="btn sm primary" disabled={!!busy} onClick={() => void repair(r)}>{busy === r.branch ? <><span className="spin" /> Repairing…</> : `Repair ${r.repair.changes.length} file${r.repair.changes.length === 1 ? '' : 's'}`}</button>
                  <small className="muted">{r.pr ? 'Commits the fix to this pull request' : `Opens a pull request with the fix for ${r.branch}`}; nothing else changes.</small>
                </div>
              </div>
            ) : failed.length ? (
              <small className="muted">
                No known repair for this failure. Open the log: a test that fails on the site can be healed from <b>Run</b> → its result → <b>Heal with Playwright healer</b>; a broken file can be fixed in the pull request on GitHub.
              </small>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
