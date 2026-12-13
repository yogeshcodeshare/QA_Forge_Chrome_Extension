import { useEffect, useState } from 'react';
import { updateManifest } from '../../core/environments';
import { DAY_NAMES, NIGHTLY_FILE, WATCH_FILE, deployCommand, describe, fromCron, loadSchedule, saveSchedule, toCron, watchFromCron, watchMinutesPerMonth, watchToCron, type ScheduleState, type Simple, type Watch } from '../../core/schedule';
import { useApp } from '../state';

const OFFSET = -new Date().getTimezoneOffset(); // local minus UTC, minutes
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const hhmm = (h: number, m: number): string => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

function Days({ value, onChange, label }: { value: number[]; onChange: (d: number[]) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {[1, 2, 3, 4, 5, 6, 0].map((d) => (
        <button key={d} aria-pressed={value.includes(d)} onClick={() => onChange(value.includes(d) ? value.filter((x) => x !== d) : [...value, d])}>{DAY_NAMES[d]}</button>
      ))}
    </div>
  );
}

/** G3: nightly run, run after each deployment, deployment watcher. */
export function ScheduleBox() {
  const app = useApp();
  const p = app.active!;
  const suites = Object.keys(app.data!.suites.suites);
  const m = app.data!.manifest;
  const [st, setSt] = useState<ScheduleState | null>(null);
  const [nightOn, setNightOn] = useState(true);
  const [night, setNight] = useState<Simple>({ days: [1, 2, 3, 4, 5], hour: 9, minute: 0 });
  const [complex, setComplex] = useState('');
  const [nightSuite, setNightSuite] = useState(m?.schedule?.suite ?? 'sanity');
  const [deploySuite, setDeploySuite] = useState(m?.deploy?.suite ?? 'sanity');
  const [watchOn, setWatchOn] = useState(false);
  const [watch, setWatch] = useState<Watch>({ days: [1, 2, 3, 4, 5], from: 10, to: 22, every: 1 });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!app.gh) return;
    void loadSchedule(app.gh, p).then(
      (s) => {
        setSt(s);
        setNightOn(!!s.nightly?.length);
        const simple = s.nightly?.length === 1 ? fromCron(s.nightly[0], OFFSET) : null;
        if (simple) setNight(simple);
        setComplex(s.nightly && !simple ? s.nightly.join(' | ') : '');
        setWatchOn(!!s.watch?.length);
        const w = s.watch?.length === 1 ? watchFromCron(s.watch[0], OFFSET) : null;
        if (w) setWatch(w);
      },
      (e: Error) => setErr(e.message),
    );
  }, [app.gh, p]);

  async function run(fn: () => Promise<unknown>, done: string): Promise<void> {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await fn();
      setMsg(done);
      await app.refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const saveNight = (): Promise<void> =>
    run(async () => {
      if (nightOn && !night.days.length) throw new Error('Pick at least one day.');
      const cron = nightOn ? toCron(night, OFFSET) : null;
      await saveSchedule(app.gh!, p, NIGHTLY_FILE, cron ? [cron] : null, `${describe(night)} (${ZONE})`, (x) => ({ ...x, schedule: { ...(x.schedule as object), suite: nightSuite } }));
      setComplex('');
    }, nightOn ? `Saved: ${nightSuite} runs at ${describe(night)} (your time).` : 'Saved: no nightly run.');

  const saveWatch = (): Promise<void> =>
    run(async () => {
      if (watchOn && (!watch.days.length || watch.to < watch.from)) throw new Error('Pick at least one day and a start hour before the end hour.');
      await saveSchedule(app.gh!, p, WATCH_FILE, watchOn ? [watchToCron(watch, OFFSET)] : null, `every ${watch.every} h, ${hhmm(watch.from, 0)}–${hhmm(watch.to, 0)} (${ZONE})`);
    }, watchOn ? 'Saved: the site is checked for new deployments.' : 'Saved: the watcher is off.');

  return (
    <div className="box stack" role="region" aria-label="Schedule">
      <b>Schedule</b>
      <div className="muted">Runs on GitHub without anyone starting them. They leave out payment and destructive tests, and post to your alert channels.</div>
      {!st && !err && <div className="muted"><span className="spin" /> Reading the workflow…</div>}

      {st && (
        <div className="stack" role="group" aria-label="Nightly run">
          <label className="chk"><input type="checkbox" checked={nightOn} onChange={(e) => setNightOn(e.target.checked)} /> Nightly run</label>
          {complex && <div className="alert warn">The workflow has a custom schedule ({complex}). Saving here replaces it.</div>}
          {nightOn && (
            <>
              <Days value={night.days} onChange={(days) => setNight({ ...night, days })} label="Nightly days" />
              <div className="row">
                <label className="f">Time ({ZONE})<input type="time" aria-label="Nightly time" value={hhmm(night.hour, night.minute)} onChange={(e) => { const [h, mm] = e.target.value.split(':').map(Number); if (!Number.isNaN(h)) setNight({ ...night, hour: h, minute: mm || 0 }); }} /></label>
                <label className="f">Suite<select aria-label="Nightly suite" value={nightSuite} onChange={(e) => setNightSuite(e.target.value)}>{suites.map((s) => <option key={s}>{s}</option>)}</select></label>
              </div>
              <div className="muted">On GitHub: <code>{toCron(night, OFFSET)}</code> (UTC). GitHub may start it a few minutes late at busy times.</div>
            </>
          )}
          <div className="row"><button className="btn sm" disabled={busy || !st.nightlyFile} onClick={() => void saveNight()}>Save nightly run</button></div>
        </div>
      )}

      {st && (
        <div className="stack" role="group" aria-label="After each deployment">
          <b>After each deployment</b>
          <div className="row">
            <label className="f">Suite<select aria-label="Deployment suite" value={deploySuite} onChange={(e) => setDeploySuite(e.target.value)}>{suites.map((s) => <option key={s}>{s}</option>)}</select></label>
            <button className="btn sm" disabled={busy || deploySuite === (m?.deploy?.suite ?? 'sanity')} onClick={() => void run(() => updateManifest(app.gh!, p, (x) => ({ ...x, deploy: { ...x.deploy, suite: deploySuite } }), `After-deployment suite: ${deploySuite} (QA Forge)`), `Saved: ${deploySuite} runs after each deployment.`)}>Save</button>
          </div>
          <div className="muted"><b>Best:</b> the site team adds this to their deploy pipeline (with a GitHub token that can write to this repo, kept as their secret <code>QA_TESTS_TOKEN</code>):</div>
          <pre className="snippet" aria-label="Deploy command">{deployCommand(p.owner, p.repo, deploySuite)}</pre>
          <div className="row">
            <button className="btn sm" onClick={() => void navigator.clipboard.writeText(deployCommand(p.owner, p.repo, deploySuite)).then(() => setCopied(true))}>{copied ? '✓ Copied' : '📋 Copy for the site team'}</button>
            <button className="btn sm" disabled={busy} onClick={() => void run(() => app.gh!.sendRepositoryEvent(p.owner, p.repo, 'deployed', { suite: deploySuite }), `Test sent: a "${deploySuite}" run (after a deployment) starts on GitHub in a minute. See Run.`)}>▶ Try it now</button>
          </div>

          <label className="chk"><input type="checkbox" checked={watchOn} disabled={!st.watchFile} onChange={(e) => setWatchOn(e.target.checked)} /> Or watch the site for a new version</label>
          <div className="muted">When the site team can't add the command: GitHub checks the site's files on a schedule and starts the tests when they change.</div>
          {!st.watchFile && <div className="alert warn">This project has no deployment watcher yet. Copy <code>.github/workflows/deploy-watch.yml</code> and <code>scripts/qa-forge/deploy-fingerprint.ts</code> from the template.</div>}
          {watchOn && (
            <>
              <Days value={watch.days} onChange={(days) => setWatch({ ...watch, days })} label="Watch days" />
              <div className="row">
                <label className="f">Every<select aria-label="Check every" value={watch.every} onChange={(e) => setWatch({ ...watch, every: Number(e.target.value) })}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} h</option>)}</select></label>
                <label className="f">From<select aria-label="From hour" value={watch.from} onChange={(e) => setWatch({ ...watch, from: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hhmm(h, 0)}</option>)}</select></label>
                <label className="f">To<select aria-label="To hour" value={watch.to} onChange={(e) => setWatch({ ...watch, to: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hhmm(h, 0)}</option>)}</select></label>
              </div>
              <div className="muted" aria-label="Watcher cost">About {watchMinutesPerMonth(watch)} GitHub minutes a month (free on a public repo; a private repo has 2,000 free). The tests start within {watch.every} h of a deployment.</div>
            </>
          )}
          <div className="row"><button className="btn sm" disabled={busy || !st.watchFile} onClick={() => void saveWatch()}>Save watcher</button></div>
        </div>
      )}
      {msg && <div className="alert ok" role="status">{msg}</div>}
      {err && <div className="alert bad" role="alert">{err}</div>}
    </div>
  );
}
