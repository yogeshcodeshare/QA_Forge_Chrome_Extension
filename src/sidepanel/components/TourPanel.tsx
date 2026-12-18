import { useMemo, useState } from 'react';
import { environmentsOf } from '../../core/environments';
import { buildTour, TOUR_AREAS, tourProgress, type TourArea } from '../../core/tour';
import { useDrafts } from '../hooks';
import { useApp } from '../state';

/**
 * Phase 6: the site tour checklist (optional, recommended). Picking an area fills the recorder (whole-feature
 * mode, feature "tour-<area>"); the tester then walks the area and explains it out loud. "Build the framework"
 * turns the recordings into page objects, a shared component, the site profile and planner prompts, saved as
 * one pull request the team reviews. Test cases per area come from each recording's AI flow (Open → propose).
 */
export function TourPanel({ onPick }: { onPick: (a: TourArea) => void }) {
  const app = useApp();
  const p = app.active!;
  const drafts = useDrafts(p.id);
  const done = useMemo(() => tourProgress(drafts), [drafts]);
  const [picked, setPicked] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [keep, setKeep] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'bad'; text: string; url?: string } | null>(null);

  const baseUrls = environmentsOf(app.data?.manifest ?? null, p.baseUrl).map((e) => e.baseUrl);
  const build = useMemo(() => (building ? buildTour(drafts, baseUrls) : null), [building, drafts]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = build?.files.filter((f) => f.kind === 'profile' || (keep ?? new Set(build.files.map((x) => x.path))).has(f.path)) ?? [];

  async function save(): Promise<void> {
    if (!app.gh || !build) return;
    setBusy(true);
    setNote(null);
    try {
      const head = await app.gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
      const branch = `qa-forge/tour-${Date.now().toString(36)}`;
      await app.gh.createBranch(p.owner, p.repo, branch, head);
      await app.gh.commitFiles(p.owner, p.repo, branch, chosen.map((f) => ({ path: f.path, content: f.content })), `Site tour: page objects and site profile for ${done.size} area${done.size > 1 ? 's' : ''}`);
      const areas = TOUR_AREAS.filter((a) => done.has(a.id)).map((a) => a.name);
      const pr = await app.gh.createPull(p.owner, p.repo, {
        title: `Site tour: ${areas.join(', ')}`,
        head: branch,
        base: p.defaultBranch,
        body: [
          `QA Forge built these from the site tour recordings (${areas.join(', ')}):`,
          '',
          ...chosen.map((f) => `- \`${f.path}\``),
          '',
          '**Next:**',
          '- Rename properties and add methods as the framework rules say (methods return data or the next page; checks stay in the tests).',
          '- With Claude Code or Codex on your PC: give the planner agent a prompt from `.claude/prompts/tour-<area>.md` to plan the positive scenarios of that area.',
          '- In QA Forge: open each tour recording and let the AI propose test cases; tick the ones to keep and save.',
          '',
          'Nothing in the tour submits payment or places an order; secret fields are never recorded.',
        ].join('\n'),
      });
      setNote({ kind: 'ok', text: 'Saved as a pull request. Review and merge it on GitHub; the Web Automation Document then shows the tour.', url: pr.html_url });
      setBuilding(false);
    } catch (e) {
      setNote({ kind: 'bad', text: `Could not save the tour: ${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="box" aria-label="Site tour" open={done.size > 0 && done.size < TOUR_AREAS.length}>
      <summary>
        <b>🧭 Site tour</b> <span className="muted">(optional, recommended) · {done.size} of {TOUR_AREAS.length} areas</span>
      </summary>
      <div className="muted" style={{ margin: '6px 0' }}>
        Show QA Forge the whole website, one area at a time, and explain it out loud. It builds the page objects and
        shared parts from your recordings, and proposes positive test cases for you to pick.
      </div>
      <div className="list">
        {TOUR_AREAS.map((a) => (
          <div key={a.id} className="li" data-testid="tour-area">
            <div className="t grow click" role="button" tabIndex={0} onClick={() => setPicked(picked === a.id ? null : a.id)} onKeyDown={(e) => e.key === 'Enter' && setPicked(a.id)}>
              <b>{a.name}</b>
            </div>
            {done.has(a.id) && <span className="pill ok">done</span>}
            <button className="btn sm" onClick={() => { setPicked(a.id); onPick(a); }} aria-label={`Record ${a.name}`}>{done.has(a.id) ? 'Redo' : 'Record'}</button>
          </div>
        ))}
      </div>
      {picked && <div className="alert info" role="note" style={{ marginTop: 6 }}>{TOUR_AREAS.find((a) => a.id === picked)!.hint} Then press <b>● Start recording</b> below.</div>}

      {done.size > 0 && app.gh && !p.local && !building && (
        <button className="btn block" style={{ marginTop: 8 }} onClick={() => { setBuilding(true); setKeep(null); setNote(null); }}>Build the framework from the tour ({done.size} area{done.size > 1 ? 's' : ''})</button>
      )}
      {done.size > 0 && p.local && <div className="muted" style={{ marginTop: 6 }}>Building the framework from the tour needs a GitHub project.</div>}

      {build && (
        <div className="stack" aria-label="Tour files">
          <div className="muted">Tick what to keep. Everything goes into one pull request; nothing changes on your main branch until you merge it.</div>
          {build.files.map((f) => (
            <label key={f.path} className="row" style={{ gap: 6 }}>
              <input type="checkbox" disabled={f.kind === 'profile'} checked={f.kind === 'profile' || (keep ?? new Set(build.files.map((x) => x.path))).has(f.path)}
                onChange={(e) => setKeep((k) => { const n = new Set(k ?? build.files.map((x) => x.path)); if (e.target.checked) n.add(f.path); else n.delete(f.path); return n; })} />
              <code>{f.path}</code>
            </label>
          ))}
          <div className="row">
            <button className="btn primary grow" onClick={() => void save()} disabled={busy}>{busy ? <span className="spin" /> : 'Save as pull request'}</button>
            <button className="btn" onClick={() => setBuilding(false)} disabled={busy}>Cancel</button>
          </div>
        </div>
      )}
      {note && <div className={`alert ${note.kind}`} role="status" style={{ marginTop: 6 }}>{note.text}{note.url && <> <a href={note.url} target="_blank" rel="noreferrer">Open the pull request</a></>}</div>}
    </details>
  );
}
