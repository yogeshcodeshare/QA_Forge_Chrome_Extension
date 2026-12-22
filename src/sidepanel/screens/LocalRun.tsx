import { folderProblem } from '../../core/setup';
import { sessionAccount } from '../components/TestAccount';
import { currentOs, runnerInstaller, terminalName } from '../../shared/os';
import { useEffect, useState } from 'react';
import { browsersParam, cleanBrowsers } from '../../core/browsers';
import { SETUP } from '../../core/failure';
import { setLocalAi } from '../../ai/providers';
import { applyEvent, healTarget, LocalRunner, type ChangedFile, type LiveTest, type LocalChanges, type RunnerEvent } from '../../core/local';
import { healBranch, openHealPr, type AgentKind, type HealPrResult } from '../../core/healPr';
import { verdictFromHealer, verdictLabel, type Verdict } from '../../core/triage';
import { parseResults, type CaseResult, type RunPlan, type RunRecord } from '../../core/runs';
import { db } from '../../shared/db';
import { storage } from '../../shared/storage';
import { isReleaseBuild, useLocalEnv } from '../components/localEnv';
import { useApp } from '../state';

/**
 * Local mode: the QA Forge Runner on this PC runs the project's Playwright tests in a visible
 * browser window. One runner connection and one active session per panel (closing the panel stops it).
 */
export const runner = new LocalRunner();
// G15: the AI features can use Claude Code / Codex on this PC through the runner (no API key).
setLocalAi((cli, req, model) => runner.askAi({ cli, system: req.system, user: req.user, json: req.json, webSearch: req.webSearch, model: model || undefined, ...(req.images?.length ? { images: req.images.slice(0, 16) } : {}) }),
  async () => {
    const h = (await runner.hello()) as { claude?: boolean; codex?: boolean };
    return { claude: !!h.claude, codex: !!h.codex };
  },
);

interface Session {
  runId: string;
  projectPath: string;
  tests: LiveTest[];
  total: number;
  log: string[];
  done: boolean;
  error?: string;
  /** Failed tests' screenshots sent by the runner before the results. */
  shots?: Extract<RunnerEvent, { type: 'shot' }>[];
}

/** Put the runner's screenshots back on the failed tests: per step, and the screen at failure. */
export function withShots<T extends { cases: CaseResult[] }>(res: T, shots: { title: string; project: string; name: string; contentType: string; data: string }[]): T {
  for (const c of res.cases) {
    for (const s of shots.filter((x) => x.title === c.title && x.project === c.project)) {
      const url = `data:${s.contentType};base64,${s.data}`;
      if (s.name === 'screenshot') c.failureShot ??= url;
      else {
        const step = c.steps.find((st) => `step: ${st.title}` === s.name);
        if (step) step.shot = url;
      }
    }
  }
  return res;
}
let session: Session | null = null;
const subs = new Set<(s: Session | null) => void>();
const emit = (): void => subs.forEach((f) => f(session ? { ...session } : null));

export function useSession(): Session | null {
  const [s, setS] = useState<Session | null>(session);
  useEffect(() => {
    subs.add(setS);
    return () => void subs.delete(setS);
  }, []);
  return s;
}

/** Runner status + project folder, shown in the permission screen when "On this PC" is chosen. */
/** Failures that come from this PC's setup (missing Playwright downloads), not from the tests or the site. */
// One list of "couldn't start the browser" errors, shared with the failure explanations.
export const SETUP_ERROR = SETUP;

export function LocalSetup({ projectId, onReady }: { projectId: string; onReady: (r: { path: string; ok: boolean; pull: boolean; headed: boolean; useChrome: boolean; envKeys?: string[]; runnerVersion?: string }) => void }) {
  const env = useLocalEnv(projectId);
  const { state, hello, runnerMsg, check, path, job } = env;
  // On by default: a folder older than GitHub ran old tests, or none ("0/0 passed").
  const [pull, setPull] = useState(true);
  const [headed, setHeaded] = useState(true);
  const [useChrome, setUseChrome] = useState(true);
  const [copied, setCopied] = useState(false);
  const app = useApp();
  const repo = app.active && !app.active.local ? `${app.active.owner}/${app.active.repo}` : '';
  const needsBrowser = env.missing.includes('chromium') && !(env.chromeOk && useChrome);

  useEffect(() => onReady({ path, ok: state === 'ok' && !!check?.ok, pull, headed, useChrome: useChrome && env.chromeOk, envKeys: check?.envKeys, runnerVersion: hello?.version }), [path, state, check, pull, headed, useChrome, env.chromeOk, onReady, hello?.version]);

  return (
    <div className="box stack" aria-label="Local runner">
      <div className="row">
        <b className="grow">QA Forge Runner on this PC</b>
        {state === 'ok' ? <span className="pill ok">connected</span> : <button className="btn sm" onClick={() => void env.connect()} disabled={state === 'connecting'}>{state === 'connecting' ? <span className="spin" /> : 'Connect'}</button>}
      </div>
      {hello && <div className="muted">Runner {hello.version} · Node {hello.node}</div>}
      {runnerMsg && <div className="alert warn">{runnerMsg}</div>}
      {(state === 'missing' || runnerMsg) && (
        <div className="stack">
          <div className="muted">One-time setup (needs Node.js 20+, no admin rights). {isReleaseBuild() ? (runnerInstaller(currentOs()) ? <>In the QA Forge folder you unzipped, double-click <b>{runnerInstaller(currentOs())}</b>, or run this there in {terminalName(currentOs())}:</> : <>Open {terminalName(currentOs())} in the QA Forge folder you unzipped and run:</>) : <>Open <b>{terminalName(currentOs())}</b>, paste this and press Enter:</>}</div>
          <pre className="json" style={{ whiteSpace: 'pre-wrap' }} aria-label="Runner install command">{env.installCmd}</pre>
          <button className="btn sm" onClick={() => void navigator.clipboard.writeText(env.installCmd).then(() => setCopied(true))}>{copied ? '✓ Copied' : '📋 Copy command'}</button>
          <div className="muted">It should print "QA Forge Runner installed". Then press <b>Connect</b> again (no reload needed).</div>
        </div>
      )}
      {state === 'ok' && (
        <>
          <div className="muted">Tests run from a copy of the project repo on this PC (that's where the Playwright code is). Choose it, or let QA Forge set it up.</div>
          <label className="f">
            Project folder on this PC
            <div className="row" style={{ marginTop: 3 }}>
              <input className="grow" style={{ marginTop: 0 }} value={path} onChange={(e) => { env.setPath(e.target.value); env.setCheck(null); }} placeholder="e.g. C:\work\your-project-tests" spellCheck={false} />
              <button type="button" className="btn sm" disabled={!!job} onClick={() => void env.browse()}>📁 Browse…</button>
            </div>
          </label>
          <button className="btn sm" onClick={() => void env.doCheck(path)} disabled={!path.trim() || !!job}>Check folder</button>
          {repo && !check?.ok && (
            <div className="box stack" aria-label="Set up the project on this PC">
              <b>Don't have the project on this PC yet?</b>
              <div className="muted">QA Forge can download it for you: choose where to put it, and it runs <code>git clone {repo}</code>, <code>npm ci</code> and installs Playwright's video recorder. Takes 1–3 minutes. For a private repo, Git may ask you to sign in to GitHub once.</div>
              <button className="btn sm" disabled={!!job} onClick={() => void env.setUp(repo)}>⬇ Set it up for me</button>
            </div>
          )}
          {check && (check.ok ? (
            <div className="alert ok">✓ {check.name || 'Project'} · branch {check.branch || '?'} @ {check.commit || '?'}{check.dirty ? ' · has local changes' : ''}</div>
          ) : (
            <div className="alert bad">{folderProblem(check.reason ?? '', repo)}</div>
          ))}
          {check?.ok && env.missing.length > 0 && (
            <div className="alert warn stack" aria-label="Browser tools">
              <div>Not on this PC yet: {env.missing.map((m) => (m === 'ffmpeg' ? 'video recorder (ffmpeg, for videos of failed tests)' : "Playwright's own browser")).join(' and ')}. Tests still run{env.missing.includes('ffmpeg') ? ' (without videos)' : ''}{needsBrowser ? ' only with "Use my installed Google Chrome"' : ''}.</div>
              <button className="btn sm" disabled={!!job} onClick={() => void env.installTools()}>⬇ Install browser tools (one time)</button>
            </div>
          )}
          <JobLog job={job} log={env.jobLog} err={env.jobErr} />
          <label className="chk"><input type="checkbox" checked={headed} onChange={(e) => setHeaded(e.target.checked)} /> Show the browser window (watch it run)</label>
          {check?.ok && check.chrome && (check.channelSupport ? (
            <label className="chk"><input type="checkbox" checked={useChrome} onChange={(e) => setUseChrome(e.target.checked)} /> Use my installed Google Chrome (recommended if Playwright's own browser doesn't open on this PC)</label>
          ) : (
            <div className="muted">To run in your installed Chrome, update <code>playwright.config.ts</code> from the standard template (PW_CHANNEL).</div>
          ))}
          <label className="chk"><input type="checkbox" checked={pull} onChange={(e) => setPull(e.target.checked)} /> Get the latest tests first (git pull --ff-only)</label>
        </>
      )}
    </div>
  );
}

/** Progress of a setup job (clone, install tools). */
export function JobLog({ job, log, err, onStop }: { job: string | null; log: string[]; err: string; onStop?: () => void }) {
  return (
    <>
      {job && (
        <div className="stack" aria-live="polite">
          <div className="row">
            <span className="spin" /> <b className="grow">{job}</b>
            {onStop && <button type="button" className="btn sm danger" onClick={onStop}>■ Stop</button>}
          </div>
          <pre className="agentlog">{log.slice(-10).join('\n') || 'Starting…'}</pre>
        </div>
      )}
      {err && <div className={`alert ${/^Stopped\./.test(err) ? 'warn' : 'bad'}`} role="alert">{err}</div>}
    </>
  );
}

export async function startLocal(rec: RunRecord, plan: RunPlan, opts: { path: string; pull: boolean; headed: boolean; useChrome?: boolean }): Promise<void> {
  const account = sessionAccount(rec.projectId); // typed in this panel session; memory only
  session = { runId: rec.id, projectPath: opts.path, tests: [], total: 0, log: [], done: false };
  emit();
  await db.putRun({ ...rec, mode: 'local', status: 'in_progress', phase: 'Starting the browser', localOpts: { headed: opts.headed, useChrome: !!opts.useChrome } });
  runner.run({ projectPath: opts.path, grep: plan.grep, grepInvert: plan.grepInvert || undefined, baseUrl: rec.baseUrl || undefined, headed: opts.headed, pull: opts.pull, useChrome: opts.useChrome, browsers: browsersParam(cleanBrowsers(rec.browsers)) || undefined, account }, (e: RunnerEvent) => void onEvent(rec.id, e));
}

async function onEvent(runId: string, e: RunnerEvent): Promise<void> {
  if (!session || session.runId !== runId) return;
  if (e.type === 'event') {
    if (e.ev === 'begin') session.total = e.total;
    session.tests = applyEvent(session.tests, e);
    const running = session.tests.find((t) => t.status === 'running');
    const cur = await db.getRun(runId);
    if (cur) await db.putRun({ ...cur, phase: running ? `Running ${running.title.slice(0, 60)}` : 'Running tests' });
  } else if (e.type === 'log') {
    session.log = [...session.log.slice(-40), e.text];
  } else if (e.type === 'shot') {
    session.shots = [...(session.shots ?? []), e];
  } else if (e.type === 'notice') {
    const cur = await db.getRun(runId);
    if (cur) await db.putRun({ ...cur, notices: [...(cur.notices ?? []), e.text] });
  } else if (e.type === 'done' || e.type === 'error') {
    session.done = true;
    const cur = await db.getRun(runId);
    if (cur) {
      if (e.type === 'done' && e.results && parseResults(e.results).totals.total === 0) {
        const msg = `No tests were found for this run in your project folder (${session.projectPath}). Usually the folder is older than GitHub${(e as { stale?: boolean }).stale ? ' and could not be updated (it has local changes: see the log)' : ''}, or the tests' tags don't match the suite.`;
        session.error = msg;
        await db.putRun({ ...cur, status: 'error', error: msg, finishedAt: Date.now() });
      } else if (e.type === 'done' && e.results) {
        const res = withShots(parseResults(e.results), session.shots ?? []);
        await db.putRun({ ...cur, status: 'completed', conclusion: res.totals.failed ? 'failure' : 'success', phase: '', finishedAt: Date.now(), results: { ...res, commit: undefined } });
      } else {
        const msg = e.type === 'error' ? e.message : `The run ended without results (exit code ${e.code}). ${session.log.slice(-3).join(' ')}`;
        session.error = msg;
        await db.putRun({ ...cur, status: 'error', error: msg, finishedAt: Date.now() });
      }
    }
  }
  emit();
}

/** Live progress of a local run (shown inside RunView while the session is active). */
export function LocalProgress({ runId }: { runId: string }) {
  const s = useSession();
  if (!s || s.runId !== runId) return <div className="muted">This local run was started from a panel that has since been closed, so it stopped.</div>;
  const done = s.tests.filter((t) => t.status !== 'running').length;
  return (
    <div className="box stack" aria-live="polite">
      <div className="row">
        {!s.done && <span className="spin" />}
        <b className="grow">{s.done ? 'Finished' : `Running on this PC: ${done}/${s.total || '?'} tests`}</b>
        {!s.done && <button className="btn sm danger" onClick={() => runner.stop()}>■ Stop</button>}
      </div>
      <div className="list">
        {s.tests.map((t) => (
          <div key={t.title} className="li" data-testid="local-test">
            <span className={`pill ${t.status === 'passed' ? 'ok' : t.status === 'failed' ? 'bad' : t.status === 'flaky' ? 'warn' : 'brand'}`}>
              {t.status === 'running' ? '▶' : t.status === 'passed' ? '✓' : t.status === 'failed' ? '✗' : t.status === 'flaky' ? '≈' : '⏭'}
            </span>
            <div className="t">
              <b>{t.title}</b>
              <small>{t.status === 'running' ? (t.steps.at(-1) ?? 'starting…') : `${t.status}${t.durationMs ? ` · ${(t.durationMs / 1000).toFixed(1)} s` : ''}${t.retry ? ` · retry ${t.retry}` : ''}`}</small>
              {t.error && <small className="warntext">{t.error.split('\n')[0]}</small>}
            </div>
          </div>
        ))}
        {!s.tests.length && <div className="li muted">{s.log.at(-1) ?? 'Starting…'}</div>}
      </div>
    </div>
  );
}

export function OpenReportButton({ path }: { path: string }) {
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <>
      <button className="btn grow" onClick={async () => { try { await runner.openReport(path); setMsg('Opened in your browser.'); } catch (e) { setMsg((e as Error).message); } }}>
        HTML report & trace (this PC)
      </button>
      {msg && <span className="muted">{msg}</span>}
    </>
  );
}

/**
 * Heal failed tests with the project's Playwright healer agent (runs Claude Code on this PC, in the project folder).
 * Nothing is committed by the healer: the tester sees the summary and changed files, then (plan 1F) sends them as a
 * pull request on a new branch, never to main.
 */
export function HealPanel({ projectId, failedTitles, onVerdict }: { projectId: string; failedTitles: string[]; onVerdict?: (v: Verdict) => void }) {
  const [path, setPath] = useState('');
  const [state, setState] = useState<'idle' | 'running' | 'done'>('idle');
  const [log, setLog] = useState<string[]>([]);
  const [done, setDone] = useState<{ summary: string; changed: ChangedFile[]; code: number | null } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => void storage.getLocalPath(projectId).then(setPath), [projectId]);
  const target = healTarget(failedTitles);

  function heal(): void {
    setState('running');
    setLog([]);
    setDone(null);
    setError('');
    runner.agent({ projectPath: path, agent: 'healer', target }, (e) => {
      if (e.type === 'agent-log') setLog((l) => [...l.slice(-60), e.text]);
      else if (e.type === 'agent-done') {
        setDone({ summary: e.summary, changed: e.changed, code: e.code });
        const v = verdictFromHealer(e.summary);
        if (v) onVerdict?.(v);
        setState('done');
      } else {
        setError(e.message);
        setState('done');
      }
    });
  }

  return (
    <div className="box stack" aria-label="Heal failed tests">
      <div className="row">
        <b className="grow">Fix with the Playwright healer</b>
        <span className="pill">{failedTitles.length} failed</span>
      </div>
      <div className="muted">
        Runs the project's <code>playwright-test-healer</code> agent with Claude Code on this PC: it replays {target ? <b>{target}</b> : 'the failed tests'}, debugs them and fixes locators or waits. It never weakens a check; if the site is really broken it says so. Its changes stay in your local folder; then you can send them to GitHub as a pull request for review.
      </div>
      {!path ? (
        <div className="alert info">Set the project's local folder first (Run → 🖥 On this PC), and install Claude Code on this PC.</div>
      ) : state === 'running' ? (
        <div className="stack">
          <div className="row"><span className="spin" /> <b className="grow">Healer working…</b><button className="btn sm danger" onClick={() => runner.stop()}>■ Stop</button></div>
          <pre className="agentlog" aria-live="polite">{log.slice(-12).join('\n') || 'Starting Claude Code…'}</pre>
        </div>
      ) : (
        <button className="btn" onClick={heal}>🩹 Heal with Playwright healer</button>
      )}
      {error && <div className="alert bad" role="alert">{error}</div>}
      {done && (
        <div className="stack" aria-label="Healer result">
          <div className={`alert ${done.code === 0 ? 'ok' : 'warn'}`}>{done.code === 0 ? 'Healer finished.' : `Healer stopped (exit ${done.code}).`} Re-run the suite to confirm.</div>
          {done.summary && <pre className="agentlog">{done.summary}</pre>}
          {verdictFromHealer(done.summary) && <div className="muted">Healer says: <b>{verdictLabel(verdictFromHealer(done.summary)!)}</b> (set on the failed tests; change it there if you disagree).</div>}
          {done.changed.length ? (
            <>
              <div className="muted">Changed in {path}: {done.changed.map((c) => `${c.file} (${c.status})`).join(', ')}.</div>
              <HealPr projectId={projectId} path={path} failedTitles={failedTitles} summary={done.summary} changed={done.changed} />
            </>
          ) : (
            <div className="muted">No files changed.</div>
          )}
        </div>
      )}
    </div>
  );
}

/** Plan 1F (+ G14): send an agent's changes to GitHub as a pull request (new branch, never main). */
export function HealPr({ projectId, path, failedTitles, summary, changed, kind = 'heal', target }: { projectId: string; path: string; failedTitles: string[]; summary: string; changed: ChangedFile[]; kind?: AgentKind; target?: string }) {
  const who = kind === 'heal' ? 'healer' : kind === 'plan' ? 'planner' : 'generator';
  const app = useApp();
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [pr, setPr] = useState<HealPrResult | null>(null);
  const [skipped, setSkipped] = useState<LocalChanges['skipped']>([]);
  const [err, setErr] = useState('');
  const [tidy, setTidy] = useState('');
  const project = app.projects.find((p) => p.id === projectId);
  const earlier = changed.filter((c) => c.before);
  if (!project || project.local || !app.gh) return null;

  async function send(): Promise<void> {
    setState('sending');
    setErr('');
    try {
      const changes = await runner.readChanges(path);
      setSkipped(changes.skipped);
      const r = await openHealPr(app.gh!, project!, { kind, target, changes, failedTitles, summary });
      setPr(r);
      setState('sent');
    } catch (e) {
      setErr((e as Error).message);
      setState('error');
    }
  }

  async function stash(): Promise<void> {
    const r = await runner.stashChanges(path, `QA Forge: ${who} changes sent as ${pr?.branch ?? 'a pull request'}`).catch((e: Error) => ({ ok: false, error: e.message }));
    setTidy(r.ok ? 'Done: the folder matches GitHub again. The changes are kept in "git stash" (and in the pull request).' : `Could not tidy the folder: ${r.error}`);
  }

  if (state === 'sent' && pr) {
    return (
      <div className="stack" aria-label={kind === 'heal' ? 'Healer pull request' : 'Pull request'}>
        <div className="alert ok">
          Pull request #{pr.number} opened on branch <code>{pr.branch}</code> ({pr.files.length} file{pr.files.length === 1 ? '' : 's'}).{' '}
          <a href={pr.url} target="_blank" rel="noreferrer">Open it on GitHub</a> to review, run the suite on that branch, then merge.
        </div>
        {pr.fromDefault && <div className="alert warn">Your folder was on a commit GitHub doesn't have, so the branch starts from {project.defaultBranch}. Check the diff carefully.</div>}
        {skipped.length > 0 && <div className="muted">Left out: {skipped.map((s) => `${s.path} (${s.reason})`).join(', ')}.</div>}
        {tidy ? (
          <div className="muted" role="status">{tidy}</div>
        ) : (
          <button className="btn sm" onClick={stash} title="git stash push -u: the changes are put aside, nothing is lost">Tidy my folder (put the changes aside)</button>
        )}
      </div>
    );
  }
  return (
    <div className="stack">
      {earlier.length > 0 && <div className="alert warn">These files already had your own edits before the {who} started; they will be in the pull request too: {earlier.map((c) => c.file).join(', ')}.</div>}
      <button className="btn primary" onClick={send} disabled={state === 'sending'}>
        {state === 'sending' ? <><span className="spin" /> Opening a pull request…</> : `⬆ Open a pull request with ${kind === 'heal' ? 'these fixes' : kind === 'plan' ? 'this plan' : 'these tests'}`}
      </button>
      <div className="muted">Goes to a new branch <code>{healBranch(new Date(0), kind).replace(/-\d.*$/, '-…')}</code> in {project.id}, never straight to {project.defaultBranch}. You review and merge it on GitHub.</div>
      {err && <div className="alert bad" role="alert">Could not open the pull request: {err}</div>}
    </div>
  );
}
