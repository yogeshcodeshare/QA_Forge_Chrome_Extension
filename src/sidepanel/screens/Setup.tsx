import { folderProblem } from '../../core/setup';
import { agentInstallCommand, currentOs, runnerInstaller, terminalName } from '../../shared/os';
import { useEffect, useState } from 'react';
import { Bot, Check, ChevronDown, CircleCheck, Circle, Cpu, FolderGit2, GitBranch, Globe, Server, ShieldCheck, Sparkles, Video, type LucideIcon } from 'lucide-react';
import { AGENT_NAMES, capabilities, chosenAgent, type SetupStep, type StepId } from '../../core/setup';
import { originPattern, storage, type AgentCli } from '../../shared/storage';
import { EnvironmentsBox } from './Settings';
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
  const os = currentOs();
  const [open, setOpen] = useState<StepId | null>(null);
  const [copied, setCopied] = useState(false);
  const [siteErr, setSiteErr] = useState('');
  const required = steps.filter((s) => s.required);
  const doneCount = required.filter((s) => s.done).length;
  const repo = !p.local ? `${p.owner}/${p.repo}` : '';
  const [changing, setChanging] = useState(false);
  const agent = chosenAgent(facts);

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
    // Phase 3.3: only the project's own website here. Access to all sites (Chrome needs it for screenshots)
    // is asked when a recording starts, with the reason, and recording works without it.
    const ok = origin ? await chrome.permissions.request({ origins: [origin] }).catch(() => false) : false;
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
                  <div>Open the <b>QA Forge folder</b> you unzipped (the one you loaded in Chrome){runnerInstaller(os) ? <> and double-click <b>{runnerInstaller(os)}</b>. Or, in {terminalName(os)} inside that folder, run</> : <>, open {terminalName(os)} there and run</>} (one time, no admin rights, needs Node.js 20+):</div>
                ) : (
                  <div>Open <b>{terminalName(os)}</b>, paste this, press Enter (one time, no admin rights, needs Node.js 20+):</div>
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
                <div className="muted">Choose any folder to put it in (an empty one is fine, e.g. Documents); QA Forge makes a <code>{repo.split('/')[1]}</code> folder inside it with <code>git clone {repo}</code>, runs <code>npm ci</code> and installs the video recorder (1–3 minutes). Git may ask you to sign in to GitHub once.</div>
                <button className="btn primary" disabled={!!env.job} onClick={() => void env.setUp(repo)}>⬇ Choose a place and set it up</button>
              </div>
            )}
            <label className="f">
              Or an existing copy (the folder you cloned: it has qa-forge.project.json)
              <div className="row" style={{ marginTop: 3 }}>
                <input className="grow" style={{ marginTop: 0 }} value={env.path} onChange={(e) => { env.setPath(e.target.value); env.setCheck(null); }} placeholder="e.g. C:\work\your-project-tests" spellCheck={false} />
                <button type="button" className="btn sm" disabled={!!env.job} onClick={() => void env.browse().then(() => setChanging(false))}>📁 Browse…</button>
              </div>
            </label>
            <button className="btn sm" disabled={!env.path.trim() || !!env.job} onClick={() => void env.doCheck(env.path)}>Check folder</button>
            {env.check && !env.check.ok && <div className="alert bad">{folderProblem(env.check.reason ?? '', repo)}</div>}
            <JobLog job={env.job} log={env.jobLog} err={env.jobErr} onStop={env.stopJob} />
            {changing && facts.folder.ok && <button className="btn sm" onClick={() => setChanging(false)}>Keep {facts.folder.path}</button>}
          </div>
        ) : (
          <div className="muted">Install and connect the runner first (step 2).</div>
        );
      case 'tools':
        return facts.ffmpeg === false ? (
          <div className="stack">
            <div className="muted">One small download from Playwright (about 2 MB). Your installed Chrome is used for runs, so Playwright's own browser isn't needed.</div>
            <button className="btn primary" disabled={!!env.job} onClick={() => void env.installTools()}>⬇ Install browser tools</button>
            <JobLog job={env.job} log={env.jobLog} err={env.jobErr} onStop={env.stopJob} />
          </div>
        ) : (
          <div className="muted">Set the project folder first.</div>
        );
      case 'site':
        return (
          <div className="stack">
            <div className="muted">Chrome asks for this project's website only. QA Forge only reads pages while you record or replay. For screenshots, Chrome also asks for access to all sites when you start recording: you can say no and still record.</div>
            <button className="btn primary" onClick={() => void allowSites()}>Allow access to this website</button>
            {siteErr && <div className="alert warn">{siteErr}</div>}
          </div>
        );
      case 'sites':
        return app.data ? <EnvironmentsBox inSetup /> : <div className="muted">Choose the project first.</div>;
      case 'ai':
        return <AiSettings />;
      case 'agent':
        return (
          <div className="stack">
            <div className="agentpick" role="radiogroup" aria-label="AI coding agent">
              {AGENTS.map((a) => {
                const installed = !!facts.runner[a.id];
                const on = agent === a.id;
                return (
                  <div key={a.id} className={`agentcard ${on ? 'on' : ''}`}>
                    <div className="row">
                      <span className="agentlogo" aria-hidden>{a.logo}</span>
                      <span className="grow"><b>{AGENT_NAMES[a.id]}</b><small className="muted" style={{ display: 'block' }}>{a.plan}</small></span>
                      {installed ? <span className="pill ok">installed</span> : <span className="pill">not installed</span>}
                    </div>
                    {installed ? (
                      <button role="radio" aria-checked={on} className={`btn sm ${on ? 'primary' : ''}`} disabled={on} onClick={() => void pickAgent(a.id)}>{on ? '✓ In use' : `Use ${AGENT_NAMES[a.id]}`}</button>
                    ) : (
                      <div className="stack" style={{ gap: 4 }}>
                        <code className="cmd">{agentInstallCommand(a.id, os)}</code>
                        <small className="muted">Run it in {terminalName(os)}, then <b>{a.signIn}</b> once to sign in, then press ↻ Re-check. <a href={a.docs} target="_blank" rel="noreferrer">Guide</a></small>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {!facts.runner.connected && <div className="muted">The runner (step {steps.find((x) => x.id === 'runner')?.n}) checks which ones are installed.</div>}
          </div>
        );
    }
  };

  async function pickAgent(cli: AgentCli): Promise<void> {
    await storage.setAgentCli(cli);
    await refresh();
  }

  return (
    <div className="stack" aria-label="Setup">
      <div className="setuphero">
        <div className="ring" style={{ ['--p' as string]: `${(doneCount / Math.max(1, required.length)) * 360}deg` }} aria-label={`${doneCount} of ${required.length} required steps done`}>
          <span>{doneCount}/{required.length}</span>
        </div>
        <div className="grow">
          <h2 style={{ margin: 0 }}>Set up QA Forge</h2>
          <div className="muted">{missing.length ? 'Once per PC and project. Then record, save and run without surprises.' : 'All set: you can record, save and run.'}</div>
          <div className="muted"><b>{doneCount} of {required.length}</b> required steps done{missing.length ? '' : ' · ready'}</div>
        </div>
        <button className="btn sm" onClick={() => void refresh()} disabled={checking} title="Check everything again">{checking ? <span className="spin" /> : '↻ Re-check'}</button>
      </div>

      <ol className="setupsteps">
        {steps.map((s) => (
          <li key={s.id} className={`setupcard ${s.done ? 'done' : ''} ${open === s.id ? 'open' : ''}`} data-testid={`setup-${s.id}`}>
            <button className="setuphead" onClick={() => setOpen(open === s.id ? null : s.id)} aria-expanded={open === s.id}>
              <span className={`setupnum ${s.done ? 'ok' : ''}`}>{s.done ? '✓' : s.n}</span>
              <span className="stepicon" aria-hidden>{(() => { const I = ICONS[s.id]; return <I size={16} />; })()}</span>
              <span className="grow" style={{ minWidth: 0 }}>
                <b>{s.title}</b>{!s.required && <span className="pill" style={{ marginLeft: 6 }}>optional</span>}
                <small className="muted" style={{ display: 'block' }}>{checking && (s.id === 'runner' || s.id === 'folder' || s.id === 'tools' || s.id === 'agent') ? 'Checking…' : s.status}</small>
              </span>
              <span className="chev" aria-hidden><ChevronDown size={16} /></span>
            </button>
            {open === s.id && (
              <div className="stack" style={{ marginTop: 8 }}>
                <div className="muted">{s.why}</div>
                {!s.done || s.id === 'ai' || s.id === 'agent' || s.id === 'sites' || (s.id === 'folder' && (changing || !!env.job)) ? (
                  body(s)
                ) : s.id === 'folder' ? (
                  <div className="row donebar"><Check size={16} aria-hidden /> <span className="grow">Using <b>{facts.folder.path}</b></span><button className="btn sm" onClick={() => setChanging(true)}>Change folder</button></div>
                ) : (
                  <div className="row donebar"><Check size={16} aria-hidden /> <span className="grow">Done.</span></div>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>

      <section className="box stack" aria-label="What works now">
        <b>What works now</b>
        <ul className="caps">
          {capabilities(facts).map((c) => (
            <li key={c.label} className={c.ok ? 'ok' : ''}>{c.ok ? <CircleCheck size={15} aria-hidden /> : <Circle size={15} aria-hidden />}<span className="sr">{c.ok ? '✓' : '○'}</span> {c.label}{!c.ok && <span className="muted"> · needs {c.needs}</span>}</li>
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

const ICONS: Record<StepId, LucideIcon> = { github: GitBranch, sites: Globe, runner: Server, folder: FolderGit2, tools: Video, site: ShieldCheck, ai: Sparkles, agent: Bot };

const AGENTS: { id: AgentCli; logo: JSX.Element; plan: string; signIn: string; docs: string }[] = [
  { id: 'claude', logo: <Cpu size={18} />, plan: 'Your Claude plan (Pro / Max)', signIn: 'claude', docs: 'https://docs.claude.com/en/docs/claude-code/setup' },
  { id: 'codex', logo: <Bot size={18} />, plan: 'Your ChatGPT plan (Plus / Pro)', signIn: 'codex login', docs: 'https://developers.openai.com/codex/cli' },
];
