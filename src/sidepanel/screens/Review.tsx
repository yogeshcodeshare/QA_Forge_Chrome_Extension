import { useEffect, useMemo, useState } from 'react';
import { describeStep, renumber, type Draft } from '../../core/steps';
import { draftToTestCase, nextCaseId, suggestMeta, type CaseMeta } from '../../core/testcase';
import type { Priority, SuiteTag } from '../../core/types';
import { db } from '../../shared/db';
import { StepRow, Thumb } from '../components/StepList';
import { useDraft } from '../hooks';
import { useApp } from '../state';

type Tab = 'document' | 'testcase';

export function ReviewScreen() {
  const app = useApp();
  const [draft, save] = useDraft(app.reviewDraftId);
  const [tab, setTab] = useState<Tab>('document');

  if (!app.reviewDraftId) return <p className="muted">No recording selected.</p>;
  if (!draft) return <p className="muted"><span className="spin" /> Loading recording…</p>;

  return (
    <div className="stack">
      <button className="linkbtn" onClick={() => app.go('home')}>← Home</button>
      <div className="seg" role="tablist" aria-label="Review">
        <button role="tab" aria-selected={tab === 'document'} aria-pressed={tab === 'document'} onClick={() => setTab('document')}>Document</button>
        <button role="tab" aria-selected={tab === 'testcase'} aria-pressed={tab === 'testcase'} onClick={() => setTab('testcase')}>Test case</button>
        <button role="tab" disabled title="Generated Playwright code arrives in M4">Code</button>
      </div>
      {tab === 'document' ? <DocumentTab draft={draft} save={save} /> : <TestCaseTab draft={draft} save={save} />}
    </div>
  );
}

function DocumentTab({ draft, save }: { draft: Draft; save: (d: Draft) => Promise<void> }) {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState(draft.title || suggestMeta(draft).title);

  async function exportPdf(): Promise<void> {
    setBusy(true);
    try {
      const shots: Record<string, string> = {};
      for (const s of draft.steps) if (s.screenshotId) shots[s.screenshotId] = (await db.getShot(s.screenshotId))?.dataUrl ?? '';
      for (const k of Object.keys(shots)) if (!shots[k]) delete shots[k];
      const { buildStepDocPdf } = await import('../../core/pdf'); // jsPDF loads only when needed
      const pdf = buildStepDocPdf({ draft, title, projectName: app.active?.name ?? '', shots, author: app.user?.login });
      pdf.save(`${fileSafe(title || 'recording')}.pdf`);
    } finally {
      setBusy(false);
    }
  }

  async function removeStep(id: string): Promise<void> {
    const step = draft.steps.find((s) => s.id === id);
    if (step?.screenshotId) await db.deleteShot(step.screenshotId);
    await save({ ...draft, steps: renumber(draft.steps.filter((s) => s.id !== id)) });
  }

  return (
    <div className="stack">
      <label className="f">
        Document title
        <input value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => void save({ ...draft, title })} />
      </label>
      <div className="muted">{draft.steps.length} steps · {draft.page} → {draft.feature} · {new Date(draft.createdAt).toLocaleString()}</div>

      <ol className="doc">
        {draft.steps.map((s) => (
          <li key={s.id} data-testid="doc-step">
            <div className="row">
              <span className="num">{s.idx}</span>
              <b className="grow">{describeStep(s)}</b>
              <button className="btn sm" onClick={() => void removeStep(s.id)} aria-label={`Delete step ${s.idx}`}>✕</button>
            </div>
            {s.note && <div className="note">🎙 {s.note}</div>}
            <Thumb id={s.screenshotId} big />
          </li>
        ))}
      </ol>

      <div className="row">
        <button className="btn primary grow" onClick={exportPdf} disabled={busy || !draft.steps.length}>{busy ? <span className="spin" /> : '⬇ Export PDF'}</button>
        <button className="btn danger" onClick={async () => { if (confirm('Delete this recording and its screenshots?')) { await db.deleteDraft(draft.id); app.go('home'); } }}>Delete</button>
      </div>
    </div>
  );
}

const SUITES: SuiteTag[] = ['sanity', 'smoke', 'regression'];

function TestCaseTab({ draft, save }: { draft: Draft; save: (d: Draft) => Promise<void> }) {
  const app = useApp();
  const suggested = useMemo(() => suggestMeta(draft), [draft]);
  const [meta, setMeta] = useState<CaseMeta>({
    title: draft.title || suggested.title,
    page: draft.page,
    feature: draft.feature,
    priority: 'p1',
    suites: ['regression'],
    expected: suggested.expected,
    preconditions: [],
  });
  useEffect(() => setMeta((m) => ({ ...m, page: draft.page, feature: draft.feature })), [draft.page, draft.feature]);

  const existingIds = app.data?.testCases.map((t) => t.id) ?? [];
  const id = nextCaseId(meta.page, existingIds);
  const tc = draftToTestCase(draft, meta, id);
  const json = JSON.stringify(tc, null, 2);
  const valid = !!meta.title.trim() && !!meta.expected.trim() && meta.suites.length > 0;
  const set = <K extends keyof CaseMeta>(k: K, v: CaseMeta[K]): void => setMeta((m) => ({ ...m, [k]: v }));

  function download(): void {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([json + '\n'], { type: 'application/json' }));
    a.download = `${id}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="stack">
      <div className="muted">ID <b>{id}</b> {app.active?.local ? '(local project)' : '(next free id in the repo)'}</div>
      <label className="f">Title<input value={meta.title} onChange={(e) => set('title', e.target.value)} onBlur={() => void save({ ...draft, title: meta.title })} /></label>
      <div className="row">
        <label className="f grow">Page<input value={meta.page} onChange={(e) => { set('page', e.target.value); void save({ ...draft, page: e.target.value }); }} /></label>
        <label className="f grow">Feature<input value={meta.feature} onChange={(e) => { set('feature', e.target.value); void save({ ...draft, feature: e.target.value }); }} /></label>
        <label className="f">Priority
          <select value={meta.priority} onChange={(e) => set('priority', e.target.value as Priority)}>
            <option>p0</option><option>p1</option><option>p2</option>
          </select>
        </label>
      </div>
      <fieldset className="row" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="muted" style={{ padding: 0 }}>Suites</legend>
        {SUITES.map((s) => (
          <label key={s} className="chk">
            <input type="checkbox" checked={meta.suites.includes(s)} onChange={(e) => set('suites', e.target.checked ? [...meta.suites, s] : meta.suites.filter((x) => x !== s))} />
            {s}
          </label>
        ))}
      </fieldset>
      <label className="f">Preconditions (one per line)
        <textarea rows={2} value={meta.preconditions.join('\n')} onChange={(e) => set('preconditions', e.target.value.split('\n').map((x) => x.trim()).filter(Boolean))} />
      </label>
      <label className="f">Expected result<textarea rows={2} value={meta.expected} onChange={(e) => set('expected', e.target.value)} /></label>

      <h3>Steps</h3>
      <div className="list">{draft.steps.map((s) => <StepRow key={s.id} s={s} />)}</div>

      <h3>Test case JSON</h3>
      <pre className="json" aria-label="Test case JSON">{json}</pre>
      {!valid && <div className="alert warn">Add a title, an expected result and at least one suite.</div>}
      <div className="row">
        <button className="btn grow" onClick={download} disabled={!valid}>⬇ Download JSON</button>
        <button className="btn primary grow" disabled title="Save to GitHub + Playwright code generation arrive in M4">Save to GitHub (M4)</button>
      </div>
    </div>
  );
}

const fileSafe = (s: string): string => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'recording';
