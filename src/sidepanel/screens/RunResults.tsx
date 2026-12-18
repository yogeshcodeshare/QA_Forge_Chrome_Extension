/** Phase 3.6: a run's results (cases, triage, bug drafts, PDF), split out of Run.tsx with no behaviour change. */
import { passRate } from '../../core/trends';
import { useEffect, useState } from 'react';
import { fetchAllure, type CaseResult, type RunRecord } from '../../core/runs';
import { db } from '../../shared/db';
import { runWithPictures, withPictures } from '../../shared/runShots';
import { RunShot } from '../components/RunShot';
import { useApp } from '../state';
import { HealPanel, OpenReportButton, SETUP_ERROR } from './LocalRun';
import { browserLabel } from '../../core/browsers';
import { explainFailure, shortError } from '../../core/failure';
import { EVIDENCE_BRANCH, fileBug, openBugIssues, suggestVerdict, VERDICTS, verdictLabel, type Triage, type Verdict } from '../../core/triage';
import { storage } from '../../shared/storage';

export function Results({ r }: { r: RunRecord }) {
  const app = useApp();
  const res = r.results!;
  const t = res.totals;
  // G7: honest: known bugs and passed-on-retry are not passes; skipped did not run
  const pct = passRate({ ...t, knownBug: res.cases.filter((c) => c.knownBug && c.status === 'passed').length });
  const firstFail = res.cases.find((c) => c.status === 'failed');
  const [open, setOpen] = useState<string | null>(firstFail ? `${firstFail.title}|${firstFail.project}` : null);
  // G11: more than one browser in this run → each row says which.
  const manyBrowsers = new Set(res.cases.map((c) => c.project)).size > 1;
  // Plan 1G: the tester's verdicts (and bug issues) are stored on the run's cases.
  const [cases, setCases] = useState(res.cases);
  const [issues, setIssues] = useState<Map<string, { number: number; url: string }>>(new Map());
  const failedCases = cases.filter((c) => c.status === 'failed');
  // Known bugs still failing are shown on their own, not as passes (G7).
  const knownBugs = cases.filter((c) => c.knownBug && c.status === 'passed').length;
  const canFile = !!app.gh && !!app.active && !app.active.local;
  // Phase 1.7: bug screenshots in a public repo are visible to anyone: say so before filing
  const [publicRepo, setPublicRepo] = useState(false);
  useEffect(() => {
    if (!canFile) return;
    app.gh!.getRepo(app.active!.owner, app.active!.repo).then((x) => setPublicRepo(!x.private)).catch(() => undefined);
  }, [canFile, app.gh, app.active]);
  useEffect(() => {
    if (!canFile || !res.cases.some((c) => c.status === 'failed' || c.knownBug)) return;
    openBugIssues(app.gh!, app.active!).then(setIssues).catch(() => undefined);
  }, [canFile, app.gh, app.active, res.cases]);

  async function saveCases(next: CaseResult[]): Promise<void> {
    setCases(next);
    await db.putRun({ ...r, results: { ...res, cases: next } });
  }
  const setTriage = (c: CaseResult, t: Triage): Promise<void> => saveCases(cases.map((x) => (x === c ? { ...x, triage: t } : x)));
  function healerSaid(v: Verdict): void {
    void saveCases(cases.map((x) => (x.status === 'failed' && x.triage?.by !== 'tester' ? { ...x, triage: { ...x.triage, verdict: v, by: 'healer' } } : x)));
  }
  async function draftBug(c: CaseResult, shots = true): Promise<{ number: number; url: string; created: boolean }> {
    const tc = app.data?.testCases.find((t) => t.id === c.id);
    const b = await fileBug(app.gh!, app.active!, { c: await withPictures(c), tc, run: r, defaultBaseUrl: app.active!.baseUrl }, Date.now(), { shots });
    setIssues((m) => new Map(m).set(c.id, { number: b.number, url: b.url }));
    await setTriage(c, { verdict: 'site-bug', by: c.triage?.by === 'healer' ? 'healer' : 'tester', issue: { number: b.number, url: b.url } });
    return b;
  }
  const setupOnly = failedCases.length > 0 && failedCases.every((c) => SETUP_ERROR.test(c.error ?? ''));
  const [busy, setBusy] = useState(false);

  async function pdf(): Promise<void> {
    setBusy(true);
    try {
      const { buildRunReportPdf } = await import('../../core/report');
      await (await import('../../core/pdfFonts')).loadPdfFonts([app.active!.name, r.suite, JSON.stringify(cases.map((c) => [c.title, c.error])), JSON.stringify(app.data?.testCases?.map((t) => t.feature) ?? [])]); // Phase 3.2
      buildRunReportPdf({ run: await runWithPictures({ ...r, results: { ...res, cases } }), projectName: app.active!.name, repo: app.active!.id, defaultBaseUrl: app.active!.baseUrl, testCases: app.data?.testCases }).save(`${r.suite}-${new Date(r.startedAt).toISOString().slice(0, 10)}.pdf`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="row">
        <div className="donut" style={{ background: `conic-gradient(var(--ok) 0 ${((t.passed - knownBugs) / Math.max(1, t.total)) * 100}%, var(--warn) 0 ${((t.passed + t.flaky) / Math.max(1, t.total)) * 100}%, var(--bad) 0 ${((t.passed + t.flaky + t.failed) / Math.max(1, t.total)) * 100}%, var(--line, #ccc) 0 100%)` }} aria-label={`${pct}% passed`}>
          <span>{pct}%</span>
        </div>
        <div className="stack grow" style={{ marginTop: 0 }}>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <span className="pill ok">{t.passed - knownBugs} passed</span>
            {knownBugs > 0 && <span className="pill warn">🐞 {knownBugs} known bug{knownBugs > 1 ? 's' : ''}</span>}
            {t.flaky > 0 && <span className="pill warn">{t.flaky} flaky</span>}
            {t.failed > 0 && <span className="pill bad">{t.failed} failed</span>}
            {t.skipped > 0 && <span className="pill">{t.skipped} skipped</span>}
          </div>
          <div className="muted">{r.finishedAt ? `${Math.round((r.finishedAt - r.startedAt) / 1000)} s` : ''}{res.commit ? ` · commit ${res.commit.slice(0, 7)}` : ''}</div>
        </div>
      </div>

      <div className="list" aria-label="Results">
        {cases.map((c) => (
          <CaseRow key={`${c.title}-${c.project}`} c={c} many={manyBrowsers} open={open === `${c.title}|${c.project}`} onToggle={() => setOpen(open === `${c.title}|${c.project}` ? null : `${c.title}|${c.project}`)}
            issue={c.triage?.issue ?? issues.get(c.id)} canFile={canFile} onTriage={(t) => void setTriage(c, t)} onDraftBug={(shots) => draftBug(c, shots)} publicRepo={publicRepo} />
        ))}
      </div>

      {t.failed > 0 && (setupOnly ? (
        <div className="alert warn stack" role="note" aria-label="Setup problem">
          <b>This is a setup problem on this PC, not a test problem.</b>
          {failedCases.some((c) => /webkit|safari|firefox/i.test(c.project)) ? (
            <div>Safari or Firefox could not start on this PC (Windows or company policy may block Playwright's own browsers), so no test step ran and the healer can't help. Run those browsers on <b>☁ GitHub Actions</b> instead.</div>
          ) : (
            <div>Every failure says Playwright couldn't start its browser or video recorder, so no test step ran and the healer can't help. Open <b>Run → 🖥 On this PC</b>: tick <b>Use my installed Google Chrome</b> and press <b>Install browser tools</b>, then <b>↻ Run again</b>.</div>
          )}
        </div>
      ) : (
        <HealPanel projectId={r.projectId} failedTitles={res.cases.filter((c) => c.status === 'failed').map((c) => c.title)} onVerdict={healerSaid} />
      ))}

      <div className="row">
        <button className="btn primary grow" onClick={() => void pdf()} disabled={busy}>{busy ? <span className="spin" /> : '⬇ PDF report'}</button>
        {r.mode === 'local' ? <LocalReport projectId={r.projectId} /> : r.htmlUrl && <a className="btn grow" style={{ textAlign: 'center', textDecoration: 'none' }} href={r.htmlUrl} target="_blank" rel="noreferrer">HTML report & trace (GitHub)</a>}
      </div>
      {r.mode !== 'local' && r.ghRunId && canFile && <AllureButtons r={r} />}
    </div>
  );
}

/** Phase 4b: the Allure report (HTML and PDF) the project's workflow built for this run. */
function AllureButtons({ r }: { r: RunRecord }) {
  const app = useApp();
  const [busy, setBusy] = useState<'' | 'html' | 'pdf'>('');
  const [note, setNote] = useState('');
  async function get(kind: 'html' | 'pdf'): Promise<void> {
    setBusy(kind);
    setNote('');
    try {
      const files = await fetchAllure(app.gh!, app.active!, r.ghRunId!);
      const f = files[kind];
      if (!f) {
        setNote('This run has no Allure report. Projects get it from the QA Forge template (npm run report:allure); QA Forge adds it to older projects with the framework kit.');
        return;
      }
      const day = new Date(r.startedAt).toISOString().slice(0, 10);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([f.bytes as BlobPart], { type: kind === 'pdf' ? 'application/pdf' : 'text/html' }));
      a.download = kind === 'pdf' ? f.name.replace(/\.pdf$/, `-${r.suite}-${day}.pdf`) : `Allure-${r.suite}-${day}.html`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  }
  return (
    <div className="stack" style={{ marginTop: 0 }} aria-label="Allure report">
      <div className="row">
        <button className="btn grow" onClick={() => void get('html')} disabled={!!busy}>{busy === 'html' ? <span className="spin" /> : '⬇ Allure HTML'}</button>
        <button className="btn grow" onClick={() => void get('pdf')} disabled={!!busy}>{busy === 'pdf' ? <span className="spin" /> : '⬇ Allure PDF'}</button>
      </div>
      {note && <div className="muted" role="note">{note}</div>}
    </div>
  );
}

function LocalReport({ projectId }: { projectId: string }) {
  const [path, setPath] = useState('');
  useEffect(() => void storage.getLocalPath(projectId).then(setPath), [projectId]);
  return path ? <OpenReportButton path={path} /> : null;
}

interface CaseRowProps {
  c: CaseResult;
  many?: boolean;
  open: boolean;
  onToggle: () => void;
  issue?: { number: number; url: string };
  canFile?: boolean;
  onTriage?: (t: Triage) => void;
  onDraftBug?: (shots: boolean) => Promise<{ number: number; created: boolean }>;
  publicRepo?: boolean;
}

function CaseRow({ c, many, open, onToggle, issue, canFile, onTriage, onDraftBug, publicRepo }: CaseRowProps) {
  const known = !!c.knownBug && c.status === 'passed';
  const icon = known ? '🐞' : { passed: '✓', failed: '✗', flaky: '≈', skipped: '⏭' }[c.status];
  const cls = known ? 'warn' : { passed: 'ok', failed: 'bad', flaky: 'warn', skipped: '' }[c.status];
  const why = c.status === 'failed' ? explainFailure(c) : null;
  return (
    <div data-testid="result-row">
      <div className={`li click ${c.status === 'failed' ? 'failrow' : ''}`} role="button" tabIndex={0} aria-expanded={open} onClick={onToggle} onKeyDown={(e) => e.key === 'Enter' && onToggle()}>
        <span className={`pill ${cls}`}>{icon}</span>
        <div className="t">
          <b>{c.title}</b>
          {many && <small className="muted">{browserLabel(c.project)}</small>}
          <small>{known ? `known bug: ${c.knownBug} (still failing, as expected)` : c.status}{c.status === 'flaky' ? ' (passed on retry)' : ''}{c.skipReason ? `: ${c.skipReason}` : ''} · {(c.durationMs / 1000).toFixed(1)} s</small>
          {why && <small className="warntext">{c.triage?.by === 'tester' || c.triage?.by === 'healer' ? verdictLabel(c.triage.verdict) : why.label}{issue ? ` · bug #${issue.number}` : ''}</small>}
          {known && issue && <small className="muted">bug #{issue.number}</small>}
        </div>
      </div>
      {open && (
        <div className="casedetail stack">
          {why && (
            <div className="alert warn stack" aria-label="Why it failed">
              <b>{why.label}</b>
              <div>{why.reason}</div>
              <div className="muted">Next: {why.next}</div>
            </div>
          )}
          {c.status === 'failed' && onTriage && <TriageBox c={c} issue={issue} canFile={!!canFile} onTriage={onTriage} onDraftBug={onDraftBug} publicRepo={publicRepo} />}
          {known && issue && (
            <div className="muted">Known bug, tracked in <a href={issue.url} target="_blank" rel="noreferrer">bug #{issue.number}</a>.</div>
          )}
          {c.status === 'failed' && c.knownBug && issue && (
            <div className="alert ok">If the site is really fixed, close <a href={issue.url} target="_blank" rel="noreferrer">bug #{issue.number}</a> and remove test.fail() from the test.</div>
          )}
          {c.error && (
            <details>
              <summary className="muted">Details (error from the test)</summary>
              <pre className="json" aria-label="Error">{shortError(c.error)}</pre>
            </details>
          )}
          {c.aiNote && <div className="alert info">🤖 {c.aiNote}</div>}
          {c.failureShot && (
            <figure style={{ marginTop: 10 }}>
              <figcaption className="muted">Screen at failure</figcaption>
              <RunShot src={c.failureShot} alt={`Screen when ${c.id} failed`} />
            </figure>
          )}
          {c.steps.map((s, i) => (
            <figure key={i}>
              <figcaption className={s.ok ? 'muted' : 'warntext'}>{i + 1}. {s.title} {s.ok ? '✓' : '✗'}</figcaption>
              {s.shot && <RunShot src={s.shot} alt="" lazy />}
            </figure>
          ))}
          {!c.steps.length && !c.failureShot && <div className="muted">No step screenshots for this test.</div>}
        </div>
      )}
    </div>
  );
}

/** Same tests, same place, same settings: after fixing something (or after the healer), run it again. */
/** Plan 1G: what is this failure? A suggestion (from the error or the healer) the tester confirms; a site bug -> draft issue. */
function TriageBox({ c, issue, canFile, onTriage, onDraftBug, publicRepo }: { c: CaseResult; issue?: { number: number; url: string }; canFile: boolean; onTriage: (t: Triage) => void; onDraftBug?: (shots: boolean) => Promise<{ number: number; created: boolean }>; publicRepo?: boolean }) {
  const suggested = suggestVerdict(c);
  const t: Triage | undefined = c.triage ?? (suggested ? { verdict: suggested, by: 'auto' } : undefined);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [shots, setShots] = useState<boolean | null>(null); // null = the default for this repo
  const withShots = shots ?? !publicRepo;
  async function draft(): Promise<void> {
    setBusy(true);
    setErr('');
    try {
      const b = await onDraftBug!(withShots);
      setMsg(b.created ? `Draft bug #${b.number} created on GitHub (labels: qa-forge-bug, draft).` : `Added this run to bug #${b.number}.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="box stack" aria-label="What is it">
      <label className="f">
        What is it?
        <select aria-label="What is it?" value={t?.verdict ?? ''} onChange={(e) => onTriage({ ...c.triage, verdict: e.target.value as Verdict, by: 'tester' })}>
          {!t && <option value="">Choose…</option>}
          {VERDICTS.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}{t?.verdict === v.id && t.by === 'auto' ? ' (suggested)' : t?.verdict === v.id && t.by === 'healer' ? ' (healer says)' : ''}
            </option>
          ))}
        </select>
      </label>
      {t && <div className="muted">{VERDICTS.find((v) => v.id === t.verdict)?.hint}</div>}
      {t?.verdict === 'site-bug' && canFile && onDraftBug && (
        <>
          {issue && <div className="muted">Open issue: <a href={issue.url} target="_blank" rel="noreferrer">bug #{issue.number}</a></div>}
          {msg ? (
            <div className="alert ok" role="status">{msg}</div>
          ) : (
            <button className="btn" onClick={() => void draft()} disabled={busy}>
              {busy ? <><span className="spin" /> Sending…</> : issue ? `🐞 Add this run to bug #${issue.number}` : '🐞 Draft a bug issue on GitHub'}
            </button>
          )}
          {!msg && publicRepo && (
            <div className="alert warn" role="note">
              This tests repo is <b>public</b>: the issue and its screenshots can be seen by anyone. Leave the screenshots out if they show customer data, prices before launch or anything private.
            </div>
          )}
          {!msg && (
            <label className="row" style={{ gap: 6 }}>
              <input type="checkbox" checked={withShots} onChange={(e) => setShots(e.target.checked)} /> Include the screenshots
            </label>
          )}
          {!issue && !msg && <div className="muted">Steps, expected vs actual{withShots ? ' and the screenshots' : ''}, as a draft issue in the tests repo.{withShots ? ` Screenshots go to the branch ${EVIDENCE_BRANCH}, not main.` : ''}</div>}
          {err && <div className="alert bad" role="alert">Could not send: {err}</div>}
        </>
      )}
    </div>
  );
}
