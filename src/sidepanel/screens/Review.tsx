import { useEffect, useState } from 'react';
import { generate, type GeneratedFile } from '../../core/codegen';
import { prepareSave, saveToGitHub, type Prepared } from '../../core/save';
import { describeStep, renumber, type Draft } from '../../core/steps';
import { draftToTestCase, nextCaseId, suggestMeta, type CaseMeta } from '../../core/testcase';
import type { Priority, SuiteTag } from '../../core/types';
import { db } from '../../shared/db';
import { ReplayBox } from '../components/Replay';
import { StepRow, Thumb } from '../components/StepList';
import { useDraft } from '../hooks';
import { useApp } from '../state';

type Tab = 'document' | 'testcase' | 'code';
type Save = (d: Draft) => Promise<void>;

export function metaOf(d: Draft): CaseMeta {
  const s = suggestMeta(d);
  return d.meta ?? { title: d.title || s.title, page: d.page, feature: d.feature, priority: 'p1', suites: ['regression'], expected: s.expected, preconditions: [] };
}
const metaValid = (m: CaseMeta): boolean => !!m.title.trim() && !!m.expected.trim() && m.suites.length > 0 && !!m.page.trim() && !!m.feature.trim();

export function ReviewScreen() {
  const app = useApp();
  const [draft, save] = useDraft(app.reviewDraftId);
  const [tab, setTab] = useState<Tab>('document');

  if (!app.reviewDraftId) return <p className="muted">No recording selected.</p>;
  if (!draft) return <p className="muted"><span className="spin" /> Loading recording…</p>;

  return (
    <div className="stack">
      <button className="linkbtn" onClick={() => app.go('home')}>← Home</button>
      {draft.saved && <SavedBanner saved={draft.saved} repo={app.active?.id ?? ''} />}
      <div className="seg" role="tablist" aria-label="Review">
        {(['document', 'testcase', 'code'] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} aria-pressed={tab === t} onClick={() => setTab(t)}>
            {t === 'document' ? 'Document' : t === 'testcase' ? 'Test case' : 'Code'}
          </button>
        ))}
      </div>
      {tab === 'document' && <DocumentTab draft={draft} save={save} />}
      {tab === 'testcase' && <TestCaseTab draft={draft} save={save} next={() => setTab('code')} />}
      {tab === 'code' && <CodeTab draft={draft} save={save} back={() => setTab('testcase')} />}
    </div>
  );
}

function SavedBanner({ saved, repo }: { saved: NonNullable<Draft['saved']>; repo: string }) {
  return (
    <div className="alert ok" role="status">
      ✓ Saved as <b>{saved.id}</b>{' '}
      {saved.prUrl ? (
        <>in a pull request: <a href={saved.prUrl} target="_blank" rel="noreferrer">open PR</a></>
      ) : (
        <>to main: <a href={`https://github.com/${repo}/commit/${saved.commitSha}`} target="_blank" rel="noreferrer">commit {saved.commitSha.slice(0, 7)}</a></>
      )}
    </div>
  );
}

function DocumentTab({ draft, save }: { draft: Draft; save: Save }) {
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
      <ReplayBox draft={draft} />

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

      {!!draft.transcript?.length && (
        <section aria-label="Transcript">
          <h3>What you said while recording</h3>
          <ol className="transcript">
            {draft.transcript.map((t, i) => (
              <li key={i}>
                <span className="muted">{fmtTime(t.atMs)}{t.stepIdx ? ` · after step ${t.stepIdx}` : ''}</span>
                <div>{t.text}</div>
              </li>
            ))}
          </ol>
        </section>
      )}

      <div className="row">
        <button className="btn primary grow" onClick={exportPdf} disabled={busy || !draft.steps.length}>{busy ? <span className="spin" /> : '⬇ Export PDF'}</button>
        <button className="btn danger" onClick={async () => { if (confirm('Delete this recording and its screenshots?')) { await db.deleteDraft(draft.id); app.go('home'); } }}>Delete</button>
      </div>
    </div>
  );
}

const SUITES: SuiteTag[] = ['sanity', 'smoke', 'regression'];

function TestCaseTab({ draft, save, next }: { draft: Draft; save: Save; next: () => void }) {
  const app = useApp();
  const [meta, setMeta] = useState<CaseMeta>(() => metaOf(draft));
  // Persist edits with the draft (title also becomes the draft title shown on Home).
  useEffect(() => {
    const t = setTimeout(() => void save({ ...draft, meta, title: meta.title, page: meta.page, feature: meta.feature }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta]);

  const existingIds = app.data?.testCases.map((t) => t.id) ?? [];
  const id = draft.saved?.id ?? nextCaseId(meta.page, existingIds);
  const tc = draftToTestCase(draft, meta, id);
  const json = JSON.stringify(tc, null, 2);
  const valid = metaValid(meta);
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
      <div className="muted">ID <b>{id}</b> {draft.saved ? '(saved)' : app.active?.local ? '(local project)' : '(next free id; confirmed when saving)'}</div>
      <label className="f">Title<input value={meta.title} onChange={(e) => set('title', e.target.value)} /></label>
      <div className="row">
        <label className="f grow">Page<input value={meta.page} onChange={(e) => set('page', e.target.value)} /></label>
        <label className="f grow">Feature<input value={meta.feature} onChange={(e) => set('feature', e.target.value)} /></label>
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
      {!valid && <div className="alert warn">Add a title, page, feature, expected result and at least one suite.</div>}
      <div className="row">
        <button className="btn grow" onClick={download} disabled={!valid}>⬇ Download JSON</button>
        <button
          className="btn primary grow"
          disabled={!valid}
          onClick={async () => {
            // Save now (the debounced autosave may not have run yet), so the code matches these fields.
            await save({ ...draft, meta, title: meta.title, page: meta.page, feature: meta.feature });
            next();
          }}
        >
          Code & save →
        </button>
      </div>
    </div>
  );
}

function CodeTab({ draft, save, back }: { draft: Draft; save: Save; back: () => void }) {
  const app = useApp();
  const p = app.active!;
  const meta = metaOf(draft);
  const [prep, setPrep] = useState<Pick<Prepared, 'files' | 'warnings'> & { id: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<'commit' | 'pr' | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  // Preview = exactly what would be committed now (reads the repo's current files and next id).
  useEffect(() => {
    let alive = true;
    setErr(null);
    setPrep(null);
    (async () => {
      try {
        if (p.local || !app.gh) {
          const id = nextCaseId(meta.page, []);
          const g = generate(draft, draftToTestCase(draft, meta, id), p.baseUrl);
          if (alive) setPrep({ ...g, id });
        } else {
          const g = await prepareSave(app.gh, p, draft, meta);
          if (alive) setPrep(g);
        }
      } catch (e) {
        if (alive) setErr((e as Error).message);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.id, JSON.stringify(meta), draft.steps.length, p.id]);

  useEffect(() => {
    if (prep && !open) setOpen(prep.files.find((f) => f.kind === 'spec')?.path ?? prep.files[0]?.path ?? null);
  }, [prep, open]);

  async function doSave(mode: 'commit' | 'pr'): Promise<void> {
    if (!app.gh) return;
    setBusy(mode);
    setErr(null);
    try {
      const r = await saveToGitHub(app.gh, p, draft, meta, mode);
      await save({ ...draft, status: 'saved', saved: { ...r, at: Date.now() } });
      await app.refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (!metaValid(meta)) {
    return (
      <div className="stack">
        <div className="alert warn">Fill in the test case first (title, expected result, suites).</div>
        <button className="btn" onClick={back}>← Test case</button>
      </div>
    );
  }

  return (
    <div className="stack">
      {err && <div className="alert bad" role="alert">{err}</div>}
      {!prep && !err && <p className="muted"><span className="spin" /> Generating from the repo's current files…</p>}
      {prep && (
        <>
          <div className="muted">
            {prep.files.length} file{prep.files.length > 1 ? 's' : ''} for <b>{prep.id}</b>
            {p.local ? ' (preview: local project)' : ` → ${p.id}`}
          </div>
          {prep.warnings.map((w) => <div key={w} className="alert warn">⚠ {w}</div>)}
          <div className="list" role="tablist" aria-label="Generated files">
            {prep.files.map((f) => (
              <FileRow key={f.path} f={f} open={open === f.path} onOpen={() => setOpen(open === f.path ? null : f.path)} />
            ))}
          </div>
          {p.local || !app.gh ? (
            <div className="alert info">Local project: connect GitHub and add a project repo to save this as a test.</div>
          ) : draft.saved ? (
            <div className="muted">Already saved. Record again to add another case.</div>
          ) : (
            <div className="row">
              <button className="btn grow" onClick={() => void doSave('pr')} disabled={!!busy}>{busy === 'pr' ? <span className="spin" /> : 'Save as pull request'}</button>
              <button className="btn primary grow" onClick={() => void doSave('commit')} disabled={!!busy}>{busy === 'commit' ? <span className="spin" /> : 'Save to main'}</button>
            </div>
          )}
          <div className="muted">One commit with all files. A pull request lets someone review the code before it joins the suite.</div>
        </>
      )}
    </div>
  );
}

function FileRow({ f, open, onOpen }: { f: GeneratedFile; open: boolean; onOpen: () => void }) {
  return (
    <div>
      <div className="li click" role="tab" aria-selected={open} tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === 'Enter' && onOpen()}>
        <div className="t">
          <b>{f.path}</b>
          <small>{f.kind === 'spec' ? 'Playwright test' : f.kind === 'locators' ? 'page locators' : f.kind === 'data' ? 'test data' : 'test case'}</small>
        </div>
        <span className={`pill ${f.isNew ? 'ok' : 'brand'}`}>{f.isNew ? 'new' : 'updated'}</span>
      </div>
      {open && <pre className="json codeview" aria-label={`Contents of ${f.path}`}>{f.content}</pre>}
    </div>
  );
}

const fmtTime = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

const fileSafe = (s: string): string => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'recording';
