import { useCallback, useEffect, useRef, useState } from 'react';
import { RiskPicker } from './RiskPicker';
import { pickAi } from '../../ai/choose';
import { VoiceTextarea } from './VoiceTextarea';
import { coverageByRule, emptyAiState, featureImages, maxImages, setSiteContext, propose, proposeMore, research, sendPreview, understand, type AiState, type ProposedCase } from '../../ai/feature';
import { aiReady, PROVIDERS, type AiConfig } from '../../ai/providers';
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
  setSiteContext(app.data?.manifest?.siteProfile);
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
    void pickAi().then((c) => {
      setCfg(aiReady(c) ? c : null);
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

  /** The screenshots to send, spread across the pages of the flow (not just the first few steps). */
  async function shots(): Promise<string[]> {
    const list: { url?: string; dataUrl: string }[] = [];
    for (const s of draft.steps) if (s.screenshotId) {
      const u = (await db.getShot(s.screenshotId))?.dataUrl;
      if (u) list.push({ url: s.url, dataUrl: u });
    }
    return featureImages(list, maxShots);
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
  const maxShots = maxImages(!!info.local);
  const preview = sendPreview(draft, imgs ? Math.min(maxShots, draft.steps.filter((s) => s.screenshotId).length) : 0);

  return (
    <div className="stack" aria-label="AI feature flow">
      <div className="row">
        <span className="pill brand">AI: {info.name}</span>
        <span className="muted grow">{cfg.fallback ? `your subscription · ${PROVIDERS[cfg.fallback.provider].name} if it fails` : cfg.model}</span>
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
            <label className="chk"><input type="checkbox" checked={withImages} onChange={(e) => { setWithImages(e.target.checked); void storage.patchAi({ allowImages: e.target.checked }); }} /> Also send up to {maxShots} screenshots, spread across the pages you visited (lets the AI see banners and images)</label>
          )}
          <button className="linkbtn" onClick={() => setShowPreview(!showPreview)} aria-expanded={showPreview}>{showPreview ? '▾' : '▸'} What will be sent (~{preview.tokens.toLocaleString()} tokens)</button>
          {showPreview && <pre className="json" aria-label="What will be sent">{preview.text}</pre>}
          <button className="btn primary" disabled={!!busy} onClick={() => void run('Understanding the feature…', async () => {
            const u = await understand(cfg, draft, imgs ? await shots() : []);
            await setAi({ stage: 'understood', understanding: u, provider: info.name });
          })}>
            {busy ? <BusyLabel key={busy} label={busy} /> : 'Send to AI →'}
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
                <div key={q.id} className="f">
                  <span><b>{q.id}</b> {q.text}</span>
                  {q.why && <span className="muted"> ({q.why})</span>}
                  <VoiceTextarea label={`Answer ${q.id}`} value={ai.answers[q.id] ?? ''} onChange={(v) => void setAi((p) => ({ answers: { ...p.answers, [q.id]: v } }))} />
                </div>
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
              })}>{busy === 'Looking for extra checks…' ? <BusyLabel key={busy} label={busy} /> : 'Suggest extra checks'}</button>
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
            const p = await propose(cfg, draft, ai, imgs ? await shots() : []);
            await setAi({ stage: 'proposed', proposal: p, decisions: {} });
          })}>{busy === 'Writing test cases…' ? <BusyLabel key={busy} label={busy} /> : 'Write test cases'}</button>
        </div>
      )}

      {/* 3. Proposal: approve / edit / delete / improve */}
      {ai.proposal && <Proposal draft={draft} ai={ai} setAi={setAi} cfg={cfg} busy={busy} run={run} />}
      {/* last in the flow, so it stays pinned at the bottom of the panel while the AI works */}
      {busy && <AiWaiting key={busy} label={busy} local={!!info.local} name={info.name} />}
    </div>
  );
}

function Proposal({ draft, ai, setAi, cfg, busy, run }: { draft: Draft; ai: AiState; setAi: (p: Partial<AiState> | ((prev: AiState) => Partial<AiState>)) => Promise<void>; cfg: Cfg; busy: string | null; run: (l: string, f: () => Promise<void>) => Promise<void> }) {
  const app = useApp();
  const [feedback, setFeedback] = useState('');
  const [saveDoc, setSaveDoc] = useState(cfg.saveFeatureDocs);
  const [result, setResult] = useState<{ ids: string[]; commitSha: string; prUrl?: string; rulesPrUrl?: string } | null>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [localErr, setLocalErr] = useState<string | null>(null);
  const [confirmMode, setConfirmMode] = useState<'commit' | 'pr' | null>(null);
  const proposal = ai.proposal!;
  const isSaved = (i: number): boolean => !!proposal[i]?.savedId;
  const toSave = proposal.map((c, i) => ({ c, i })).filter(({ i }) => ai.decisions[i] === 'approved' && !isSaved(i));
  const pending = proposal.filter((_, i) => !ai.decisions[i] && !isSaved(i)).length;
  const allOpen = proposal.length > 0 && open.size === proposal.length;

  const update = (i: number, patch: Partial<ProposedCase>): Promise<void> => setAi((p) => ({ proposal: (p.proposal ?? []).map((c, j) => (j === i ? { ...c, ...patch } : c)) }));
  const decide = (i: number, v: 'approved' | 'deleted' | undefined): Promise<void> => setAi((p) => ({ decisions: { ...p.decisions, [i]: v } }));
  const toggleOpen = (i: number): void => setOpen((cur) => { const n = new Set(cur); if (n.has(i)) n.delete(i); else n.add(i); return n; });

  /** Run an AI/GitHub action; errors are shown right here (not only at the top of the page). */
  async function act(label: string, fn: () => Promise<void>): Promise<void> {
    setLocalErr(null);
    setNotice(null);
    let failed: string | null = null;
    await run(label, async () => {
      try {
        await fn();
      } catch (e) {
        failed = (e as Error).message;
        throw e;
      }
    });
    if (failed) setLocalErr(failed);
  }

  function approveAll(): void {
    const n = proposal.filter((_, i) => ai.decisions[i] !== 'deleted' && !isSaved(i)).length;
    void setAi({ decisions: Object.fromEntries(proposal.map((_, i) => [i, ai.decisions[i] === 'deleted' ? 'deleted' : 'approved'])) });
    if (n === 0) {
      setNotice('✓ Every test case is already saved: nothing left to approve. Open Library to see them.');
      return;
    }
    setNotice(`✓ All ${n} test case${n === 1 ? '' : 's'} approved${proposal.some((_, i) => ai.decisions[i] === 'deleted') ? ' (deleted ones stay deleted)' : ''}. Scroll down to save.`);
  }

  async function addMore(): Promise<void> {
    await act('Adding test cases…', async () => {
      const text = feedback.trim();
      const more = await proposeMore(cfg, draft, ai, text);
      const before = proposal.length;
      const have = new Set(proposal.map((c) => c.title.toLowerCase().trim()));
      const fresh = more.filter((c) => !have.has(c.title.toLowerCase().trim()));
      await setAi((p) => ({ proposal: [...(p.proposal ?? []), ...fresh], feedback: [...p.feedback, { at: Date.now(), text: `Add more: ${text}` }], stage: 'proposed' }));
      setFeedback('');
      setOpen(new Set(fresh.map((_, k) => before + k)));
      setNotice(fresh.length ? `➕ Added ${fresh.length} new test case${fresh.length > 1 ? 's' : ''} (#${before + 1}–#${before + fresh.length}, opened below). Approve the ones you want, then save.` : 'The AI found nothing new: everything in your text is already covered by the test cases above.');
    });
  }

  async function rewrite(): Promise<void> {
    await act('Rewriting the test cases…', async () => {
      const keep = proposal.filter((_, i) => isSaved(i));
      const unsaved = { ...ai, proposal: proposal.filter((_, i) => !isSaved(i)), decisions: Object.fromEntries(Object.entries(ai.decisions).filter(([i]) => !isSaved(Number(i)))) };
      const next = { ...unsaved, feedback: [...ai.feedback, { at: Date.now(), text: feedback.trim() }] };
      const p = await propose(cfg, draft, next, [], true);
      await setAi({ feedback: next.feedback, proposal: [...keep, ...p], decisions: Object.fromEntries(keep.map((_, i) => [i, 'approved' as const])), stage: 'proposed' });
      setFeedback('');
      setOpen(new Set());
      setNotice(`↻ Rewrote the unsaved test cases: ${p.length} now. Review and approve them again.`);
    });
  }

  async function doSave(mode: 'commit' | 'pr'): Promise<void> {
    setConfirmMode(null);
    await act('Saving to GitHub…', async () => {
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
        await (await import('../../core/pdfFonts')).loadPdfFonts([draft.feature, draft.page, app.active.name, JSON.stringify(draft.steps)]);
        const pdf = buildStepDocPdf({ draft, title: `${draft.feature} (${draft.page} page)`, projectName: app.active.name, shots, author: app.user?.login });
        pdfBase64 = pdf.output('datauristring').replace(/^data:[^,]+,/, '');
      }
      const r = await saveFeature(app.gh, app.active, { draft: { ...draft, ai }, approved: toSave.map((x) => x.c), saveDoc, shots, pdfBase64 }, mode);
      setResult(r);
      const idOf = new Map(toSave.map((x, k) => [x.i, r.ids[k]]));
      await setAi((p) => ({ stage: 'saved', proposal: (p.proposal ?? []).map((c, i) => (idOf.has(i) ? { ...c, savedId: idOf.get(i) } : c)) }));
      await app.refresh();
    });
  }

  const nSpecs = toSave.filter(({ c }) => c.automation === 'automated' && c.plan?.length).length;
  const repo = app.active?.id ?? '';

  return (
    <section className="stack" aria-label="Proposed test cases">
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <b className="grow">Proposed test cases ({proposal.length})</b>
        <button className="btn sm" onClick={() => setOpen(allOpen ? new Set() : new Set(proposal.map((_, i) => i)))} aria-pressed={allOpen}>{allOpen ? '▴ Collapse all' : '▾ Expand all'}</button>
        <button className="btn sm" onClick={approveAll}>✓ Approve all</button>
      </div>
      <div className="muted" aria-live="polite">{proposal.filter((_, i) => ai.decisions[i] === 'approved' && !isSaved(i)).length} approved · {pending} not decided · {proposal.filter((_, i) => ai.decisions[i] === 'deleted').length} deleted{proposal.some((_, i) => isSaved(i)) ? ` · ${proposal.filter((_, i) => isSaved(i)).length} already saved` : ''}</div>
      {notice && <div className="alert ok" role="status">{notice}</div>}
      {ai.understanding && ai.understanding.rules.length > 0 && (() => {
        const cov = coverageByRule(proposal.filter((_, i) => ai.decisions[i] !== 'deleted'), ai.understanding.rules);
        const gaps = cov.filter((r) => r.gap).length;
        return (
          <details className="box" aria-label="Test design coverage">
            <summary>Test design coverage: {cov.length - gaps} of {cov.length} rules go beyond the happy path{gaps ? ` · ${gaps} to strengthen` : ' ✓'}</summary>
            <table className="casetable" style={{ marginTop: 6 }}>
              <tbody>
                {cov.map((r) => (
                  <tr key={r.rule}>
                    <td title={r.text}><b>{r.rule}</b> {r.text.length > 60 ? `${r.text.slice(0, 57)}…` : r.text}</td>
                    <td>{r.techniques.length ? r.techniques.join(', ') : <span className="muted">not covered</span>}{r.gap && <span className="pill warn" style={{ marginLeft: 4 }}>add negative / boundary</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {gaps > 0 && <div className="muted">Ask for more below, e.g. "add negative and boundary cases for {cov.find((r) => r.gap)?.rule}".</div>}
          </details>
        );
      })()}

      {proposal.map((c, i) => {
        const d = ai.decisions[i];
        const saved = c.savedId;
        const isOpen = open.has(i);
        return (
          <article key={i} className={`box proposal ${saved ? 'saved' : d ?? ''}`} aria-label={`Proposed case ${i + 1}`}>
            <div className="row casehead">
              <button className="casetoggle grow" onClick={() => toggleOpen(i)} aria-expanded={isOpen} aria-label={`${isOpen ? 'Hide' : 'Show'} details of case ${i + 1}: ${c.title}`}>
                <span className="caseno">{i + 1}</span>
                <span className="casetitle">{c.title}</span>
              </button>
              {saved ? <span className="pill ok">saved {saved}</span> : d === 'approved' ? <span className="pill ok">✓ approved</span> : d === 'deleted' ? <span className="pill bad">deleted</span> : null}
              {c.technique && <span className="pill" title="Test-design technique">{c.technique}</span>}
              <span className={`pill ${c.automation === 'manual' ? 'warn' : 'brand'}`}>{c.automation === 'manual' ? 'manual' : c.plan?.length ? 'auto' : 'planned'}</span>
              {c.knownBug && <span className="pill bad" title={`Known bug: ${c.knownBug}`}>bug</span>}
              {c.risk === 'payment' && <span className="pill bad" title="Pays / orders: never runs on production">💳</span>}
              {c.risk === 'destructive' && <span className="pill warn" title="Changes real data: left out on production">✎</span>}
              <button className="chev" onClick={() => toggleOpen(i)} aria-hidden tabIndex={-1}>{isOpen ? '▴' : '▾'}</button>
            </div>
            {isOpen && (
              <div className="stack" style={{ marginTop: 10 }}>
                {saved && <div className="alert info">Already saved as {saved}. Change it in the repo (Library) if needed.</div>}
                <div className="row"><span className="pill">{c.priority}</span><span className="muted grow">Covers {c.covers.join(', ') || '-'}</span></div>
                {c.knownBug && <div className="alert warn">Known bug: {c.knownBug}. The test checks the expected behaviour and is marked as an expected failure until the site is fixed.</div>}
                <label className="f">Test case title<input value={c.title} onChange={(e) => void update(i, { title: e.target.value })} disabled={d === 'deleted' || !!saved} /></label>
                <label className="f">Test scenario<input value={c.scenario} onChange={(e) => void update(i, { scenario: e.target.value })} disabled={d === 'deleted' || !!saved} /></label>
                <label className="f">Description<textarea rows={2} value={c.description} onChange={(e) => void update(i, { description: e.target.value })} disabled={d === 'deleted' || !!saved} /></label>
                <label className="f">Priority
                  <select value={c.priority} onChange={(e) => void update(i, { priority: e.target.value as ProposedCase['priority'] })} disabled={d === 'deleted' || !!saved}>
                    <option value="p0">p0</option><option value="p1">p1</option><option value="p2">p2</option>
                  </select>
                </label>
                <RiskPicker value={c.risk ?? 'none'} by={c.riskBy} why={c.riskWhy} onChange={(r) => void update(i, { risk: r, riskBy: 'tester' })} disabled={d === 'deleted' || !!saved} />
                <label className="f">Test steps<textarea rows={Math.min(8, c.steps.length + 1)} value={c.steps.join('\n')} onChange={(e) => void update(i, { steps: e.target.value.split('\n') })} disabled={d === 'deleted' || !!saved} /></label>
                <label className="f">Test data<textarea rows={2} value={Object.entries(c.testData).map(([k, v]) => `${k}: ${v}`).join('\n')} disabled={d === 'deleted' || !!saved}
                  onChange={(e) => void update(i, { testData: Object.fromEntries(e.target.value.split('\n').map((l) => l.split(/:\s*/)).filter((p) => p[0]?.trim()).map(([k, ...v]) => [k.trim(), v.join(': ').trim()])) })} /></label>
                <label className="f">Expected result<textarea rows={2} value={c.expected} onChange={(e) => void update(i, { expected: e.target.value })} disabled={d === 'deleted' || !!saved} /></label>
                {c.automation === 'automated' && (
                  <details className="plan" aria-label={`Automation plan ${i + 1}`}>
                    <summary>{c.plan?.length ? `Automation plan: ${c.plan.length} steps → Playwright code` : 'No automation plan: saved as "planned"'}</summary>
                    {c.plan?.length ? <ol>{c.plan.map((p, n) => <li key={n}><code>{p.do}</code> {p.say}</li>)}</ol> : <div className="muted">Ask the AI to rewrite it, or automate it later with the Playwright agents.</div>}
                    {c.planProblems?.length ? <div className="alert warn">Dropped plan steps: {c.planProblems.join('; ')}</div> : null}
                  </details>
                )}
              </div>
            )}
            {!saved && (
              <div className="row" style={{ marginTop: 8 }}>
                <button className={`btn sm ${d === 'approved' ? 'primary' : ''}`} onClick={() => void decide(i, d === 'approved' ? undefined : 'approved')}>{d === 'approved' ? '✓ Approved' : '✓ Approve'}</button>
                <button className="btn sm danger" onClick={() => void decide(i, d === 'deleted' ? undefined : 'deleted')}>{d === 'deleted' ? 'Restore' : '✕ Delete'}</button>
              </div>
            )}
          </article>
        );
      })}

      <div className="box stack" aria-label="Improve with AI">
        <b>Add more test cases, or change them</b>
        <div className="muted">Paste extra information (e.g. a checklist) and press <b>Add more test cases</b>: the AI adds only what isn't covered yet. Or describe a change and press <b>Rewrite</b> (cases already saved are kept).</div>
        <textarea rows={4} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="e.g. Arabic keyword search works · Empty search shows a validation message · Autosuggest works with arrow keys + Enter" aria-label="Suggestion for the AI" />
        <div className="row">
          <button className="btn primary grow" disabled={!!busy || !feedback.trim()} onClick={() => void addMore()}>{busy === 'Adding test cases…' ? <BusyLabel key={busy} label={busy} /> : '➕ Add more test cases'}</button>
          <button className="btn grow" disabled={!!busy || !feedback.trim()} onClick={() => void rewrite()}>{busy === 'Rewriting the test cases…' ? <BusyLabel key={busy} label={busy} /> : '↻ Rewrite with this'}</button>
        </div>
        {localErr && <div className="alert bad" role="alert">The AI couldn't do that: {localErr}</div>}
      </div>

      {result && (
        <div className="alert ok" role="status">
          ✓ Saved {result.ids.join(', ')}{' '}
          {result.prUrl ? <a href={result.prUrl} target="_blank" rel="noreferrer">open pull request</a> : <a href={`https://github.com/${repo}/commit/${result.commitSha}`} target="_blank" rel="noreferrer">commit {result.commitSha.slice(0, 7)}</a>}
          <div className="muted">They're in Library (feature "{proposal.find((c) => c.savedId)?.feature ?? draft.feature}"). The plan is in <code>specs/{draft.feature}.plan.md</code> for the Playwright agents.</div>
          {!result.prUrl && (
            <button className="btn primary block" style={{ marginTop: 8 }} onClick={() => app.runCases({ name: `${draft.feature}: ${result.ids.length} new cases`, ids: result.ids })}>▶ Run these {result.ids.length} test cases now</button>
          )}
          {result.prUrl && <div className="muted">Wait for its check on GitHub (about a minute), merge it, then run them from Library → ▶ Run. If the check fails, <b>Library → Waiting to merge</b> shows why and repairs known problems.</div>}
          {result.rulesPrUrl && (
            <div className="muted">
              Your project's rules library was edited, so QA Forge didn't overwrite it. The new version is in{' '}
              <a href={result.rulesPrUrl} target="_blank" rel="noreferrer">its own pull request</a>: compare and merge it.
            </div>
          )}
        </div>
      )}

      {(toSave.length > 0 || !result) && (
        <div className="box stack" aria-label="Save approved test cases">
          <b>{toSave.length} approved and not saved yet{pending ? ` · ${pending} not decided` : ''}</b>
          <label className="chk"><input type="checkbox" checked={saveDoc} onChange={(e) => setSaveDoc(e.target.checked)} /> Also save this feature's recording document (steps, screenshots, what you said) to the repo</label>
          <div className="muted">{saveDoc ? `Saved under docs/features/${draft.feature}/… in the same commit, and linked from each test case.` : 'Only the test cases are saved; the document stays in this browser (PDF export in step 1).'}</div>
          {app.active?.local || !app.gh ? (
            <div className="alert info">Local project: connect GitHub and add a project repo to save.</div>
          ) : confirmMode ? (
            <div className="alert warn stack" role="alertdialog" aria-label="Confirm save">
              <b>{confirmMode === 'commit' ? `Commit to ${repo} (${app.active?.defaultBranch ?? "main"})?` : `Open a pull request on ${repo}?`}</b>
              <div>
                {toSave.length} test case{toSave.length > 1 ? 's' : ''}{nSpecs ? `, ${nSpecs} Playwright spec${nSpecs > 1 ? 's' : ''}` : ''}, the plan file{saveDoc ? ' and the feature document' : ''}.{' '}
                {confirmMode === 'commit' ? 'They go straight into the main branch.' : 'Nothing changes on main until you merge it.'}
              </div>
              <div className="row">
                <button className="btn grow" onClick={() => setConfirmMode(null)}>Cancel</button>
                <button className="btn primary grow" onClick={() => void doSave(confirmMode)}>{confirmMode === 'commit' ? 'Yes, commit to main' : 'Yes, open pull request'}</button>
              </div>
            </div>
          ) : (
            <div className="row">
              <button className="btn grow" disabled={!!busy || !toSave.length} onClick={() => setConfirmMode('pr')}>Save as pull request</button>
              <button className="btn primary grow" disabled={!!busy || !toSave.length} onClick={() => setConfirmMode('commit')}>{busy === 'Saving to GitHub…' ? <span className="spin" /> : 'Save to main'}</button>
            </div>
          )}
          {localErr && !feedback && <div className="alert bad" role="alert">{localErr}</div>}
        </div>
      )}
    </section>
  );
}

/** Where you are in the AI flow, and what to do now. */
function AiSteps({ ai }: { ai: AiState }) {
  const unsavedApproved = (ai.proposal ?? []).some((c, i) => ai.decisions[i] === 'approved' && !c.savedId);
  const stage = ai.stage === 'saved' && !unsavedApproved ? 5 : ai.proposal ? 4 : ai.checks ? 3 : ai.understanding ? 2 : 1;
  const names = ['AI understands', 'You answer', 'Extra checks', 'Approve cases', 'Save'];
  const todo = [
    'Press "Send to AI" below.',
    'Read what the AI understood, answer its questions, then press "Suggest extra checks".',
    'Tick the extra checks you want, then press "Write test cases".',
    'Open each case (▾) to check it, approve or delete it (or "Approve all"), add more with extra info if needed, then save.',
    'Saved. Run them with "▶ Run these" (or Library → ▶ Run). To add more, paste extra info in "Add more test cases".',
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

/**
 * While the AI works: a clock and what to expect, so a long answer doesn't look stuck. Claude Code / Codex on this
 * PC can take several minutes for a long recording (QA Forge waits up to 11). Shown at the bottom of the panel.
 */
function useClock(): { sec: number; clock: string } {
  const [since] = useState(() => Date.now());
  const [now, setNow] = useState(since);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const sec = Math.floor((now - since) / 1000);
  return { sec, clock: `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` };
}

/** The label of a button while its AI step runs: spinner, words and the time waited. */
function BusyLabel({ label }: { label: string }) {
  const { clock } = useClock();
  return <><span className="spin" /> {label} <span className="mono">{clock}</span></>;
}

function AiWaiting({ label, local, name }: { label: string; local: boolean; name: string }) {
  const { sec, clock } = useClock();
  return (
    <div className="alert aiwait" role="status" aria-label="AI working">
      <div className="row"><span className="spin" /> <b className="grow">{label}</b> <span className="mono" aria-label="Time waited">{clock}</span></div>
      <div className="aibar" aria-hidden="true"><span /></div>
      <small className="muted">
        {local
          ? `${name} is working. A long recording with screenshots can take 2–8 minutes; QA Forge waits up to 11. You can use other tabs meanwhile, but keep this panel open.`
          : `${name} is working. This usually takes under a minute; keep this panel open.`}
        {sec >= 300 && ' Still working: big recordings take longer. If it fails, the message will say why.'}
      </small>
    </div>
  );
}

