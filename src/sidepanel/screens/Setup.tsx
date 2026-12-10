import { useEffect, useState } from 'react';
import { capabilities, type SetupStep, type StepId } from '../../core/setup';
import { originPattern, storage } from '../../shared/storage';
import { AiSettings } from '../components/AiSettings';
import { isReleaseBuild } from '../components/localEnv';
import { useSetupFacts } from '../components/setupFacts';
import { useApp } from '../state';
import { JobLog } from './LocalRun';

/**
 * Setup first (plan 1A): everything a tester needs, in order, before recording or running.
 * Opens on first use of a project; reachable any time from Home ("Finish setup") and Settings.
 */
export function SetupScreen() {
  const app = useApp();
  const p = app.active!;
  const { facts, steps, missing, checking, env, refresh } = useSetupFacts();
  const [open, setOpen] = useState<StepId | null>(null);
  const [copied, setCopied] = useState(false);
  const [siteErr, setSiteErr] = useState('');
  const required = steps.filter((s) => s.required);
  const doneCount = required.filter((s) => s.done).length;
  const repo = !p.local ? `${p.owner}/${p.repo}` : '';

  // Open the first step that still needs something (once the checks have answered).
  useEffect(() => {
    if (checking || open) return;
    setOpen(steps.find((s) => !s.done && (s.required || s.id === 'ai'))?.id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checking]);

  async function finish(): Promise<void> {
    await storage.setSetupSeen(p.id);
    app.go('home');
  }

  async function allowSites(): Promise<void> {
    setSiteErr('');
    const origin = originPattern(p.baseUrl);
    // One Chrome prompt for both: the project's site (recording) and all sites (screenshots).
    const ok = await chrome.permissions.request({ origins: [...(origin ? [origin] : []), '<all_urls>'] }).catch(() => false);
    if (!ok) setSiteErr('Chrome did not allow it. Press the button again and choose "Allow".');
  }

  const body = (s: SetupStep): JSX.Element | null => {
    switch (s.id) {
      case 'github':
        return facts.github.localProject ? (
          <div className="muted">This is a local-only project: recordings and documents stay in this browser. Connect GitHub in Settings to save test cases and run suites.</div>
        ) : !facts.github.signedIn ? (
          <button className="btn primary" onClick={() => void app.signOut()}>Connect GitHub</button>
        ) : (
          <button className="btn" onClick={() => app.go('projects')}>Choose a project</button>
        );
      case 'runner':
        return (
          <div className="stack">
            {env.runnerMsg && <div className="alert warn">{env.runnerMsg}</div>}
            {(env.state !== 'ok' || env.runnerMsg) && (
              <>
                {isReleaseBuild() ? (
                  <div>Open the <b>QA Forge folder</b> you unzipped (the one you loaded in Chrome) and double-click <b>Install QA Forge Runner</b>. Or, in PowerShell inside that folder, run (one time, no admin rights, needs Node.js 20+):</div>
                ) : (
                  <div>Open <b>PowerShell</b>, paste this, press Enter (one time, no admin rights, needs Node.js 20+):</div>
                )}
                <pre className="json" style={{ whiteSpace: 'pre-wrap' }} aria-label="Runner install command">{env.installCmd}</pre>
                <div className="row">
                  <button className="btn sm" onClick={() => void navigator.clipboard.writeText(env.installCmd).then(() => setCopied(true))}>{copied ? '✓ Copied' : '📋 Copy command'}</button>
                  <button className="btn sm primary" onClick={() => void env.connect()} disabled={env.state === 'connecting'}>{env.state === 'connecting' ? <span className="spin" /> : 'Connect'}</button>
                </div>
                <div className="muted">It prints "QA Forge Runner installed". Then press Connect. No Node.js? Install the LTS version from nodejs.org first.</div>
              </>
            )}
            {env.hello && env.hello.git === false && <div className="alert warn">Git is not installed: needed to set up the project folder. Install it from git-scm.com, then press Re-check.</div>}
          </div>
        );
      case 'folder':
        return facts.runner.connected ? (
          <div className="stack">
            {repo && (
              <div className="box stack">
                <b>New on this PC?</b>
                <div className="muted">Choose where to put it; QA Forge runs <code>git clone {repo}</code> and <code>npm ci</code> and installs the video recorder (1–3 minutes). Git may ask you to sign in to GitHub once.</div>
                <button className="btn primary" disabled={!!env.job} onClick={() => void env.setUp(repo)}>⬇ Set it up for me</button>
              </div>
            )}
            <label className="f">
              Or an existing copy
              <div className="row" style={{ marginTop: 3 }}>
                <input className="grow" style={{ marginTop: 0 }} value={env.path} onChange={(e) => { env.setPath(e.target.value); env.setCheck(null); }} placeholder="e.g. C:\work\your-project-tests" spellCheck={false} />
                <button type="button" className="btn sm" disabled={!!env.job} onClick={() => void env.browse()}>📁 Browse…</button>
              </div>
            </label>
            <button className="btn sm" disabled={!env.path.trim() || !!env.job} onClick={() => void env.doCheck(env.path)}>Check folder</button>
            {env.check && !env.check.ok && <div className="alert bad">{env.check.reason}</div>}
            <JobLog job={env.job} log={env.jobLog} err={env.jobErr} />
          </div>
        ) : (
          <div className="muted">Install and connect the runner first (step 2).</div>
        );
      case 'tools':
        return facts.ffmpeg === false ? (
          <div className="stack">
            <div className="muted">One small download from Playwright (about 2 MB). Your installed Chrome is used for runs, so Playwright's own browser isn't needed.</div>
            <button className="btn primary" disabled={!!env.job} onClick={() => void env.installTools()}>⬇ Install browser tools</button>
            <JobLog job={env.job} log={env.jobLog} err={env.jobErr} />
          </div>
        ) : (
          <div className="muted">Set the project folder first (step 3).</div>
        );
      case 'site':
        return (
          <div className="stack">
            <div className="muted">Chrome asks once. QA Forge only reads pages while you record or replay; screenshots are kept in this browser.</div>
            <button className="btn primary" onClick={() => void allowSites()}>Allow website access</button>
            {siteErr && <div className="alert warn">{siteErr}</div>}
          </div>
        );
      case 'ai':
        return <AiSettings />;
      case 'claude':
        return (
          <div className="stack">
            <div className="muted">Install Claude Code and sign in once (your existing Claude plan; QA Forge adds no cost). Then press Re-check.</div>
            <a href="https://claude.com/claude-code" target="_blank" rel="noreferrer">How to install Claude Code</a>
          </div>
        );
    }
  };

  return (
    <div className="stack" aria-label="Setup">
      <div className="row">
        <h2 className="grow" style={{ margin: 0 }}>Set up QA Forge</h2>
        <button className="btn sm" onClick={() => void refresh()} disabled={checking}>{checking ? <span className="spin" /> : '↻ Re-check'}</button>
      </div>
      <div className="muted">Do this once per PC and project. Then record, save and run without surprises.</div>
      <div className="setupbar" aria-label={`${doneCount} of ${required.length} required steps done`}>
        <i style={{ width: `${(doneCount / Math.max(1, required.length)) * 100}%` }} />
      </div>
      <div className="muted"><b>{doneCount} of {required.length}</b> required steps done{missing.length ? '' : ' · ready'}</div>

      <ol className="setupsteps">
        {steps.map((s) => (
          <li key={s.id} className={`box ${s.done ? 'done' : ''}`} data-testid={`setup-${s.id}`}>
            <button className="setuphead" onClick={() => setOpen(open === s.id ? null : s.id)} aria-expanded={open === s.id}>
              <span className={`setupnum ${s.done ? 'ok' : ''}`}>{s.done ? '✓' : s.n}</span>
              <span className="grow">
                <b>{s.title}</b>{!s.required && <span className="pill" style={{ marginLeft: 6 }}>optional</span>}
                <small className="muted" style={{ display: 'block' }}>{checking && (s.id === 'runner' || s.id === 'folder' || s.id === 'tools' || s.id === 'claude') ? 'Checking…' : s.status}</small>
              </span>
              <span className="chev" aria-hidden>{open === s.id ? '▴' : '▾'}</span>
            </button>
            {open === s.id && (
              <div className="stack" style={{ marginTop: 8 }}>
                <div className="muted">{s.why}</div>
                {!s.done || s.id === 'ai' ? body(s) : <div className="alert ok">Done.</div>}
              </div>
            )}
          </li>
        ))}
      </ol>

      <section className="box stack" aria-label="What works now">
        <b>What works now</b>
        <ul className="caps">
          {capabilities(facts).map((c) => (
            <li key={c.label} className={c.ok ? 'ok' : ''}>{c.ok ? '✓' : '○'} {c.label}{!c.ok && <span className="muted"> · needs {c.needs}</span>}</li>
          ))}
        </ul>
      </section>

      <button className={`btn block ${missing.length ? '' : 'primary'}`} onClick={() => void finish()}>{missing.length ? `Continue without step${missing.length > 1 ? 's' : ''} ${missing.map((m) => m.n).join(', ')} (finish later)` : '✓ Done: go to Home'}</button>
    </div>
  );
}

/** Home card: shown while required setup steps are missing. Checks again every time the panel opens. */
export function SetupCard() {
  const app = useApp();
  const { steps, missing, checking } = useSetupFacts();
  if (checking || !missing.length) return null;
  const required = steps.filter((s) => s.required);
  return (
    <div className="alert warn row" role="note" aria-label="Setup needed">
      <span className="grow">Setup: <b>{required.length - missing.length} of {required.length}</b> done. Missing: {missing.map((m) => m.title.toLowerCase()).join(', ')}.</span>
      <button className="btn sm primary" onClick={() => app.go('setup')}>Finish setup</button>
    </div>
  );
}
