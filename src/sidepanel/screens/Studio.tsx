import { useEffect, useRef, useState } from 'react';
import type { AgentName, ChangedFile } from '../../core/local';
import { fromBase64, isPlanPath, itemTarget, loadRepoPlans, parsePlan, topicProblem, type PlanFile, type PlanItem } from '../../core/plans';
import { storage } from '../../shared/storage';
import { useApp } from '../state';
import { HealPr, runner } from './LocalRun';

type Job = { agent: AgentName; target: string; title: string };
type Done = { job: Job; summary: string; changed: ChangedFile[]; code: number | null };

/**
 * G14 (Phase 3): the Playwright planner and generator through Claude Code on this PC.
 * 1. Explore a page and write a test plan (specs/*.plan.md).  2. Write the code for one plan item.
 * Changes stay in the local folder until the tester sends them to GitHub as a pull request.
 */
export function Studio({ onBack, topic: initialTopic = '' }: { onBack: () => void; topic?: string }) {
  const app = useApp();
  const p = app.active!;
  const [path, setPath] = useState<string | null>(null);
  const [topic, setTopic] = useState(initialTopic);
  const [plans, setPlans] = useState<PlanFile[]>([]);
  const [plansErr, setPlansErr] = useState('');
  const [running, setRunning] = useState<Job | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [done, setDone] = useState<Done | null>(null);
  const [err, setErr] = useState('');
  // The agent's progress and result sit under the (long) plan list: bring them into view.
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Braces matter: newer Chrome returns a Promise here, and React would call it as a cleanup.
    void status.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [running, done, err]);

  useEffect(() => void storage.getLocalPath(p.id).then((x) => setPath(x ?? '')), [p.id]);
  useEffect(() => {
    if (!app.gh || p.local) return;
    loadRepoPlans(app.gh, p).then((r) => setPlans((cur) => merge(cur, r)), (e: Error) => setPlansErr(e.message));
  }, [app.gh, p]);

  function start(job: Job): void {
    if (!path) return;
    setRunning(job);
    setLog([]);
    setDone(null);
    setErr('');
    runner.agent({ projectPath: path, agent: job.agent, target: job.target }, (e) => {
      if (e.type === 'agent-log') setLog((l) => [...l.slice(-60), e.text]);
      else if (e.type === 'agent-done') {
        setDone({ job, summary: e.summary, changed: e.changed, code: e.code });
        setRunning(null);
        // A new or changed plan in the folder: read it so its items can be written right away.
        if (e.changed.some((c) => isPlanPath(c.file.replace(/\\/g, '/')))) {
          void runner.readChanges(path).then(
            (ch) => setPlans((cur) => merge(cur, ch.files.filter((f) => isPlanPath(f.path) && f.content).map((f) => parsePlan(f.path, fromBase64(f.content!), 'local')))),
            () => undefined,
          );
        }
      } else {
        setErr(e.message);
        setRunning(null);
      }
    });
  }

  const problem = topic ? topicProblem(topic) : null;
  const kind = done?.job.agent === 'planner' ? 'plan' : 'generate';

  return (
    <div className="stack">
      <button className="linkbtn" onClick={onBack}>← Library</button>
      <h2>Plan &amp; write tests</h2>
      <p className="muted">
        The project's Playwright <b>planner</b> explores the live site and writes a test plan; the <b>generator</b> writes the test code for one plan item. Both run with <b>Claude Code on this PC</b> (your subscription, no API key) through the QA Forge Runner. Nothing goes to GitHub until you open a pull request.
      </p>
      {path === '' && <div className="alert info">Set the project's local folder first (Run → 🖥 On this PC), and install Claude Code on this PC.</div>}

      <div className="box stack" aria-label="Write a test plan">
        <b>1. Explore and write a plan</b>
        <label className="f">
          What to plan
          <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="the search on the home page" aria-label="What to plan" />
        </label>
        {problem && <div className="warntext">{problem}</div>}
        <button className="btn" disabled={!path || !!running || !topic || !!problem} onClick={() => start({ agent: 'planner', target: topic.trim(), title: `Plan: ${topic.trim()}` })}>
          🧭 Explore and write a plan
        </button>
      </div>

      <div className="box stack" aria-label="Write tests from a plan">
        <b>2. Write the code for a plan item</b>
        {plansErr && <div className="alert warn">Couldn't read the plans on GitHub: {plansErr}</div>}
        {!plans.length && !plansErr && <div className="muted">No plans yet (specs/*.plan.md). Write one above.</div>}
        {plans.map((pl) => (
          <div key={pl.path} className="stack">
            <div className="row">
              <b className="grow">{pl.title}</b>
              <span className={`pill ${pl.from === 'local' ? 'warn' : ''}`}>{pl.from === 'local' ? 'new, on this PC' : 'on GitHub'}</span>
            </div>
            <small className="muted">{pl.path} · {pl.items.length} item{pl.items.length === 1 ? '' : 's'}</small>
            <div className="list">
              {pl.items.map((it) => (
                <PlanRow key={it.num} item={it} known={!!it.id && !!app.data?.testCases.some((t) => t.id === it.id && t.automation === 'automated')} disabled={!path || !!running} onWrite={() => start({ agent: 'generator', target: itemTarget(pl, it), title: `${it.num} ${it.title}` })} />
              ))}
            </div>
          </div>
        ))}
      </div>

      <div ref={status} />
      {running && (
        <div className="box stack" aria-label="Agent working">
          <div className="row"><span className="spin" /> <b className="grow">{running.agent === 'planner' ? 'Planner exploring the site…' : 'Generator writing the test…'}</b><button className="btn sm danger" onClick={() => runner.stop()}>■ Stop</button></div>
          <div className="muted">{running.title}</div>
          <pre className="agentlog" aria-live="polite">{log.slice(-12).join('\n') || 'Starting Claude Code…'}</pre>
        </div>
      )}
      {err && <div className="alert bad" role="alert">{err}</div>}
      {done && (
        <div className="box stack" aria-label="Agent result">
          <div className={`alert ${done.code === 0 ? 'ok' : 'warn'}`}>
            {done.job.agent === 'planner' ? 'Planner' : 'Generator'} {done.code === 0 ? 'finished' : `stopped (exit ${done.code})`}: {done.job.title}.
          </div>
          {done.summary && <pre className="agentlog">{done.summary}</pre>}
          {done.changed.length ? (
            <>
              <div className="muted">Changed in {path}: {done.changed.map((c) => `${c.file} (${c.status})`).join(', ')}.</div>
              {done.job.agent === 'generator' && <div className="muted">Run the new test on this PC (Run → 🖥 On this PC) before you send it.</div>}
              <HealPr key={done.job.title} kind={kind} target={done.job.target} projectId={p.id} path={path!} failedTitles={[]} summary={done.summary} changed={done.changed} />
            </>
          ) : (
            <div className="muted">No files changed.</div>
          )}
        </div>
      )}
    </div>
  );
}

function PlanRow({ item, known, disabled, onWrite }: { item: PlanItem; known: boolean; disabled: boolean; onWrite: () => void }) {
  return (
    <div className="li">
      <div className="t">
        <b>{item.num} {item.title}</b>
        {known && <small className="muted">already automated ({item.id}); writing it again replaces that test</small>}
      </div>
      <button className="btn sm" disabled={disabled} onClick={onWrite} aria-label={`Write code for ${item.num}`}>✍ Write code</button>
    </div>
  );
}

/** Local (just written) plans replace the GitHub copy of the same file. */
function merge(cur: PlanFile[], add: PlanFile[]): PlanFile[] {
  const by = new Map(cur.map((p) => [p.path, p]));
  for (const p of add) if (p.from === 'local' || by.get(p.path)?.from !== 'local') by.set(p.path, p);
  return [...by.values()].sort((a, b) => (a.from === b.from ? a.path.localeCompare(b.path) : a.from === 'local' ? -1 : 1));
}
