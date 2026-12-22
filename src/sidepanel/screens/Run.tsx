import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GitHubError } from '../../core/github';
import { fetchResults, findRun, newLabel, phaseOf, planRun, planSelection, suiteDefaultsOf, triggerLabel, type RunPlan, type RunRecord, type Selection } from '../../core/runs';
import { syncGitHubRuns } from '../syncRuns';
import { db } from '../../shared/db';
import { useApp } from '../state';
import { LocalProgress, LocalSetup, startLocal, useSession } from './LocalRun';
import type { SpecCase } from '../../core/specPlan';
import { loadTabCases } from '../../core/tabPlan';
import { environmentFor, environmentsOf, loginNote, suiteBlocked } from '../../core/environments';
import { Trends } from './Trends';
import { BROWSERS, browsersLabel, cleanBrowsers, type BrowserKey } from '../../core/browsers';
import { storage } from '../../shared/storage';
import { startCloudRun, startTabRun } from '../runStart';
import { Results } from './RunResults';
import { CloudAccount, LocalAccount, runnerTakesAccount } from '../components/TestAccount';

type View = { kind: 'home' } | { kind: 'consent'; suite: string; sel?: Selection } | { kind: 'run'; id: string } | { kind: 'trends' };

/** Poll interval; tests shorten it via localStorage. */
const pollMs = (): number => {
  try {
    return Number(localStorage.getItem('qfPollMs')) || 4000;
  } catch {
    return 4000;
  }
};

export function RunScreen() {
  const app = useApp();
  const [view, setView] = useState<View>(() => (app.pendingRun ? { kind: 'consent', suite: app.pendingRun.name, sel: app.pendingRun } : { kind: 'home' }));
  useEffect(() => {
    if (app.pendingRun) {
      setView({ kind: 'consent', suite: app.pendingRun.name, sel: app.pendingRun });
      app.runCases(null);
    }
  }, [app.pendingRun, app]);
  if (view.kind === 'consent') return <Consent suite={view.suite} sel={view.sel} onCancel={() => setView({ kind: 'home' })} onStarted={(id) => setView({ kind: 'run', id })} />;
  if (view.kind === 'trends') return <Trends onBack={() => setView({ kind: 'home' })} onOpen={(id) => setView({ kind: 'run', id })} />;
  if (view.kind === 'run') return <RunView key={view.id} id={view.id} onBack={() => setView({ kind: 'home' })} onOpen={(id) => setView({ kind: 'run', id })} />;
  return <RunHome onRun={(suite) => setView({ kind: 'consent', suite })} onOpen={(id) => setView({ kind: 'run', id })} onTrends={() => setView({ kind: 'trends' })} />;
}

function useRuns(projectId: string, tick: unknown): RunRecord[] {
  const app = useApp();
  const [runs, setRuns] = useState<RunRecord[]>([]);
  useEffect(() => {
    let alive = true;
    void db.listRuns(projectId).then((r) => alive && setRuns(r));
    // G1: also the runs started outside this panel (nightly, pull requests, other testers).
    const p = app.active;
    if (app.gh && p && !p.local && p.id === projectId) {
      void syncGitHubRuns(app.gh, p, 5, suiteDefaultsOf(app.data?.manifest)).then(
        (n) => n && alive && void db.listRuns(projectId).then((r) => alive && setRuns(r)),
        () => undefined,
      );
    }
    return () => {
      alive = false;
    };
  }, [projectId, tick, app.gh, app.active]);
  return runs;
}

function RunHome({ onRun, onOpen, onTrends }: { onRun: (s: string) => void; onOpen: (id: string) => void; onTrends: () => void }) {
  const app = useApp();
  const d = app.data!;
  const runs = useRuns(app.active!.id, d);
  const suites = Object.entries(d.suites.suites);

  return (
    <div className="stack">
      <h2>Run a suite</h2>
      <p className="muted">Runs the project's Playwright tests in GitHub Actions. You confirm what runs and where before anything starts.</p>
      <div className="list">
        {suites.map(([name, def]) => {
          let plan: RunPlan | null = null;
          try {
            plan = planRun(d.testCases, d.suites, name, app.active!.baseUrl);
          } catch {
            /* unknown */
          }
          return (
            <div key={name} className="li">
              <div className="t">
                <b>{name}</b>
                <small>{def.description ?? def.grep} · {plan?.automated.length ?? 0} automated{plan?.manual.length ? ` · ${plan.manual.length} manual` : ''}</small>
              </div>
              <button className="btn sm primary" onClick={() => onRun(name)} disabled={!plan?.automated.length} aria-label={`Run ${name}`}>▶ Run</button>
            </div>
          );
        })}
        {!suites.length && <div className="li muted">No suites yet. Build one in the Library.</div>}
      </div>

      <div className="row">
        <h3 className="grow">Recent runs</h3>
        {runs.some((r) => r.status === 'completed' && r.results) && <button className="btn sm" onClick={onTrends}>📈 Trends</button>}
      </div>
      {!runs.length && <p className="muted">No runs yet.</p>}
      <div className="list">
        {runs.slice(0, 15).map((r) => (
          <div key={r.id} className="li click" role="button" tabIndex={0} onClick={() => onOpen(r.id)} onKeyDown={(e) => e.key === 'Enter' && onOpen(r.id)}>
            <div className="t">
              <b>{r.suite}{r.trigger && r.trigger !== 'qa-forge' ? <span className="pill" style={{ marginLeft: 6 }}>{triggerLabel(r.trigger)}</span> : null}</b>
              <small>{new Date(r.startedAt).toLocaleString()} · {hostOf(r.baseUrl || app.active!.baseUrl)}{r.trigger && r.by ? ` · ${r.by}` : ''}</small>
            </div>
            <StatusPill r={r} />
          </div>
        ))}
      </div>
    </div>
  );
}

function StatusPill({ r }: { r: RunRecord }) {
  if (r.status === 'completed' && r.results) {
    const t = r.results.totals;
    // Phase 2.1: clean passes of the tests that ran (known bugs and flaky shown apart, as in every report)
    const clean = t.passed - (t.knownBug ?? 0);
    return <span className={`pill ${t.failed ? 'bad' : t.flaky || t.knownBug ? 'warn' : 'ok'}`}>{clean}/{t.total - t.skipped} passed{t.knownBug ? ` · 🐞${t.knownBug}` : ''}{t.flaky ? ` · ${t.flaky} flaky` : ''}</span>;
  }
  if (r.status === 'completed') return <span className={`pill ${r.conclusion === 'success' ? 'ok' : 'bad'}`}>{r.conclusion}</span>;
  if (r.status === 'error') return <span className="pill bad">error</span>;
  return <span className="pill brand"><span className="spin" /> {r.status.replace('_', ' ')}</span>;
}

const hostOf = (u: string): string => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

/** Permission screen: nothing runs until the user confirms exactly what and where. */
function Consent({ suite, sel, onCancel, onStarted }: { suite: string; sel?: Selection; onCancel: () => void; onStarted: (id: string) => void }) {
  const app = useApp();
  const p = app.active!;
  const d = app.data!;
  // G9: named environments from qa-forge.project.json ("Other address" = type a URL).
  const envs = useMemo(() => environmentsOf(d.manifest, p.baseUrl), [d.manifest, p.baseUrl]);
  const [target, setTarget] = useState(envs[0]?.baseUrl ?? p.baseUrl);
  const [other, setOther] = useState(false);
  const env = other ? environmentFor(envs, target) : environmentFor(envs, target) ?? envs[0];
  const blocked = sel ? null : suiteBlocked(env, suite);
  const [allowDestructive, setAllowDestructive] = useState(false);
  // G11: browsers, starting from the suite's own (suites.json "browsers"), else Desktop Chrome.
  const [browsers, setBrowsers] = useState<BrowserKey[]>(() => {
    const own = sel ? [] : cleanBrowsers(d.suites.suites[suite]?.browsers);
    return own.length ? own : ['chromium'];
  });
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [mode, setMode] = useState<'cloud' | 'local' | 'tab'>('cloud');
  // In this Chrome (plan 1C): which of the chosen tests the extension can run itself.
  const [tabPlan, setTabPlan] = useState<{ runnable: SpecCase[]; notHere: { id: string; title: string; reason: string }[] } | null>(null);
  const [tabErr, setTabErr] = useState<string | null>(null);
  const [local, setLocal] = useState<{ path: string; ok: boolean; pull: boolean; headed: boolean; useChrome: boolean; envKeys?: string[]; runnerVersion?: string }>({ path: '', ok: false, pull: true, headed: true, useChrome: true });
  const onLocalReady = useCallback((r: typeof local) => setLocal(r), []);

  const isProd = env?.production;
  const plan = useMemo(() => (sel ? planSelection(d.testCases, sel, target, allowDestructive, isProd) : planRun(d.testCases, d.suites, suite, target, allowDestructive, isProd)), [d, suite, sel, target, allowDestructive, isProd]);
  const prod = plan.environment === 'production';
  // In this Chrome only the tests it can run itself are run.
  const runCount = mode === 'tab' ? (tabPlan?.runnable ?? []).filter((c) => plan.automated.some((t) => t.id === c.id)).length : plan.automated.length;
  // In this Chrome, everything runs in this desktop Chrome.
  const runBrowsers: BrowserKey[] = mode === 'tab' ? ['chromium'] : browsers;

  useEffect(() => {
    if (mode !== 'tab' || tabPlan || !app.gh) return;
    setTabErr(null);
    void loadTabCases(app.gh, p, [...plan.automated, ...plan.manual]).then(setTabPlan, (e: Error) => setTabErr(e.message));
  }, [mode, tabPlan, app.gh, p, plan]);
  // G7: tests that start signed in need the test account (GitHub secrets / .env).
  const loginCases = plan.automated.filter((t) => t.login).length;
  const [secrets, setSecrets] = useState<string[] | null | undefined>(undefined);
  useEffect(() => {
    if (!loginCases || !app.gh || secrets !== undefined) return;
    void app.gh.listSecretNames(p.owner, p.repo).then(setSecrets);
  }, [loginCases, app.gh, p, secrets]);
  const login = loginNote(loginCases, mode, secrets);
  // Tests that would change real data: only these are affected by the "@destructive" option.
  const destructive = useMemo(() => {
    const mk = (allow: boolean): RunPlan => (sel ? planSelection(d.testCases, sel, target, allow, isProd) : planRun(d.testCases, d.suites, suite, target, allow, isProd));
    const withAllow = new Set(mk(true).excluded.map((t) => t.id));
    return mk(false).excluded.filter((t) => !withAllow.has(t.id));
  }, [d, sel, suite, target, isProd]);

  async function start(): Promise<void> {
    if (!app.gh) return;
    setBusy(true);
    setErr(null);
    const label = newLabel(suite);
    const rec: RunRecord = {
      id: `run_${Date.now().toString(36)}`,
      projectId: p.id,
      suite,
      grep: plan.grep,
      grepInvert: plan.grepInvert,
      baseUrl: target === p.baseUrl ? '' : target,
      environment: plan.environment,
      envName: env?.name,
      browsers: runBrowsers,
      // One result per test per browser.
      expectedCases: plan.automated.length * Math.max(1, runBrowsers.length),
      label,
      mode,
      rawGrep: !!plan.rawGrep,
      selected: plan.automated.map((t) => ({ id: t.id, title: t.title })),
      manualCases: plan.manual.map((t) => ({ id: t.id, title: t.title })),
      by: app.user?.login,
      status: 'starting',
      startedAt: Date.now(),
    };
    try {
      if (mode === 'tab') {
        const allowed = new Set(plan.automated.map((t) => t.id));
        const cases = (tabPlan?.runnable ?? []).filter((c) => allowed.has(c.id));
        onStarted(await startTabRun({ ...rec, expectedCases: cases.length }, { baseUrl: target, cases, production: prod, allowDestructive, profile: d.manifest?.siteProfile }));
      } else if (mode === 'local') {
        await startLocal(rec, { ...plan, browsers: runBrowsers }, local);
        onStarted(rec.id);
      } else {
        onStarted(await startCloudRun(app.gh, p, { ...plan, baseUrl: rec.baseUrl, browsers: runBrowsers }, rec));
      }
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <button className="linkbtn" onClick={onCancel}>← Suites</button>
      <h2>Run “{suite}”?</h2>
      <div className="box stack">
        <div className="row"><span className="muted" style={{ width: 96 }}>Tests</span><span><b>{plan.automated.length} automated</b>{plan.automated.length > 0 && plan.automated.length <= 15 && <span className="muted"> ({plan.automated.map((t) => t.id).join(', ')})</span>}</span></div>
        {plan.manual.length > 0 && (
          <div className="row"><span className="muted" style={{ width: 96 }}>Manual</span><span>{plan.manual.length} skipped in the cloud ({plan.manual.map((m) => m.id).join(', ')})</span></div>
        )}
        <div className="row">
          <span className="muted" style={{ width: 96 }}>Website</span>
          <b className="grow">{env ? `${env.name} · ` : ''}{hostOf(target)}</b>
          <span className={`pill ${prod ? 'bad' : 'ok'}`}>{prod ? 'production' : 'test environment'}</span>
        </div>
        <div className="row"><span className="muted" style={{ width: 96 }}>Browsers</span><span>{browsersLabel(runBrowsers)}</span></div>
        <div className="row"><span className="muted" style={{ width: 96 }}>Where</span><span>{mode === 'cloud' ? `GitHub Actions in ${p.id} (headless; video + trace kept for failures)` : mode === 'tab' ? 'This Chrome: a "QA Forge" tab group in its own window (keep working in your tabs; screenshots of every step)' : 'This PC, with the QA Forge Runner (you can watch the browser)'}</span></div>
      </div>

      <div className="seg" role="group" aria-label="Where to run">
        <button aria-pressed={mode === 'cloud'} onClick={() => setMode('cloud')}>☁ GitHub Actions</button>
        <button aria-pressed={mode === 'local'} onClick={() => setMode('local')}>🖥 On this PC (watch)</button>
        <button aria-pressed={mode === 'tab'} onClick={() => setMode('tab')}>🧩 In this Chrome</button>
      </div>
      {mode === 'tab' ? (
        <div className="muted">In this Chrome, tests run in this desktop Chrome. For phones, Safari or Firefox, run on GitHub Actions or on this PC.</div>
      ) : (
        <div className="stack" role="group" aria-label="Browsers">
          <span className="muted">Browsers</span>
          <div className="chips">
            {BROWSERS.map((b) => (
              <label key={b.key} className="chk chip">
                <input type="checkbox" checked={browsers.includes(b.key)} onChange={(e) => { const next = cleanBrowsers(e.target.checked ? [...browsers, b.key] : browsers.filter((x) => x !== b.key)); setBrowsers(next.length ? next : ['chromium']); setOk(false); }} /> {b.label}
              </label>
            ))}
          </div>
          {browsers.length > 1 && <div className="muted">Each test runs in all {browsers.length} browsers ({plan.automated.length * browsers.length} results).</div>}
        </div>
      )}
      {mode === 'local' && <LocalSetup projectId={p.id} onReady={onLocalReady} />}
      {mode === 'tab' && <TabRunInfo plan={tabPlan} err={tabErr} automatedIds={plan.automated.map((t) => t.id)} />}

      <div className="seg" role="group" aria-label="Environment">
        {envs.map((e) => (
          <button key={e.name} aria-pressed={!other && env?.name === e.name} onClick={() => { setOther(false); setTarget(e.baseUrl); setOk(false); setAllowDestructive(false); }}>
            {e.production ? '🛡 ' : ''}{e.name}
          </button>
        ))}
        <button aria-pressed={other} onClick={() => { setOther(true); setOk(false); }}>Other address</button>
      </div>
      {other && (
        <label className="f">
          Website address
          <input value={target} onChange={(e) => { setTarget(e.target.value); setOk(false); }} spellCheck={false} aria-label="Website address" />
        </label>
      )}
      {env?.note && <div className="muted">{env.note}</div>}
      {envs.length < 2 && <div className="muted">Add staging or other environments in Settings → Environments.</div>}
      {blocked && <div className="alert bad" role="alert">{blocked}</div>}

      {prod ? (
        <div className="alert warn">
          🛡 Production guard: tests tagged <b>@payment</b> never run here{allowDestructive ? '' : <>, and tests tagged <b>@destructive</b> (they change real data) are left out</>}.
          {plan.excluded.length > 0 && <> Excluded: {plan.excluded.map((t) => t.id).join(', ')}.</>} Real orders are never placed.
        </div>
      ) : (
        <div className="alert info">Test environment: all tests in the suite run.</div>
      )}
      {prod && destructive.length > 0 && (
        <label className="chk">
          <input type="checkbox" checked={allowDestructive} onChange={(e) => setAllowDestructive(e.target.checked)} />
          Also run the {destructive.length} test{destructive.length > 1 ? 's' : ''} tagged @destructive ({destructive.map((t) => t.id).join(', ')}): they create or change real data on the live site (e.g. account details, saved addresses, reviews). Leave this off unless you mean it.
        </label>
      )}

      {mode === 'cloud' && app.gh && (
        <CloudAccount gh={app.gh} owner={p.owner} repo={p.repo} loginCases={loginCases} secrets={secrets} envName={env?.name} production={prod} onSaved={() => void app.gh!.listSecretNames(p.owner, p.repo).then(setSecrets)} />
      )}
      {mode === 'local' && local.ok && (
        <LocalAccount projectId={p.id} loginCases={loginCases} envKeys={local.envKeys} envName={env?.name} runnerOld={!runnerTakesAccount(local.runnerVersion)} />
      )}
      {login && mode === 'tab' && (
        <div className="alert warn" role="note" aria-label="Test account">
          🔑 {login}
        </div>
      )}

      <label className="chk">
        <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
        I confirm running {runCount} test{runCount === 1 ? '' : 's'}{runBrowsers.length > 1 ? ` in ${runBrowsers.length} browsers` : ''} against {hostOf(target)}
      </label>
      {err && <div className="alert bad" role="alert">{err}</div>}
      <div className="row">
        <button className="btn grow" onClick={onCancel}>Cancel</button>
        <button className="btn primary grow" disabled={!ok || busy || !!blocked || !plan.automated.length || (mode === 'local' && !local.ok) || (mode === 'tab' && !tabPlan?.runnable.some((c) => plan.automated.some((t) => t.id === c.id)))} onClick={() => void start()}>
          {busy ? <span className="spin" /> : '▶ Start run'}
        </button>
      </div>
    </div>
  );
}

/** Live progress (polls GitHub) and then results. Resumes polling if the panel was closed. */
function RunView({ id, onBack, onOpen }: { id: string; onBack: () => void; onOpen: (id: string) => void }) {
  const app = useApp();
  const p = app.active!;
  const [r, setR] = useState<RunRecord | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    void db.getRun(id).then((x) => alive.current && setR(x ?? null));
    return () => {
      alive.current = false;
    };
  }, [id]);

  // Local runs have no polling: reload the record whenever the runner session changes.
  const local = useSession();
  useEffect(() => {
    if (local?.runId === id) void db.getRun(id).then((x) => alive.current && x && setR(x));
  }, [local, id]);

  const status = r?.status;
  // Tab-group runs: the service worker writes progress into the run record.
  useEffect(() => {
    if (r?.mode !== 'tab' || status === 'completed' || status === 'error') return;
    const t = setInterval(() => void db.getRun(id).then((x) => alive.current && x && setR(x)), 1000);
    return () => clearInterval(t);
  }, [r?.mode, status, id]);
  useEffect(() => {
    if (!r || r.mode === 'local' || r.mode === 'tab' || !app.gh || status === 'completed' || status === 'error') return;
    const gh = app.gh;
    let stop = false;
    const update = async (patch: Partial<RunRecord>): Promise<void> => {
      const cur = (await db.getRun(id)) ?? r;
      const next = { ...cur, ...patch };
      await db.putRun(next);
      if (alive.current) setR(next);
    };
    (async () => {
      while (!stop && alive.current) {
        const cur = (await db.getRun(id))!;
        try {
          if (!cur.ghRunId) {
            const found = await findRun(gh, p, cur.label, cur.startedAt);
            if (found) await update({ ghRunId: found.id, htmlUrl: found.html_url, status: found.status === 'in_progress' ? 'in_progress' : 'queued' });
            else if (Date.now() - cur.startedAt > 3 * 60_000) await update({ status: 'error', error: 'GitHub accepted the request but no run appeared within 3 minutes. Check the Actions tab of the repo.' });
          } else {
            const run = await gh.getRun(p.owner, p.repo, cur.ghRunId);
            if (run.status === 'completed') {
              await update({ status: 'completed', conclusion: run.conclusion, phase: 'Collecting results', finishedAt: Date.now() });
              try {
                const results = await fetchResults(gh, p, cur.ghRunId);
                await update({ results: { ...results, commit: run.head_sha }, phase: '' });
              } catch (e) {
                await update({ error: (e as Error).message, phase: '' });
              }
              break;
            }
            const jobs = await gh.getRunJobs(p.owner, p.repo, cur.ghRunId);
            await update({ status: run.status === 'in_progress' ? 'in_progress' : 'queued', phase: phaseOf(jobs) });
          }
        } catch (e) {
          if (e instanceof GitHubError && e.code === 'GH_AUTH') {
            await update({ status: 'error', error: 'GitHub sign-in expired while waiting. Reconnect in Settings; the run keeps going on GitHub.' });
            break;
          }
          // Transient network error: keep polling.
        }
        await new Promise((res) => setTimeout(res, pollMs()));
      }
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // `!!r`: start polling once the run record has loaded (it's null on the first render).
  }, [id, !!r, status === 'completed' || status === 'error', app.gh]);

  // G1: a finished run from GitHub (nightly, pull request…) opened before its results were read.
  useEffect(() => {
    if (!r || !app.gh || r.status !== 'completed' || r.results || r.error || !r.ghRunId || r.mode === 'local' || r.mode === 'tab') return;
    void fetchResults(app.gh, p, r.ghRunId).then(
      async (res) => {
        const next = { ...r, results: res, expectedCases: r.expectedCases || res.totals.total };
        await db.putRun(next);
        if (alive.current) setR(next);
      },
      async (e: Error) => {
        const next = { ...r, error: e.message };
        await db.putRun(next);
        if (alive.current) setR(next);
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r?.id, r?.status, !!r?.results, app.gh]);

  if (!r) return <p className="muted"><span className="spin" /> Loading run…</p>;
  const done = r.status === 'completed' || r.status === 'error';

  return (
    <div className="stack">
      <button className="linkbtn" onClick={onBack}>← Suites & runs</button>
      <div className="row">
        <h2 className="grow" style={{ margin: 0 }}>{r.suite}</h2>
        <StatusPill r={r} />
      </div>
      <div className="muted">
        {new Date(r.startedAt).toLocaleString()} · {r.envName ? `${r.envName} · ` : ''}{hostOf(r.baseUrl || p.baseUrl)} ({r.environment}) · {r.mode === 'local' ? 'this PC' : r.mode === 'tab' ? 'this Chrome' : 'GitHub Actions'}
        {r.htmlUrl && <> · <a href={r.htmlUrl} target="_blank" rel="noreferrer">open on GitHub</a></>}
      </div>

      {!done && r.mode === 'local' && <LocalProgress runId={r.id} />}
      {!done && r.mode === 'tab' && (
        <div className="box stack" aria-live="polite">
          <div className="row">
            <span className="spin" />
            <b className="grow">In this Chrome: {r.results?.cases.length ?? 0}/{r.expectedCases} tests · {r.phase}</b>
            <button className="btn sm danger" onClick={() => void chrome.runtime.sendMessage({ type: 'TAB_RUN_STOP' })}>■ Stop</button>
          </div>
          <div className="muted">A Chrome window with a purple "QA Forge" tab group runs the tests; Chrome shows "QA Forge started debugging this browser" while it runs. Keep working in your own tabs.</div>
          {(r.results?.cases ?? []).map((c) => <div key={c.id} className="li"><span className={`pill ${c.status === 'passed' ? 'ok' : c.status === 'failed' ? 'bad' : ''}`}>{c.status}</span> {c.title}</div>)}
        </div>
      )}
      {!done && r.mode !== 'local' && r.mode !== 'tab' && (
        <div className="box stack" aria-live="polite">
          <div className="row"><span className="spin" /> <b>{r.phase || (r.ghRunId ? r.status.replace('_', ' ') : 'Starting the workflow…')}</b></div>
          <div className="bar"><i className="indeterminate" /></div>
          <div className="muted">GitHub runs the browser on its servers. Results, step screenshots, and video/trace for failures appear here when it finishes (usually 2–4 minutes). You can close the panel; this resumes when you come back.</div>
          {r.ghRunId && (
            <button className="btn sm danger" onClick={async () => { await app.gh!.cancelRun(p.owner, p.repo, r.ghRunId!).catch(() => undefined); }}>■ Cancel run</button>
          )}
        </div>
      )}

      {(r.notices ?? []).map((n, i) => <div key={i} className="alert warn">{n}</div>)}
      {r.error && <div className="alert bad" role="alert">{r.error}</div>}
      {done && <RunAgain r={r} onOpen={onOpen} />}
      {r.results && (done || r.mode !== 'tab') && <Results r={r} />}
      {r.status === 'completed' && !r.results && !r.error && <p className="muted"><span className="spin" /> Downloading results…</p>}
    </div>
  );
}

function RunAgain({ r, onOpen }: { r: RunRecord; onOpen: (id: string) => void }) {
  const app = useApp();
  const p = app.active!;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const local = r.mode === 'local';

  async function again(): Promise<void> {
    setBusy(true);
    setErr(null);
    try {
      const plan = { suite: r.suite, grep: r.grep, grepInvert: r.grepInvert, baseUrl: r.baseUrl, environment: r.environment, automated: [], manual: [], excluded: [], rawGrep: r.rawGrep, browsers: cleanBrowsers(r.browsers) } as RunPlan;
      const rec: RunRecord = { id: `run_${Date.now().toString(36)}`, projectId: r.projectId, suite: r.suite, grep: r.grep, grepInvert: r.grepInvert, baseUrl: r.baseUrl, environment: r.environment, expectedCases: r.expectedCases, label: newLabel(r.suite), mode: r.mode, rawGrep: r.rawGrep, browsers: r.browsers, envName: r.envName, status: 'starting', startedAt: Date.now() };
      if (r.mode === 'tab') {
        await startTabRun(rec, { baseUrl: r.baseUrl || p.baseUrl, cases: r.tabCases ?? [], production: r.environment === 'production', allowDestructive: !(r.grepInvert ?? '').includes('@destructive'), profile: app.data?.manifest?.siteProfile });
      } else if (local) {
        const path = await storage.getLocalPath(p.id);
        if (!path) throw new Error('Set the project folder first (Run → 🖥 On this PC).');
        await startLocal(rec, plan, { path, pull: true, headed: r.localOpts?.headed ?? true, useChrome: r.localOpts?.useChrome ?? true });
      } else {
        if (!app.gh) throw new Error('Connect GitHub first.');
        await startCloudRun(app.gh, p, plan, rec);
      }
      onOpen(rec.id);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="row" style={{ flexWrap: 'wrap' }}>
      <button className="btn primary" onClick={() => void again()} disabled={busy}>{busy ? <span className="spin" /> : `↻ Run again ${r.mode === 'tab' ? 'in this Chrome' : local ? 'on this PC' : 'in GitHub Actions'}`}</button>
      <span className="muted grow">Same {r.expectedCases} test{r.expectedCases === 1 ? '' : 's'}, same settings.</span>
      {err && <div className="alert bad" role="alert" style={{ width: '100%' }}>{err}</div>}
    </div>
  );
}

/** In this Chrome (plan 1C): what will run in the tab group, and what needs the runner or GitHub. */
function TabRunInfo({ plan, err, automatedIds }: { plan: { runnable: SpecCase[]; notHere: { id: string; title: string; reason: string }[] } | null; err: string | null; automatedIds: string[] }) {
  if (err) return <div className="alert bad">{err}</div>;
  if (!plan) return <div className="muted"><span className="spin" /> Reading the tests from the repo…</div>;
  const here = plan.runnable.filter((c) => automatedIds.includes(c.id));
  return (
    <section className="box stack" aria-label="In this Chrome">
      <b>{here.length} test{here.length === 1 ? '' : 's'} can run in this Chrome</b>
      <div className="muted">They open in a new window with a purple "QA Forge" tab group: real clicks and typing, a screenshot after every step. Your own tabs are not touched.</div>
      {plan.notHere.length > 0 && (
        <details>
          <summary className="muted">{plan.notHere.length} need the runner or GitHub</summary>
          <ul>{plan.notHere.map((n) => <li key={n.id}><b>{n.id}</b> {n.title}: <span className="muted">{n.reason}</span></li>)}</ul>
        </details>
      )}
    </section>
  );
}
