import { useCallback, useEffect, useRef, useState } from 'react';
import { emptyAiState, featureImages, propose, research, sendPreview, understand, type AiState, type ProposedCase } from '../../ai/feature';
import { PROVIDERS, type AiConfig } from '../../ai/providers';
import { saveFeature } from '../../ai/saveFeature';
import type { Draft } from '../../core/steps';
import { db } from '../../shared/db';
import { storage } from '../../shared/storage';
import { useApp } from '../state';

type Save = (d: Draft) => Promise<void>;
type Cfg = AiConfig & { allowImages: boolean; saveFeatureDocs: boolean };

/**
 * Whole-feature flow (AI): preview what is sent → "Here's what I understood" + questions →
 * suggested extra checks (web research) → proposed test cases → approve / edit / delete / improve →
 * save (optionally with the feature document).
 */
export function FeatureFlow({ draft, save }: { draft: Draft; save: Save }) {
  const app = useApp();
  const [cfg, setCfg] = useState<Cfg | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [withImages, setWithImages] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  // The screen updates instantly from local state; every change is then saved with the draft.
  // (Saving first and re-rendering from storage lost fast keystrokes and checkbox clicks.)
  const [ai, setAiState] = useState<AiState>(() => draft.ai ?? emptyAiState());
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => {
    void storage.getAi().then((c) => {
      setCfg(c && c.key ? c : null);
      setWithImages(!!c?.allowImages);
    });
  }, []);

  const setAi = useCallback(
    (patch: Partial<AiState> | ((prev: AiState) => Partial<AiState>)): Promise<void> =>
      new Promise((resolve) => {
        setAiState((prev) => {
          const next = { ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) };
          void save({ ...draftRef.current, ai: next }).then(resolve);
          return next;
        });
      }),
    [save],
  );

  async function shots(): Promise<string[]> {
    const urls: string[] = [];
    for (const s of draft.steps) if (s.screenshotId) {
      const u = (await db.getShot(s.screenshotId))?.dataUrl;
      if (u) urls.push(u);
    }
    return urls;
  }

  async function run(label: string, fn: () => Promise<void>): Promise<void> {
    setBusy(label);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (cfg === undefined) return <p className="muted"><span className="spin" /> Loading…</p>;
  if (!cfg) {
    return (
      <div className="box stack">
        <b>Connect an AI first</b>
        <div className="muted">Whole-feature recordings are turned into test cases by an AI you choose (Gemini and Groq have free tiers). Add your API key in Settings → AI.</div>
        <button className="btn primary" onClick={() => app.go('settings')}>Open Settings → AI</button>
      </div>
    );
  }
  const info = PROVIDERS[cfg.provider];
  const imgs = info.images && withImages;
  const preview = sendPreview(draft, imgs ? Math.min(6, draft.steps.filter((s) => s.screenshotId).length) : 0);

  return (
    <div className="stack" aria-label="AI feature flow">
      <div className="row">
        <span className="pill brand">AI: {info.name}</span>
        <span className="muted grow">{cfg.model}</span>
      </div>
      <AiSteps ai={ai} />
      {err && <div className="alert bad" role="alert">{err}</div>}

      {/* 1. Understand */}
      {!ai.understanding && (
        <div className="box stack">
          <b>Step 1: let the AI understand this feature</b>
          <div>Press <b>Send to AI</b>. The AI reads your steps, what you said, and what QA Forge saw on each page (links, images, products), then tells you what it understood and asks you questions. Nothing is saved yet.</div>
          <div className="muted">Emails and phone numbers are masked; passwords are never recorded. Open "What will be sent" to see exactly what goes to {info.name}.</div>
          {info.images && (
            <label className="chk"><input type="checkbox" checked={withImages} onChange={(e) => { setWithImages(e.target.checked); void storage.patchAi({ allowImages: e.target.checked }); }} /> Also send up to 6 screenshots (lets the AI see banners and images)</label>
          )}
          <button className="linkbtn" onClick={() => setShowPreview(!showPreview)} aria-expanded={showPreview}>{showPreview ? '▾' : '▸'} What will be sent (~{preview.tokens.toLocaleString()} tokens)</button>
          {showPreview && <pre className="json" aria-label="What will be sent">{preview.text}</pre>}
          <button className="btn primary" disabled={!!busy} onClick={() => void run('Understanding the feature…', async () => {
            const u = await understand(cfg, draft, imgs ? featureImages(await shots()) : []);
            await setAi({ stage: 'understood', understanding: u, provider: info.name });
          })}>
            {busy ? <><span className="spin" /> {busy}</> : 'Send to AI →'}
          </button>
        </div>
      )}

      {ai.understanding && (
        <section className="box stack" aria-label="What the AI understood">
          <b>Here's what I understood</b>
          <p style={{ margin: 0 }}>{ai.understanding.summary}</p>
          <h3>Rules</h3>
          <ul className="rules">
            {ai.understanding.rules.map((r) => (
              <li key={r.id}><b>{r.id}</b> {r.text}{r.quote && <div className="muted">“{r.quote}”</div>}</li>
            ))}
          </ul>
          {ai.understanding.questions.length > 0 && (
            <>
              <h3>Questions for you</h3>
              {ai.understanding.questions.map((q) => (
                <label key={q.id} className="f">
                  <span><b>{q.id}</b> {q.text}</span>
                  {q.why && <span className="muted"> ({q.why})</span>}
                  <textarea rows={2} aria-label={`Answer ${q.id}`} value={ai.answers[q.id] ?? ''} onChange={(e) => { const v = e.target.value; void setAi((p) => ({ answers: { ...p.answers, [q.id]: v } })); }} />
                </label>
              ))}
            </>
          )}
          <button className="linkbtn" onClick={() => void setAi({ ...emptyAiState() })}>↺ Start over</button>
        </section>
      )}

      {/* 2. Extra checks (web research) */}
      {ai.understanding && !ai.proposal && (
        <div className="box stack" aria-label="Suggested extra checks">
          <b>Extra checks</b>
          {!ai.checks ? (
            <>
              <div className="muted">{info.webSearch ? `${info.name} searches the web for what QA teams usually verify for this kind of feature.` : `${info.name} suggests common checks from what it knows (it can't search the web).`}</div>
              <button className="btn" disabled={!!busy} onClick={() => void run('Looking for extra checks…', async () => {
                const r = await research(cfg, draft, ai.understanding!);
                await setAi({ stage: 'researched', checks: r.checks, checkSources: r.sources, chosenChecks: [] });
              })}>{busy === 'Looking for extra checks…' ? <><span className="spin" /> {busy}</> : 'Suggest extra checks'}</button>
            </>
          ) : (
            <>
              {ai.checks.map((c) => (
                <label key={c.id} className="chk" style={{ alignItems: 'flex-start' }}>
                  <input type="checkbox" checked={ai.chosenChecks.includes(c.id)} onChange={(e) => { const on = e.target.checked; void setAi((p) => ({ chosenChecks: on ? [...p.chosenChecks, c.id] : p.chosenChecks.filter((x) => x !== c.id) })); }} />
                  <span><b>{c.title}</b><br /><span className="muted">{c.why}</span></span>
                </label>
              ))}
              {!!ai.checkSources?.length && (
                <details><summary className="muted">Sources</summary><ul>{ai.checkSources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.title || s.url}</a></li>)}</ul></details>
              )}
            </>
          )}
          <button className="btn primary" disabled={!!busy} onClick={() => void run('Writing test cases…', async () => {
            const p = await propose(cfg, draft, ai, imgs ? featureImages(await shots()) : []);
            await setAi({ stage: 'proposed', proposal: p, decisions: {} });
          })}>{busy === 'Writing test cases…' ? <><span className="spin" /> {busy}</> : 'Write test cases'}</button>
        </div>
      )}

      {/* 3. Proposal: approve / edit / delete / improve */}
      {ai.proposal && <Proposal draft={draft} ai={ai} setAi={setAi} cfg={cfg} busy={busy} run={run} />}
    </div>
  );
}

function Proposal({ draft, ai, setAi, cfg, busy, run }: { draft: Draft; ai: AiState; setAi: (p: Partial<AiState> | ((prev: AiState) => Partial<AiState>)) => Promise<void>; cfg: Cfg; busy: string | null; run: (l: string, f: () => Promise<void>) => Promise<void> }) {
  const app = useApp();
  const [feedback, setFeedback] = useState('');
  const [saveDoc, setSaveDoc] = useState(cfg.saveFeatureDocs);
  const [result, setResult] = useState<{ ids: string[]; commitSha: string; prUrl?: string } | null>(null);
  const proposal = ai.proposal!;
  const approved = proposal.filter((_, i) => ai.decisions[i] === 'approved');
  const pending = proposal.filter((_, i) => !ai.decisions[i]).length;

  const update = (i: number, patch: Partial<ProposedCase>): Promise<void> => setAi((p) => ({ proposal: (p.proposal ?? []).map((c, j) => (j === i ? { ...c, ...patch } : c)) }));
  const decide = (i: number, v: 'approved' | 'deleted' | undefined): Promise<void> => setAi((p) => ({ decisions: { ...p.decisions, [i]: v } }));

  async function doSave(mode: 'commit' | 'pr'): Promise<void> {
    await run('Saving to GitHub…', async () => {
      if (!app.gh || !app.active) throw new Error('Connect GitHub and choose a project to save.');
      await storage.patchAi({ saveFeatureDocs: saveDoc });
      const shots: Record<string, string> = {};
      let pdfBase64: string | undefined;
      if (saveDoc) {
        for (const s of draft.steps) if (s.screenshotId) {
          const u = (await db.getShot(s.screenshotId))?.dataUrl;
          if (u) shots[s.screenshotId] = u;
        }
        const { buildStepDocPdf } = await import('../../core/pdf');
        const pdf = buildStepDocPdf({ draft, title: `${draft.feature} (${draft.page} page)`, projectName: app.active.name, shots, author: app.user?.login });
        pdfBase64 = pdf.output('datauristring').replace(/^data:[^,]+,/, '');
      }
      const r = await saveFeature(app.gh, app.active, { draft: { ...draft, ai }, approved, saveDoc, shots, pdfBase64 }, mode);
      setResult(r);
      await setAi({ stage: 'saved' });
      await app.refresh();
    });
  }

  return (
    <section className="stack" aria-label="Proposed test cases">
      <div className="row">
        <b className="grow">Proposed test cases ({proposal.length})</b>
        <button className="btn sm" onClick={() => void setAi({ decisions: Object.fromEntries(proposal.map((_, i) => [i, ai.decisions[i] === 'deleted' ? 'deleted' : 'approved'])) })}>Approve all</button>
      </div>
      {proposal.map((c, i) => {
        const d = ai.decisions[i];
        return (
          <article key={i} className={`box stack proposal ${d ?? ''}`} aria-label={`Proposed case ${i + 1}`}>
            <div className="row">
              <span className={`pill ${c.automation === 'manual' ? 'warn' : 'brand'}`}>{c.automation}</span>
              <span className="pill">{c.priority}</span>
              <span className="muted grow">{c.covers.join(', ')}</span>
              {d === 'approved' && <span className="pill ok">approved</span>}
              {d === 'deleted' && <span className="pill bad">deleted</span>}
            </div>
            <label className="f">Test case title<input value={c.title} onChange={(e) => void update(i, { title: e.target.value })} disabled={d === 'deleted'} /></label>
            <label className="f">Test scenario<input value={c.scenario} onChange={(e) => void update(i, { scenario: e.target.value })} disabled={d === 'deleted'} /></label>
            <label className="f">Description<textarea rows={2} value={c.description} onChange={(e) => void update(i, { description: e.target.value })} disabled={d === 'deleted'} /></label>
            <label className="f">Priority
              <select value={c.priority} onChange={(e) => void update(i, { priority: e.target.value as ProposedCase['priority'] })} disabled={d === 'deleted'}>
                <option value="p0">p0</option><option value="p1">p1</option><option value="p2">p2</option>
              </select>
            </label>
            <label className="f">Test steps<textarea rows={Math.min(8, c.steps.length + 1)} value={c.steps.join('\n')} onChange={(e) => void update(i, { steps: e.target.value.split('\n') })} disabled={d === 'deleted'} /></label>
            <label className="f">Test data<textarea rows={2} value={Object.entries(c.testData).map(([k, v]) => `${k}: ${v}`).join('\n')} disabled={d === 'deleted'}
              onChange={(e) => void update(i, { testData: Object.fromEntries(e.target.value.split('\n').map((l) => l.split(/:\s*/)).filter((p) => p[0]?.trim()).map(([k, ...v]) => [k.trim(), v.join(': ').trim()])) })} /></label>
            <label className="f">Expected result<textarea rows={2} value={c.expected} onChange={(e) => void update(i, { expected: e.target.value })} disabled={d === 'deleted'} /></label>
            {c.automation === 'automated' && (
              <details className="plan" aria-label={`Automation plan ${i + 1}`}>
                <summary>{c.plan?.length ? `Automation plan: ${c.plan.length} steps → Playwright code` : 'No automation plan: saved as "planned"'}</summary>
                {c.plan?.length ? <ol>{c.plan.map((p, n) => <li key={n}><code>{p.do}</code> {p.say}</li>)}</ol> : <div className="muted">Ask "Improve with AI" for a plan, or automate it later with the Playwright agents.</div>}
                {c.planProblems?.length ? <div className="alert warn">Dropped plan steps: {c.planProblems.join('; ')}</div> : null}
              </details>
            )}
            <div className="row">
              <button className={`btn sm ${d === 'approved' ? 'primary' : ''}`} onClick={() => void decide(i, d === 'approved' ? undefined : 'approved')}>✓ Approve</button>
              <button className="btn sm danger" onClick={() => void decide(i, d === 'deleted' ? undefined : 'deleted')}>{d === 'deleted' ? 'Restore' : '✕ Delete'}</button>
            </div>
          </article>
        );
      })}

      <div className="box stack" aria-label="Improve with AI">
        <b>Not quite right?</b>
        <textarea rows={2} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="Tell the AI what to change, e.g. 'Add a case for the mobile banner' or 'Merge cases 2 and 3'" aria-label="Suggestion for the AI" />
        <button className="btn" disabled={!!busy || !feedback.trim()} onClick={() => void run('Improving the test cases…', async () => {
          const next = { ...ai, feedback: [...ai.feedback, { at: Date.now(), text: feedback.trim() }] };
          const p = await propose(cfg, draft, next, [], true);
          await setAi({ feedback: next.feedback, proposal: p, decisions: {} });
          setFeedback('');
        })}>{busy === 'Improving the test cases…' ? <><span className="spin" /> {busy}</> : 'Improve with AI'}</button>
      </div>

      {result ? (
        <div className="alert ok" role="status">
          ✓ Saved {result.ids.join(', ')}{' '}
          {result.prUrl ? <a href={result.prUrl} target="_blank" rel="noreferrer">open pull request</a> : <a href={`https://github.com/${app.active?.id}/commit/${result.commitSha}`} target="_blank" rel="noreferrer">commit {result.commitSha.slice(0, 7)}</a>}
          <div className="muted">Cases with an automation plan now have Playwright specs (rule-based, Playwright generator style); the plan is in <code>specs/{draft.feature}.plan.md</code> for the Playwright agents. Run them from <b>Run</b>; fix failures with <b>Heal with Playwright healer</b>.</div>
        </div>
      ) : (
        <div className="box stack" aria-label="Save approved test cases">
          <b>{approved.length} approved{pending ? ` · ${pending} not decided` : ''}</b>
          <label className="chk"><input type="checkbox" checked={saveDoc} onChange={(e) => setSaveDoc(e.target.checked)} /> Also save this feature's recording document (steps, screenshots, transcript) to the repo</label>
          <div className="muted">{saveDoc ? `Saved under docs/features/${draft.feature}/… in the same commit, and linked from each test case.` : 'Only the test cases are saved; the document stays in this browser (PDF export in step 1).'}</div>
          {app.active?.local || !app.gh ? (
            <div className="alert info">Local project: connect GitHub and add a project repo to save.</div>
          ) : (
            <div className="row">
              <button className="btn grow" disabled={!!busy || !approved.length} onClick={() => void doSave('pr')}>Save as pull request</button>
              <button className="btn primary grow" disabled={!!busy || !approved.length} onClick={() => void doSave('commit')}>{busy === 'Saving to GitHub…' ? <span className="spin" /> : 'Save to main'}</button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Where you are in the AI flow, and what to do now. */
function AiSteps({ ai }: { ai: AiState }) {
  const stage = ai.stage === 'saved' ? 5 : ai.proposal ? 4 : ai.checks ? 3 : ai.understanding ? 2 : 1;
  const names = ['AI understands', 'You answer', 'Extra checks', 'Approve cases', 'Save'];
  const todo = [
    'Press "Send to AI" below.',
    'Read what the AI understood, answer its questions, then press "Suggest extra checks".',
    'Tick the extra checks you want, then press "Write test cases".',
    'Edit, approve or delete each proposed case (or ask the AI to improve them), then save.',
    'Saved. The test cases are in your repo.',
  ];
  return (
    <div className="aisteps" aria-label="AI steps">
      <ol>
        {names.map((n, i) => (
          <li key={n} className={i + 1 < stage ? 'done' : i + 1 === stage ? 'now' : ''} aria-current={i + 1 === stage ? 'step' : undefined}>
            <span>{i + 1 < stage ? '✓' : i + 1}</span>{n}
          </li>
        ))}
      </ol>
      <div className="aitodo"><b>Now:</b> {todo[stage - 1]}</div>
    </div>
  );
}
