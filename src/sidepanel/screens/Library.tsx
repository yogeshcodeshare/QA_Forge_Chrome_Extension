import { useMemo, useState } from 'react';
import { filterCases, groupCases, type GroupBy } from '../../core/library';
import type { Priority, TestCase } from '../../core/types';
import { useApp } from '../state';

const PRIORITIES: Priority[] = ['p0', 'p1', 'p2'];

export function LibraryScreen() {
  const app = useApp();
  const d = app.data;
  const [by, setBy] = useState<GroupBy>('page');
  const [text, setText] = useState('');
  const [prio, setPrio] = useState<Priority[]>([]);
  const [auto, setAuto] = useState<'all' | 'automated' | 'manual'>('all');
  const [open, setOpen] = useState<TestCase | null>(null);

  const groups = useMemo(() => {
    if (!d) return [];
    return groupCases(filterCases(d.testCases, { text, priorities: prio, automation: auto }), by, d.suites);
  }, [d, by, text, prio, auto]);

  if (!d) return <p className="muted"><span className="spin" /> Loading…</p>;
  if (open) return <CaseDetail tc={open} onBack={() => setOpen(null)} repo={app.active!.id} />;

  // A case can sit in several suites, so count unique ids, not rows.
  const shown = new Set(groups.flatMap((g) => g.cases.map((c) => c.id))).size;

  return (
    <div className="stack">
      <div className="seg" role="group" aria-label="Group by">
        {(['page', 'feature', 'suite'] as GroupBy[]).map((g) => (
          <button key={g} aria-pressed={by === g} onClick={() => setBy(g)}>By {g}</button>
        ))}
      </div>
      <input className="in" placeholder="Search id, title, page, feature…" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search test cases" />
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {PRIORITIES.map((p) => (
          <button key={p} className={`pill ${prio.includes(p) ? 'brand' : ''}`} style={{ border: 0, cursor: 'pointer' }} aria-pressed={prio.includes(p)}
            onClick={() => setPrio(prio.includes(p) ? prio.filter((x) => x !== p) : [...prio, p])}>
            {p}
          </button>
        ))}
        <select className="in" style={{ width: 'auto', marginTop: 0, marginLeft: 'auto' }} value={auto} onChange={(e) => setAuto(e.target.value as typeof auto)} aria-label="Automation filter">
          <option value="all">All</option>
          <option value="automated">Automated</option>
          <option value="manual">Manual</option>
        </select>
      </div>
      <div className="muted">{shown} of {d.testCases.length} cases</div>

      {groups.map((g) => (
        <section key={g.key}>
          <h3>{g.key} ({g.cases.length})</h3>
          <div className="list">
            {g.cases.map((tc) => (
              <div key={`${g.key}-${tc.id}`} className="li click" role="button" tabIndex={0} onClick={() => setOpen(tc)} onKeyDown={(e) => e.key === 'Enter' && setOpen(tc)}>
                <div className="t">
                  <b>{tc.id} {tc.title}</b>
                  <small>{by === 'page' ? tc.feature : tc.page} · {tc.priority}</small>
                </div>
                {tc.automation === 'automated' ? (
                  <span className="pill ok">auto</span>
                ) : (
                  <span className="pill warn">{tc.automation}</span>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
      {groups.length === 0 && <p className="muted">No cases match.</p>}
      <div className="muted">Saving suites and running them arrive in M5.</div>
    </div>
  );
}

function CaseDetail({ tc, onBack, repo }: { tc: TestCase; onBack: () => void; repo: string }) {
  return (
    <div className="stack">
      <button className="linkbtn" onClick={onBack}>← Back to library</button>
      <h2>{tc.id} · {tc.title}</h2>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <span className="pill">{tc.page}</span>
        <span className="pill">{tc.feature}</span>
        <span className="pill">{tc.priority}</span>
        {tc.suites.map((s) => <span key={s} className="pill brand">{s}</span>)}
        <span className={`pill ${tc.automation === 'automated' ? 'ok' : 'warn'}`}>{tc.automation}</span>
      </div>
      <dl className="detail">
        {tc.preconditions?.length ? (<><dt>Preconditions</dt><dd><ul>{tc.preconditions.map((p) => <li key={p}>{p}</li>)}</ul></dd></>) : null}
        <dt>Steps</dt>
        <dd><ol>{tc.steps.map((s, i) => <li key={i}>{s}</li>)}</ol></dd>
        <dt>Expected</dt>
        <dd>{tc.expected}</dd>
        {tc.notes && (<><dt>Notes</dt><dd>{tc.notes}</dd></>)}
        {tc.spec && (<><dt>Playwright test</dt><dd><a href={`https://github.com/${repo}/blob/HEAD/${tc.spec}`} target="_blank" rel="noreferrer">{tc.spec}</a></dd></>)}
        {tc.path && (<><dt>Test case file</dt><dd><a href={`https://github.com/${repo}/blob/HEAD/${tc.path}`} target="_blank" rel="noreferrer">{tc.path}</a></dd></>)}
      </dl>
    </div>
  );
}
