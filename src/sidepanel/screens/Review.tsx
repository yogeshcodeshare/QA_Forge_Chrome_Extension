import { aiReady as hasAi } from '../../ai/providers';
import { RiskPicker } from '../components/RiskPicker';
import { suggestRisk } from '../../core/risk';
import { pickAi } from '../../ai/choose';
import { Fragment, useEffect, useRef, useState } from 'react';
import { generate, type GeneratedFile } from '../../core/codegen';
import { environmentsOf } from '../../core/environments';
import { overviewOf, stepTexts } from '../../core/narration';
import { prepareSave, saveToGitHub, type Prepared } from '../../core/save';
import { describeStep, renumber, type Draft } from '../../core/steps';
import { defaultMeta, draftToTestCase, nextCaseId, suggestMeta, type CaseMeta } from '../../core/testcase';
import type { Priority, SuiteTag } from '../../core/types';
import { db } from '../../shared/db';
import { FeatureFlow } from '../components/FeatureFlow';
import { ReplayBox } from '../components/Replay';
import { Thumb } from '../components/StepList';
import { useDraft } from '../hooks';
import { useApp } from '../state';

type Tab = 'document' | 'testcase' | 'code';
type Save = (d: Draft) => Promise<void>;

/** Form values: what the tester saved, on top of defaults taken from the recording. */
export function metaOf(d: Draft): CaseMeta {
  const base = defaultMeta(d);
  return { ...base, ...(d.meta ?? {}), title: d.meta?.title ?? (d.title || base.title) };
}
const metaValid = (m: CaseMeta): boolean => !!m.title.trim() && !!m.expected.trim() && m.suites.length > 0 && !!m.page.trim() && !!m.feature.trim();

export function ReviewScreen() {
  const app = useApp();
  const [draft, save] = useDraft(app.reviewDraftId);
  const [tab, setTab] = useState<Tab>('document');

  if (!app.reviewDraftId) return <p className="muted">No recording selected.</p>;
  if (!draft) return <p className="muted"><span className="spin" /> Loading recording…</p>;
  const feature = draft.mode === 'feature';
  const confirmed = !!draft.meta || !!draft.saved;
  const steps: { key: Tab; label: string }[] = [
    { key: 'document', label: '1 · Is this right?' },
    { key: 'testcase', label: feature ? '2 · Test cases (AI) & save' : '2 · Test case' },
    ...(feature ? [] : [{ key: 'code' as Tab, label: '3 · Code & save' }]),
  ];

  return (
    <div className="stack">
      <button className="linkbtn" onClick={() => app.go('home')}>← Home</button>
      {draft.saved && <SavedBanner saved={draft.saved} repo={app.active?.id ?? ''} />}
      <span className="pill brand" style={{ alignSelf: 'flex-start' }}>{feature ? 'Whole feature' : 'One test case'}</span>
      <nav className="wizard" role="tablist" aria-label="Review steps">
        {steps.map((st, i) => (
          <button
            key={st.key}
            role="tab"
            aria-selected={tab === st.key}
            aria-current={tab === st.key ? 'step' : undefined}
            className={i === 0 && confirmed && tab !== 'document' ? 'done' : ''}
            onClick={() => setTab(st.key)}
          >
            {st.label}
          </button>
        ))}
      </nav>
      {tab === 'document' && (
        <>
          <DocumentTab draft={draft} save={save} />
          <div className="box stack" aria-label="Confirm recording">
            <b>Is everything right?</b>
            <div className="muted">Check each step, its screenshot and what you said. Delete wrong steps; record again if something is missing.</div>
            <div className="row">
              <button className="btn grow" onClick={() => app.go('record')}>Record again</button>
              <button className="btn primary grow" onClick={() => setTab('testcase')} disabled={!draft.steps.length}>
                ✓ Looks right: {feature ? 'next' : 'fill the test case'}
              </button>
            </div>
          </div>
        </>
      )}
      {tab === 'testcase' && (feature ? <FeatureFlow draft={draft} save={save} /> : <TestCaseTab draft={draft} save={save} next={() => setTab('code')} />)}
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
  const [aiReady, setAiReady] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiErr, setAiErr] = useState('');
  useEffect(() => void pickAi().then((c) => setAiReady(hasAi(c))), []);
  const ov = overviewOf(draft);
  const said = stepTexts(draft);

  async function writeUp(): Promise<void> {
    setAiBusy(true);
    setAiErr('');
    try {
      const cfg = await pickAi();
      if (!cfg || !hasAi(cfg)) throw new Error('Set up an AI in Settings → AI first.');
      const { aiWriteUp } = await import('../../ai/writeup');
      await save({ ...draft, writeUp: await aiWriteUp(cfg, draft) });
    } catch (e) {
      setAiErr((e as Error).message);
    } finally {
      setAiBusy(false);
    }
  }

  async function loadShots(): Promise<Record<string, string>> {
    const shots: Record<string, string> = {};
    for (const s of draft.steps) if (s.screenshotId) shots[s.screenshotId] = (await db.getShot(s.screenshotId))?.dataUrl ?? '';
    for (const k of Object.keys(shots)) if (!shots[k]) delete shots[k];
    return shots;
  }

  async function exportPdf(): Promise<void> {
    setBusy(true);
    try {
      const shots = await loadShots();
      const { buildStepDocPdf } = await import('../../core/pdf'); // jsPDF loads only when needed
      await (await import('../../core/pdfFonts')).loadPdfFonts([title, app.active?.name ?? '', JSON.stringify(draft.steps)]); // Phase 3.2: any language
      const pdf = buildStepDocPdf({ draft, title, projectName: app.active?.name ?? '', shots, author: app.user?.login });
      pdf.save(`${fileSafe(title || 'recording')}.pdf`);
    } finally {
      setBusy(false);
    }
  }

  /** Plan 1J: the same document as a Word file. */
  async function exportDocx(): Promise<void> {
    setBusy(true);
    try {
      const shots = await loadShots();
      const { buildStepDocDocx } = await import('../../core/docx');
      const bytes = buildStepDocDocx({ draft, title, projectName: app.active?.name ?? '', shots, author: app.user?.login });
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${fileSafe(title || 'recording')}.docx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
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
      <ReplayBox draft={draft} onFix={save} />

      <section className="box stack" aria-label="Summary">
        <div className="row">
          <b className="grow">Summary</b>
          {draft.writeUp && <span className="pill brand">written by AI</span>}
        </div>
        <div>{ov.summary}</div>
        <b>Expected result</b>
        <div>{ov.conclusion}</div>
        {aiReady ? (
          <div className="row">
            <button className="btn sm" onClick={() => void writeUp()} disabled={aiBusy || !draft.steps.length}>
              {aiBusy ? <><span className="spin" /> Writing…</> : draft.writeUp ? '✨ Rewrite with AI' : '✨ Write it up with AI'}
            </button>
            {draft.writeUp && <button className="btn sm" onClick={() => void save({ ...draft, writeUp: undefined })}>Use my words</button>}
            <span className="muted grow">Sends the step texts and what you said (emails/phones masked), no screenshots.</span>
          </div>
        ) : (
          <div className="muted">Tip: with an AI key (Settings → AI) QA Forge can write this summary and each step's meaning in clear words.</div>
        )}
        {aiErr && <div className="alert bad" role="alert">{aiErr}</div>}
      </section>

      <ol className="doc">
        {draft.steps.map((s) => (
          <li key={s.id} data-testid="doc-step">
            <div className="row">
              <span className="num">{s.idx}</span>
              <b className="grow">{describeStep(s)}</b>
              <button className="btn sm" onClick={() => void removeStep(s.id)} aria-label={`Delete step ${s.idx}`}>✕</button>
            </div>
            {said.get(s.id) && <div className="note">🗣 {said.get(s.id)}</div>}
            <Thumb id={s.screenshotId} big />
          </li>
        ))}
      </ol>

      {ov.said.length > 0 && (
        <section aria-label="Transcript">
          <h3>What you explained</h3>
          {ov.said.map((p, i) => <p key={i} style={{ margin: '0 0 8px' }}>{p}</p>)}
        </section>
      )}

      <div className="row">
        <button className="btn primary grow" onClick={exportPdf} disabled={busy || !draft.steps.length}>{busy ? <span className="spin" /> : '⬇ Export PDF'}</button>
        <button className="btn" onClick={exportDocx} disabled={busy || !draft.steps.length} title="The same document as a Word file">⬇ Word</button>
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
  // Phase 2.6: an edit made just before leaving this tab is saved too (it used to be lost with the timer).
  const pending = useRef<Draft | null>(null);
  useEffect(() => {
    const d = { ...draft, meta, title: meta.title, page: meta.page, feature: meta.feature };
    pending.current = d;
    const t = setTimeout(() => {
      pending.current = null;
      void save(d);
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta]);
  useEffect(
    () => () => {
      if (pending.current) void save(pending.current);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const existingIds = app.data?.testCases.map((t) => t.id) ?? [];
  const id = draft.saved?.id ?? nextCaseId(meta.page, existingIds, meta.feature);
  const tc = draftToTestCase(draft, meta, id);
  const json = JSON.stringify(tc, null, 2);
  const valid = metaValid(meta);
  const set = <K extends keyof CaseMeta>(k: K, v: CaseMeta[K]): void => setMeta((m) => ({ ...m, [k]: v }));
  const [more, setMore] = useState(false);
  const data = Object.entries(meta.testData);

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
      {tc.login && (
        <div className="alert info" role="note" aria-label="Signs in">
          🔑 This recording signs in. The test leaves the sign-in steps out and starts signed in with the project's test account (tag <code>@auth</code>; GitHub secrets <code>TEST_USER_EMAIL</code> / <code>TEST_USER_PASSWORD</code>). The e-mail you typed is not saved; passwords never are.
        </div>
      )}
      <label className="f">Test case title<input value={meta.title} onChange={(e) => set('title', e.target.value)} /></label>
      <label className="f">Test scenario<input value={meta.scenario} onChange={(e) => set('scenario', e.target.value)} placeholder="What this test proves, in one line" /></label>
      <label className="f">Description<textarea rows={2} value={meta.description} onChange={(e) => set('description', e.target.value)} placeholder="Purpose and context" /></label>
      <label className="f">Priority
        <select value={meta.priority} onChange={(e) => set('priority', e.target.value as Priority)}>
          <option value="p0">p0 · critical</option>
          <option value="p1">p1 · high</option>
          <option value="p2">p2 · normal</option>
        </select>
      </label>
      <RiskPicker value={tc.risk ?? 'none'} by={tc.riskBy} suggested={suggestRisk({ title: meta.title, steps: tc.steps, expected: meta.expected })?.risk} why={suggestRisk({ title: meta.title, steps: tc.steps, expected: meta.expected })?.why} onChange={(r) => set('risk', r)} />
      <label className="f">Test steps (one per line)
        <textarea rows={Math.min(12, Math.max(4, meta.steps.length + 1))} value={meta.steps.join('\n')} onChange={(e) => set('steps', e.target.value.split('\n'))} />
      </label>
      <div className="f">
        <span>Test data</span>
        {data.length === 0 && <div className="muted">No typed values or choices in this recording.</div>}
        {data.length > 0 && (
          <div className="kv" style={{ marginTop: 4 }}>
            {data.map(([k, v]) => (
              <Fragment key={k}>
                <code title="Key used by the generated test">{k}</code>
                <input aria-label={`Test data ${k}`} value={v} onChange={(e) => set('testData', { ...meta.testData, [k]: e.target.value })} />
                <span />
              </Fragment>
            ))}
          </div>
        )}
        <div className="muted">Edited values are the ones the generated test uses. Passwords come from .env / CI secrets, never from here.</div>
      </div>
      <label className="f">Expected result<textarea rows={2} value={meta.expected} onChange={(e) => set('expected', e.target.value)} /></label>

      <button className="linkbtn" onClick={() => setMore(!more)} aria-expanded={more}>{more ? '▾' : '▸'} Page, feature, suites, preconditions</button>
      {more && (
        <div className="box stack">
          <div className="row">
            <label className="f grow">Page<input value={meta.page} onChange={(e) => set('page', e.target.value)} /></label>
            <label className="f grow">Feature<input value={meta.feature} onChange={(e) => set('feature', e.target.value)} /></label>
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
        </div>
      )}

      <h3>Test case</h3>
      <table className="casetable" aria-label="Test case summary">
        <tbody>
          <tr><th>Test case title</th><td>{tc.title}</td></tr>
          <tr><th>Test scenario</th><td>{tc.scenario ?? '—'}</td></tr>
          <tr><th>Description</th><td>{tc.description ?? '—'}</td></tr>
          <tr><th>Priority</th><td>{tc.priority}</td></tr>
          <tr><th>Test steps</th><td>{tc.steps.map((x, i) => `${i + 1}. ${x}`).join('\n')}</td></tr>
          <tr><th>Test data</th><td>{tc.testData ? Object.entries(tc.testData).map(([k, v]) => `${k}: ${v}`).join('\n') : '—'}</td></tr>
          <tr><th>Expected result</th><td>{tc.expected}</td></tr>
        </tbody>
      </table>
      <details>
        <summary className="muted">Test case JSON</summary>
        <pre className="json" aria-label="Test case JSON">{json}</pre>
      </details>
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
          const id = nextCaseId(meta.page, [], meta.feature);
          const g = generate(draft, draftToTestCase(draft, meta, id), [p.baseUrl, ...environmentsOf(app.data?.manifest ?? null, p.baseUrl).map((e) => e.baseUrl)]);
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
          <small>{f.kind === 'spec' ? 'Playwright test' : f.kind === 'locators' ? 'page locators' : f.kind === 'data' ? 'test data' : f.kind === 'schema' ? 'test-case format (new fields)' : 'test case'}</small>
        </div>
        <span className={`pill ${f.isNew ? 'ok' : 'brand'}`}>{f.isNew ? 'new' : 'updated'}</span>
      </div>
      {open && <pre className="json codeview" aria-label={`Contents of ${f.path}`}>{f.content}</pre>}
    </div>
  );
}

const fileSafe = (s: string): string => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'recording';
