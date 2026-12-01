import { useEffect, useState } from 'react';
import { applyEvent, healTarget, LocalRunner, type LiveTest, type ProjectCheck, type RunnerEvent } from '../../core/local';
import { parseResults, type RunPlan, type RunRecord } from '../../core/runs';
import { db } from '../../shared/db';
import { storage } from '../../shared/storage';
import { useApp } from '../state';

/**
 * Local mode: the QA Forge Runner on this PC runs the project's Playwright tests in a visible
 * browser window. One runner connection and one active session per panel (closing the panel stops it).
 */
export const runner = new LocalRunner();

interface Session {
  runId: string;
  projectPath: string;
  tests: LiveTest[];
  total: number;
  log: string[];
  done: boolean;
  error?: string;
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
export const SETUP_ERROR = /Executable doesn't exist|requires ffmpeg|playwright install|browserType\.launch|Failed to launch|side-by-side configuration/i;

export function LocalSetup({ projectId, onReady }: { projectId: string; onReady: (r: { path: string; ok: boolean; pull: boolean; headed: boolean; useChrome: boolean }) => void }) {
  const [state, setState] = useState<'unknown' | 'connecting' | 'ok' | 'missing'>('unknown');
  const [info, setInfo] = useState('');
  const [path, setPath] = useState('');
  const [check, setCheck] = useState<ProjectCheck | null>(null);
  const [pull, setPull] = useState(false);
  const [headed, setHeaded] = useState(true);
  const [useChrome, setUseChrome] = useState(true);
  const [copied, setCopied] = useState(false);
  const app = useApp();
  const repo = app.active && !app.active.local ? `${app.active.owner}/${app.active.repo}` : '';
  const [job, setJob] = useState<string | null>(null);
  const [jobLog, setJobLog] = useState<string[]>([]);
  const [jobErr, setJobErr] = useState('');
  const missing = Object.entries(check?.tools ?? {}).filter(([k, v]) => !v.installed && (k === 'ffmpeg' || k === 'chromium')).map(([k]) => k);
  const needsBrowser = missing.includes('chromium') && !(check?.chrome && check?.channelSupport && useChrome);

  async function runJob(label: string, msg: Parameters<typeof runner.setup>[0]): Promise<{ code: number; path?: string }> {
    setJob(label);
    setJobLog([]);
    setJobErr('');
    const r = await runner.setup(msg, (t) => setJobLog((l) => [...l.slice(-60), t]));
    setJob(null);
    if (r.code !== 0) setJobErr(r.error ?? 'It did not finish. See the log.');
    return r;
  }

  async function installTools(): Promise<void> {
    const r = await runJob('Installing browser tools…', { type: 'install-tools', projectPath: path.trim(), chromium: missing.includes('chromium') && !(check?.chrome && check?.channelSupport) });
    if (r.code === 0) await doCheck(path);
  }

  async function setUp(): Promise<void> {
    const parent = await runner.pickFolder('Where should the project folder go? (a folder like Documents or C:\\work)').catch(() => null);
    if (!parent) return;
    const r = await runJob(`Setting up ${repo} in ${parent}…`, { type: 'clone', parentPath: parent, repo });
    if (r.code === 0 && r.path) {
      setPath(r.path);
      await doCheck(r.path);
    }
  }
  // The command includes the folder this extension was built from, so it works from any terminal folder.
  const installCmd = `cd "${typeof __QF_EXT_DIR__ === 'string' ? __QF_EXT_DIR__.replace(/\//g, '\\') : '<QA Forge extension folder>'}"; node runner/install.mjs ${chrome.runtime.id}`;

  useEffect(() => {
    void storage.getLocalPath(projectId).then(setPath);
  }, [projectId]);
  useEffect(() => onReady({ path, ok: state === 'ok' && !!check?.ok, pull, headed, useChrome: useChrome && !!check?.chrome && !!check?.channelSupport }), [path, state, check, pull, headed, useChrome, onReady]);

  async function connect(): Promise<void> {
    setState('connecting');
    try {
      const h = await runner.hello();
      setState('ok');
      setInfo(`Runner ${h.version} · Node ${h.node}`);
      if (path) await doCheck(path);
    } catch (e) {
      setState('missing');
      const m = (e as Error).message;
      setInfo(/native messaging host not found|not found|forbidden/i.test(m) ? 'The QA Forge Runner is not installed on this PC yet (one-time setup below).' : m);
    }
  }

  async function doCheck(p: string): Promise<void> {
    await storage.setLocalPath(projectId, p.trim());
    try {
      setCheck(await runner.check(p.trim()));
    } catch (e) {
      setCheck({ ok: false, reason: (e as Error).message });
    }
  }

  return (
    <div className="box stack" aria-label="Local runner">
      <div className="row">
        <b className="grow">QA Forge Runner on this PC</b>
        {state === 'ok' ? <span className="pill ok">connected</span> : <button className="btn sm" onClick={() => void connect()} disabled={state === 'connecting'}>{state === 'connecting' ? <span className="spin" /> : 'Connect'}</button>}
      </div>
      {info && <div className={state === 'ok' ? 'muted' : 'alert warn'}>{info}</div>}
      {state === 'missing' && (
        <div className="stack">
          <div className="muted">One-time setup (needs Node.js 20+, no admin rights). Open <b>PowerShell</b>, paste this and press Enter:</div>
          <pre className="json" style={{ whiteSpace: 'pre-wrap' }} aria-label="Runner install command">{installCmd}</pre>
          <button className="btn sm" onClick={() => void navigator.clipboard.writeText(installCmd).then(() => setCopied(true))}>{copied ? '✓ Copied' : '📋 Copy command'}</button>
          <div className="muted">It should print "QA Forge Runner installed". Then press <b>Connect</b> again (no reload needed).</div>
        </div>
      )}
      {state === 'ok' && (
        <>
          <div className="muted">Tests run from a copy of the project repo on this PC (that's where the Playwright code is). Choose it, or let QA Forge set it up.</div>
          <label className="f">
            Project folder on this PC
            <div className="row" style={{ marginTop: 3 }}>
              <input className="grow" style={{ marginTop: 0 }} value={path} onChange={(e) => { setPath(e.target.value); setCheck(null); }} placeholder="e.g. C:\work\your-project-tests" spellCheck={false} />
              <button type="button" className="btn sm" disabled={!!job} onClick={async () => { const p = await runner.pickFolder('Choose the project folder (the copy of the project repo)').catch(() => null); if (p) { setPath(p); await doCheck(p); } }}>📁 Browse…</button>
            </div>
          </label>
          <button className="btn sm" onClick={() => void doCheck(path)} disabled={!path.trim() || !!job}>Check folder</button>
          {repo && !check?.ok && (
            <div className="box stack" aria-label="Set up the project on this PC">
              <b>Don't have the project on this PC yet?</b>
              <div className="muted">QA Forge can download it for you: choose where to put it, and it runs <code>git clone {repo}</code>, <code>npm ci</code> and installs Playwright's video recorder. Takes 1–3 minutes. For a private repo, Git may ask you to sign in to GitHub once.</div>
              <button className="btn sm" disabled={!!job} onClick={() => void setUp()}>⬇ Set it up for me</button>
            </div>
          )}
          {check && (check.ok ? (
            <div className="alert ok">✓ {check.name || 'Project'} · branch {check.branch || '?'} @ {check.commit || '?'}{check.dirty ? ' · has local changes' : ''}</div>
          ) : (
            <div className="alert bad">{check.reason}</div>
          ))}
          {check?.ok && missing.length > 0 && (
            <div className="alert warn stack" aria-label="Browser tools">
              <div>Not on this PC yet: {missing.map((m) => (m === 'ffmpeg' ? 'video recorder (ffmpeg, for videos of failed tests)' : "Playwright's own browser")).join(' and ')}. Tests still run{missing.includes('ffmpeg') ? ' (without videos)' : ''}{needsBrowser ? ' only with "Use my installed Google Chrome"' : ''}.</div>
              <button className="btn sm" disabled={!!job} onClick={() => void installTools()}>⬇ Install browser tools (one time)</button>
            </div>
          )}
          {job && (
            <div className="stack" aria-live="polite">
              <div className="row"><span className="spin" /> <b className="grow">{job}</b></div>
              <pre className="agentlog">{jobLog.slice(-10).join('\n') || 'Starting…'}</pre>
            </div>
          )}
          {jobErr && <div className="alert bad" role="alert">{jobErr}</div>}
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

export async function startLocal(rec: RunRecord, plan: RunPlan, opts: { path: string; pull: boolean; headed: boolean; useChrome?: boolean }): Promise<void> {
  session = { runId: rec.id, projectPath: opts.path, tests: [], total: 0, log: [], done: false };
  emit();
  await db.putRun({ ...rec, mode: 'local', status: 'in_progress', phase: 'Starting the browser', localOpts: { headed: opts.headed, useChrome: !!opts.useChrome } });
  runner.run({ projectPath: opts.path, grep: plan.grep, grepInvert: plan.grepInvert || undefined, baseUrl: rec.baseUrl || undefined, headed: opts.headed, pull: opts.pull, useChrome: opts.useChrome }, (e: RunnerEvent) => void onEvent(rec.id, e));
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
  } else if (e.type === 'notice') {
    const cur = await db.getRun(runId);
    if (cur) await db.putRun({ ...cur, notices: [...(cur.notices ?? []), e.text] });
  } else if (e.type === 'done' || e.type === 'error') {
    session.done = true;
    const cur = await db.getRun(runId);
    if (cur) {
      if (e.type === 'done' && e.results) {
        const res = parseResults(e.results);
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
 * Nothing is committed: the tester sees the summary and changed files, re-runs, then commits.
 */
export function HealPanel({ projectId, failedTitles }: { projectId: string; failedTitles: string[] }) {
  const [path, setPath] = useState('');
  const [state, setState] = useState<'idle' | 'running' | 'done'>('idle');
  const [log, setLog] = useState<string[]>([]);
  const [done, setDone] = useState<{ summary: string; changed: { status: string; file: string }[]; code: number | null } | null>(null);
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
        Runs the project's <code>playwright-test-healer</code> agent with Claude Code on this PC: it replays {target ? <b>{target}</b> : 'the failed tests'}, debugs them and fixes locators or waits. It never weakens a check; if the site is really broken it says so. Changes stay in your local folder until you commit.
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
          {done.changed.length ? (
            <div className="muted">Changed in {path}: {done.changed.map((c) => `${c.file} (${c.status})`).join(', ')}. Review, then commit and push.</div>
          ) : (
            <div className="muted">No files changed.</div>
          )}
        </div>
      )}
    </div>
  );
}
