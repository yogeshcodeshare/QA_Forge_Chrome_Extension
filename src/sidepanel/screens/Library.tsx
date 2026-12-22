import { useMemo, useState } from 'react';
import { editChanges, PRIORITIES as CASE_PRIORITIES, retireChanges, SUITES, type CaseChange } from '../../core/caseEdit';
import { renameChanges, renamePlan } from '../../core/renameIds';
import { ImportChecklist } from './ImportChecklist';
import { PendingSaves } from '../components/PendingSaves';
import { SortPlanned } from './SortPlanned';
import { DECISION_LABEL } from '../../core/automate';
import { caseTopic } from '../../core/plans';
import { Studio } from './Studio';
import { filterCases, groupCases, plural, summarize, type Group, type GroupBy } from '../../core/library';
import { grepForIds, saveSuite, validSuiteName } from '../../core/suites';
import type { Priority, TestCase } from '../../core/types';
import { useApp } from '../state';
import { applyRiskTags, untaggedRisky, type Risk } from '../../core/risk';

const PRIORITIES: Priority[] = ['p0', 'p1', 'p2'];

export function LibraryScreen() {
  const app = useApp();
  const d = app.data;
  const [by, setBy] = useState<GroupBy>('page');
  const [text, setText] = useState('');
  const [prio, setPrio] = useState<Priority[]>([]);
  const [auto, setAuto] = useState<'all' | 'automated' | 'manual'>('all');
  const [open, setOpen] = useState<TestCase | null>(null);
  /** The page / feature / suite whose cases are shown; null = the name cards. */
  const [group, setGroup] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [studio, setStudio] = useState<false | { topic?: string }>(false);
  const [importing, setImporting] = useState(false);
  const [sorting, setSorting] = useState(false);
  const plannedCount = app.data?.testCases.filter((c) => c.automation === 'planned').length ?? 0;
  const toggle = (ids: string[], on: boolean): void =>
    setPicked((cur) => {
      const n = new Set(cur);
      ids.forEach((id) => (on ? n.add(id) : n.delete(id)));
      return n;
    });

  const groups = useMemo(() => {
    if (!d) return [];
    return groupCases(filterCases(d.testCases, { text, priorities: prio, automation: auto }), by, d.suites);
  }, [d, by, text, prio, auto]);

  if (!d) return <p className="muted"><span className="spin" /> Loading…</p>;
  if (studio) return <Studio onBack={() => setStudio(false)} topic={studio.topic} />;
  if (importing) return <ImportChecklist onBack={() => setImporting(false)} />;
  if (sorting) return <SortPlanned onBack={() => setSorting(false)} />;
  if (open)
    return (
      <CaseDetail tc={app.data?.testCases.find((t) => t.id === open.id) ?? open} onBack={() => setOpen(null)} repo={app.active!.id}
        onAutomate={!app.active!.local && open.automation === 'planned' ? () => { setOpen(null); setStudio({ topic: caseTopic(open) }); } : undefined} />
    );

  const openGroup = group ? groups.find((g) => g.key === group) : undefined;
  const cardsView = !openGroup && !text.trim() && !picking;
  const runGroup = (g: Group): void =>
    app.runCases({ name: `${g.key} (${by})`, ids: g.cases.filter((c) => c.automation === 'automated').map((c) => c.id) });

  // A case can sit in several suites, so count unique ids, not rows.
  const shown = new Set(groups.flatMap((g) => g.cases.map((c) => c.id))).size;

  return (
    <div className="stack">
      {cardsView && <PendingSaves />}
      <div className="seg" role="group" aria-label="Group by">
        {(['page', 'feature', 'suite'] as GroupBy[]).map((g) => (
          <button key={g} aria-pressed={by === g} onClick={() => { setBy(g); setGroup(null); }}>By {g}</button>
        ))}
      </div>
      <input className="in" placeholder="Search id, title, page, feature…" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search test cases" />
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {PRIORITIES.map((p) => (
          <button key={p} className={`pill ${prio.includes(p) ? 'brand' : ''}`} style={{ border: 0, cursor: 'pointer' }} aria-pressed={prio.includes(p)}
            onClick={() => setPrio(prio.includes(p) ? prio.filter((x) => x !== p) : [...prio, p])}>
            {p}
          </button>
        ))}
        <select className="in" style={{ width: 'auto', marginTop: 0, marginLeft: 'auto' }} value={auto} onChange={(e) => setAuto(e.target.value as typeof auto)} aria-label="Automation filter">
          <option value="all">All</option>
          <option value="automated">Automated</option>
          <option value="manual">Manual</option>
        </select>
      </div>
      <div className="toolbar">
        <span className="muted count">{shown} of {d.testCases.length} cases</span>
        {!app.active!.local && <button className="btn sm" onClick={() => setImporting(true)} title="Excel or CSV checklist → test cases">⬆ Import checklist</button>}
        {!app.active!.local && plannedCount > 0 && <button className="btn sm" onClick={() => setSorting(true)} title="Automate now / later / keep manual, with a reason">🧭 Sort planned ({plannedCount})</button>}
        {!app.active!.local && <button className="btn sm" onClick={() => setStudio({})} title="Playwright planner + generator with Claude Code on this PC">🤖 Plan &amp; write tests</button>}
        <button className={`btn sm ${picking ? 'primary' : ''}`} onClick={() => { setPicking(!picking); setPicked(new Set()); }} aria-pressed={picking}>
          {picking ? 'Cancel selection' : '☑ Build a suite'}
        </button>
      </div>

      {!app.active!.local && <RiskTags />}
      {!app.active!.local && <RenameIds />}

      {/* Plan 1E: names first (page / feature / suite cards); a search or building a suite lists the cases directly. */}
      {cardsView ? (
        <div className="namecards" role="list" aria-label={`${by}s`}>
          {groups.map((g) => (
            <NameCard key={g.key} g={g} canRun={!app.active?.local} onOpen={() => setGroup(g.key)} onRun={() => runGroup(g)} />
          ))}
        </div>
      ) : (
        <>
          {openGroup && (
            <button className="linkbtn" style={{ alignSelf: 'flex-start' }} onClick={() => setGroup(null)}>← All {by === 'feature' ? 'features' : by === 'suite' ? 'suites' : 'pages'}</button>
          )}
          {(openGroup ? [openGroup] : groups).map((g) => (
            <section key={g.key}>
              <h3 className="row">
                {picking && (
                  <input type="checkbox" aria-label={`Select all in ${g.key}`} checked={g.cases.every((c) => picked.has(c.id))} onChange={(e) => toggle(g.cases.map((c) => c.id), e.target.checked)} />
                )}
                <span className="grow">{g.key} ({g.cases.length})</span>
                {!picking && !app.active?.local && g.cases.some((c) => c.automation === 'automated') && (
                  <button className="btn sm" title={`Run the automated cases of ${g.key}`} aria-label={`Run ${g.key}`}
                    onClick={() => runGroup(g)}>▶ Run</button>
                )}
              </h3>
              <div className="list">
                {g.cases.map((tc) => (
                  <div key={`${g.key}-${tc.id}`} className="li click" role="button" tabIndex={0}
                    onClick={() => (picking ? toggle([tc.id], !picked.has(tc.id)) : setOpen(tc))}
                    onKeyDown={(e) => e.key === 'Enter' && (picking ? toggle([tc.id], !picked.has(tc.id)) : setOpen(tc))}>
                    {picking && <input type="checkbox" aria-label={`Select ${tc.id}`} checked={picked.has(tc.id)} onChange={() => undefined} tabIndex={-1} />}
                    <div className="t">
                      <b>{tc.id} {tc.title}</b>
                      <small>{by === 'page' ? tc.feature : tc.page} · {tc.priority}</small>
                    </div>
                    {tc.automation === 'automated' ? (
                      <span className="pill ok">auto</span>
                    ) : (
                      <span className="pill warn">{tc.automation}</span>
                    )}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </>
      )}
      {groups.length === 0 && <p className="muted">No cases match.</p>}
      {picking && picked.size > 0 && !app.active?.local && (
        <button className="btn block" onClick={() => app.runCases({ name: `${picked.size} selected case${picked.size > 1 ? 's' : ''}`, ids: [...picked] })}>▶ Run the {picked.size} selected now (no suite needed)</button>
      )}
      {picking && <SuiteBar ids={[...picked]} onDone={() => { setPicking(false); setPicked(new Set()); }} />}
    </div>
  );
}

/** A page / feature / suite name with its counts; click to see its cases. */
function NameCard({ g, canRun, onOpen, onRun }: { g: Group; canRun: boolean; onOpen: () => void; onRun: () => void }) {
  const s = summarize(g);
  return (
    <div className="namecard" role="listitem">
      <button className="open" onClick={onOpen} aria-label={`Open ${s.key} (${plural(s.total, 'case')})`}>
        <b>{s.key}</b>
        <small>
          {plural(s.total, 'case')} · {s.automated === 0 ? 'manual only' : `${s.automated} automated${s.manual ? ` · ${s.manual} manual` : ''}`}
        </small>
        <small className="muted">{s.priorities}</small>
      </button>
      {canRun && s.automated > 0 && (
        <button className="btn sm" title={`Run the ${plural(s.automated, 'automated case')} of ${s.key}`} aria-label={`Run ${s.key}`} onClick={onRun}>▶ Run</button>
      )}
    </div>
  );
}

function SuiteBar({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const app = useApp();
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const exists = !!app.data?.suites.suites[name];
  const nameErr = name ? validSuiteName(name) : null;

  async function save(): Promise<void> {
    if (!app.gh || !app.active) return;
    setBusy(true);
    setErr(null);
    try {
      await saveSuite(app.gh, app.active, name, { description: desc.trim() || `${ids.length} selected cases`, grep: grepForIds(ids) });
      await app.refresh();
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="box stack suitebar" role="region" aria-label="New suite">
      <b>{ids.length} selected</b>
      <label className="f">Suite name<input value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="release-sanity" spellCheck={false} /></label>
      <label className="f">Description<input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What this suite is for" /></label>
      {nameErr && <div className="alert warn">{nameErr}</div>}
      {exists && !nameErr && <div className="alert warn">A suite called "{name}" exists: saving replaces it.</div>}
      {err && <div className="alert bad" role="alert">{err}</div>}
      <button className="btn primary block" disabled={busy || !ids.length || !name || !!nameErr} onClick={() => void save()}>
        {busy ? <span className="spin" /> : `Save suite to GitHub (${ids.length})`}
      </button>
      <div className="muted">Writes suites.json in the project repo (one commit). Runs pick it up by name.</div>
    </div>
  );
}

/** Phase 3.7: edit the case (one commit); the spec's title and tags follow when the spec is its own. */
function EditCase({ tc, onDone }: { tc: TestCase & { path: string }; onDone: (notes: string[]) => void }) {
  const app = useApp();
  const [title, setTitle] = useState(tc.title);
  const [priority, setPriority] = useState(tc.priority);
  const [suites, setSuites] = useState(tc.suites);
  const [steps, setSteps] = useState(tc.steps.join('\n'));
  const [expected, setExpected] = useState(tc.expected);
  const [notes, setNotes] = useState(tc.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function save(): Promise<void> {
    setBusy(true);
    setErr('');
    try {
      const c = await editChanges(app.gh!, app.active!, tc, { title, priority, suites, steps: steps.split('\n'), expected: expected.trim(), notes: notes.trim() || undefined });
      await app.gh!.commitFiles(app.active!.owner, app.active!.repo, app.active!.defaultBranch, c.changes, c.message);
      await app.refresh();
      onDone(c.notes);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="stack card" aria-label="Edit test case">
      <label>Title<input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label>Priority
        <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>{CASE_PRIORITIES.map((x) => <option key={x}>{x}</option>)}</select>
      </label>
      <div className="row" role="group" aria-label="Suites">
        {SUITES.map((s) => (
          <label key={s} className="row" style={{ gap: 4 }}>
            <input type="checkbox" checked={suites.includes(s)} onChange={(e) => setSuites(e.target.checked ? SUITES.filter((x) => x === s || suites.includes(x)) : suites.filter((x) => x !== s))} />
            {s}
          </label>
        ))}
      </div>
      <label>Steps (one per line)<textarea rows={Math.min(10, Math.max(3, steps.split('\n').length))} value={steps} onChange={(e) => setSteps(e.target.value)} /></label>
      <label>Expected<textarea rows={2} value={expected} onChange={(e) => setExpected(e.target.value)} /></label>
      <label>Notes<textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      {err && <div className="alert bad" role="alert">{err}</div>}
      <button className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? <span className="spin" /> : 'Save to GitHub'}</button>
      <div className="muted">One commit on {app.active!.defaultBranch}.</div>
    </section>
  );
}

function CaseDetail({ tc, onBack, repo, onAutomate }: { tc: TestCase; onBack: () => void; repo: string; onAutomate?: () => void }) {
  const app = useApp();
  const [mode, setMode] = useState<'view' | 'edit' | 'retire'>('view');
  const [done, setDone] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const canChange = !!tc.path && !!app.gh && !app.active?.local;
  async function retire(): Promise<void> {
    setBusy(true);
    setErr('');
    try {
      const c: CaseChange = await retireChanges(app.gh!, app.active!, { id: tc.id, title: tc.title, spec: tc.spec, path: tc.path! });
      await app.gh!.commitFiles(app.active!.owner, app.active!.repo, app.active!.defaultBranch, c.changes, c.message);
      await app.refresh();
      setDone([`${tc.id} was retired.`, ...c.notes]);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (done && mode === 'retire')
    return (
      <div className="stack">
        <button className="linkbtn" onClick={onBack}>← Back to library</button>
        {done.map((n) => <div key={n} className="alert ok" role="status">{n}</div>)}
      </div>
    );
  return (
    <div className="stack">
      <button className="linkbtn" onClick={onBack}>← Back to library</button>
      {canChange && (
        <div className="row">
          <button className="btn sm" aria-pressed={mode === 'edit'} onClick={() => { setMode(mode === 'edit' ? 'view' : 'edit'); setDone(null); }}>✎ Edit</button>
          <button className="btn sm" aria-pressed={mode === 'retire'} onClick={() => setMode(mode === 'retire' ? 'view' : 'retire')}>🗄 Retire</button>
        </div>
      )}
      {done && mode !== 'retire' && done.map((n) => <div key={n} className="alert info" role="status">{n}</div>)}
      {mode === 'edit' && canChange && <EditCase tc={tc as TestCase & { path: string }} onDone={(notes) => { setDone(['Saved to GitHub.', ...notes]); setMode('view'); }} />}
      {mode === 'retire' && canChange && (
        <div className="alert warn stack" role="group" aria-label="Retire test case">
          <div>Retire <b>{tc.id}</b>? Its test case file{tc.spec ? ' and its Playwright test' : ''} are deleted and it leaves your suites. GitHub keeps the history (it can be restored from there).</div>
          {err && <div className="alert bad" role="alert">{err}</div>}
          <div className="row">
            <button className="btn danger sm" disabled={busy} onClick={() => void retire()}>{busy ? <span className="spin" /> : `Retire ${tc.id}`}</button>
            <button className="btn sm" onClick={() => setMode('view')}>Cancel</button>
          </div>
        </div>
      )}
      <h2>{tc.id} · {tc.title}</h2>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <span className="pill">{tc.page}</span>
        <span className="pill">{tc.feature}</span>
        <span className="pill">{tc.priority}</span>
        {tc.suites.map((s) => <span key={s} className="pill brand">{s}</span>)}
        <span className={`pill ${tc.automation === 'automated' ? 'ok' : 'warn'}`}>{tc.automation}</span>
      </div>
      <dl className="detail">
        {tc.preconditions?.length ? (<><dt>Preconditions</dt><dd><ul>{tc.preconditions.map((p) => <li key={p}>{p}</li>)}</ul></dd></>) : null}
        <dt>Steps</dt>
        <dd><ol>{tc.steps.map((s, i) => <li key={i}>{s}</li>)}</ol></dd>
        <dt>Expected</dt>
        <dd>{tc.expected}</dd>
        {tc.notes && (<><dt>Notes</dt><dd>{tc.notes}</dd></>)}
        {tc.spec && (<><dt>Playwright test</dt><dd><a href={`https://github.com/${repo}/blob/HEAD/${tc.spec}`} target="_blank" rel="noreferrer">{tc.spec}</a></dd></>)}
        {tc.sourceId && (<><dt>Id in your checklist</dt><dd>{tc.sourceId}</dd></>)}
        {tc.triage && (<><dt>Sorted</dt><dd aria-label="Sorted">{DECISION_LABEL[tc.triage.decision]}: {tc.triage.reason}{tc.triage.by === 'ai' ? ' (AI)' : ''}</dd></>)}
        {tc.path && (<><dt>Test case file</dt><dd><a href={`https://github.com/${repo}/blob/HEAD/${tc.path}`} target="_blank" rel="noreferrer">{tc.path}</a></dd></>)}
      </dl>
      {onAutomate && (
        <button className="btn" onClick={onAutomate} title="The Playwright planner explores the page for this case and writes a plan; then the generator writes the test">🤖 Automate with Claude Code</button>
      )}
    </div>
  );
}

/** G1: cases saved before the production guard that look like they pay or change data: confirm and tag them. */
/** One-time: old ids (TC-HOME-007) → TC-<PAGE>-<FEATURE>-<NNN>, old id kept as legacyId. */
function RenameIds() {
  const app = useApp();
  const plan = useMemo(() => renamePlan(app.data?.testCases ?? []), [app.data]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [hidden, setHidden] = useState(false);
  if (msg) return <div className="alert ok" role="status">{msg}</div>;
  if (!plan.size || hidden) return null;
  async function apply(): Promise<void> {
    setBusy(true);
    setErr('');
    try {
      const { changes, map } = await renameChanges(app.gh!, app.active!);
      if (!changes.length) return setMsg('Nothing to rename.');
      await app.gh!.commitFiles(app.active!.owner, app.active!.repo, app.active!.defaultBranch, changes, `Rename ${map.size} test case ids to TC-<PAGE>-<FEATURE>-<NNN> (old ids kept as legacyId)`);
      await app.refresh();
      setMsg(`Renamed ${map.size} test case${map.size === 1 ? '' : 's'} (${changes.length} file changes, one commit). Old ids are kept as "legacyId".`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const rows = [...plan].slice(0, 8);
  return (
    <div className="alert info stack" aria-label="New test case ids">
      <b>New id format: TC-&lt;PAGE&gt;-&lt;FEATURE&gt;-&lt;NNN&gt;</b>
      <div className="muted">{plan.size} test case{plan.size === 1 ? ' has' : 's have'} an old id. Renaming moves the files, renames the specs and updates every mention in one commit. Each case keeps its old id as "legacyId".</div>
      <div className="muted" aria-label="Renames">{rows.map(([o, n]) => <div key={o}>{o} → <b>{n}</b></div>)}{plan.size > rows.length && <div>… and {plan.size - rows.length} more</div>}</div>
      <div className="row">
        <button className="btn primary sm" disabled={busy} onClick={() => void apply()}>{busy ? <span className="spin" /> : `Rename ${plan.size} ids on GitHub`}</button>
        <button className="btn sm" onClick={() => setHidden(true)}>Not now</button>
      </div>
      {err && <div className="alert bad" role="alert">{err}</div>}
    </div>
  );
}

function RiskTags() {
  const app = useApp();
  const list = useMemo(() => untaggedRisky(app.data?.testCases ?? []), [app.data]);
  const [choice, setChoice] = useState<Record<string, Risk | 'skip'>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  if (!list.length && !msg) return null;
  if (!list.length) return <div className="alert ok" role="status">{msg}</div>;
  async function apply(): Promise<void> {
    setBusy(true);
    setErr('');
    try {
      const picks = list.flatMap((tc) => {
        const r = choice[tc.id] ?? tc.suggested;
        return [{ tc, risk: r === 'skip' ? ('none' as const) : r }];
      });
      const r = await applyRiskTags(app.gh!, app.active!, picks);
      await app.refresh();
      setMsg(`Saved ${picks.length} test case${picks.length === 1 ? '' : 's'} (${r.files} files, one commit). Production runs leave them out now.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="box stack" aria-label="Production guard tags" open>
      <summary><b>🛡 {list.length} older test case{list.length === 1 ? '' : 's'} may pay or change data on the live site</b></summary>
      <div className="muted">Saved before the production guard, so nothing marks them yet. Confirm each one: QA Forge adds @payment / @destructive to the test case and its spec.</div>
      {list.map((tc) => (
        <div key={tc.id} className="row" style={{ flexWrap: 'wrap' }}>
          <span className="grow"><b>{tc.id}</b> {tc.title} <span className="muted">({tc.why})</span></span>
          <select className="in" style={{ width: 'auto', marginTop: 0 }} aria-label={`Risk of ${tc.id}`} value={choice[tc.id] ?? tc.suggested} onChange={(e) => setChoice({ ...choice, [tc.id]: e.target.value as Risk | 'skip' })}>
            <option value="payment">💳 Pays / orders</option>
            <option value="destructive">✎ Changes data</option>
            <option value="skip">Safe: leave it</option>
          </select>
        </div>
      ))}
      <button className="btn primary" disabled={busy} onClick={() => void apply()}>{busy ? <span className="spin" /> : 'Save these tags to GitHub'}</button>
      {err && <div className="alert bad" role="alert">{err}</div>}
    </details>
  );
}
