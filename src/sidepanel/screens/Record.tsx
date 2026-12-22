import { useEffect, useMemo, useRef, useState } from 'react';
import { openTab, showPanelOn } from '../tabs';
import { hasSiteAccess, originPattern, requestSiteAccess } from '../../shared/storage';
import { environmentsOf } from '../../core/environments';
import { StepRow } from '../components/StepList';
import { TourPanel } from '../components/TourPanel';
import { tourFeature } from '../../core/tour';
import { db } from '../../shared/db';
import { useDraft, useDrafts, useSpeech } from '../hooks';
import { useApp } from '../state';

const send = <T,>(msg: unknown): Promise<T> => chrome.runtime.sendMessage(msg) as Promise<T>;

export function RecordScreen() {
  const app = useApp();
  return app.rec ? <Recording /> : <StartRecording />;
}

/** Standard e-commerce pages (ids are what goes into test cases and tags, e.g. @cart). */
const STANDARD_PAGES = [
  { id: 'home', name: 'Home' },
  { id: 'search', name: 'Search results' },
  { id: 'plp', name: 'Category / product list (PLP)' },
  { id: 'pdp', name: 'Product detail (PDP)' },
  { id: 'cart', name: 'Cart' },
  { id: 'checkout', name: 'Checkout' },
  { id: 'login', name: 'Login / register' },
  { id: 'account', name: 'My account' },
  { id: 'wishlist', name: 'Wishlist' },
  { id: 'order', name: 'Order confirmation' },
];
const PAGE_NAMES: Record<string, string> = Object.fromEntries(STANDARD_PAGES.map((p) => [p.id, p.name]));
const slugify = (s: string): string => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** A dropdown of known values, with "Other…" to type your own (shown as a text box). */
function PickOrType({ label, value, onChange, options, names = {}, otherLabel, placeholder }: {
  label: string; value: string; onChange: (v: string) => void; options: string[]; names?: Record<string, string>; otherLabel: string; placeholder: string;
}) {
  const [custom, setCustom] = useState(() => !!value && !options.includes(value));
  const OTHER = '__other__';
  // a value set from outside (e.g. the site tour's "tour-home") that is not in the list shows as typed text
  if (!options.length || custom || (value && !options.includes(value))) {
    return (
      <label className="f grow">
        {label}
        <input aria-label={label} value={value} onChange={(e) => onChange(e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-'))} onBlur={(e) => onChange(slugify(e.target.value))} placeholder={placeholder} autoFocus={custom} />
        {options.length > 0 && <button type="button" className="linkbtn" onClick={() => { setCustom(false); onChange(options[0]); }}>← choose from list</button>}
      </label>
    );
  }
  return (
    <label className="f grow">
      {label}
      <select aria-label={label} value={options.includes(value) ? value : ''} onChange={(e) => (e.target.value === OTHER ? (setCustom(true), onChange('')) : onChange(e.target.value))}>
        {!options.includes(value) && <option value="" disabled>Choose…</option>}
        {options.map((o) => <option key={o} value={o}>{names[o] ? `${names[o]} (${o})` : o}</option>)}
        <option value={OTHER}>＋ {otherLabel}</option>
      </select>
    </label>
  );
}

/** Choose page/feature and the tab, then start. */
function StartRecording() {
  const app = useApp();
  const p = app.active!;
  const pages = useMemo(() => {
    const fromCases = app.data?.testCases.map((t) => t.page) ?? [];
    const known = [...(app.data?.manifest?.pages ?? []), ...fromCases];
    return [...STANDARD_PAGES.map((x) => x.id), ...[...new Set(known)].filter((x) => !STANDARD_PAGES.some((s) => s.id === x)).sort()];
  }, [app.data]);
  const features = useMemo(() => {
    const fromCases = app.data?.testCases.map((t) => t.feature) ?? [];
    return [...new Set([...(app.data?.manifest?.features ?? []), ...fromCases])].sort();
  }, [app.data]);
  const [page, setPage] = useState('home');
  const [feature, setFeature] = useState('');
  const [mode, setMode] = useState<'case' | 'feature'>('case');
  const [tabs, setTabs] = useState<chrome.tabs.Tab[]>([]);
  const [tabId, setTabId] = useState<number | null>(null);
  const [site, setSite] = useState<boolean | null>(null);
  const [allSites, setAllSites] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Record on any of the project's sites (production, QA, dev…): the saved test runs on whichever one a run picks.
  const envs = environmentsOf(app.data?.manifest ?? null, p.baseUrl);
  const [envName, setEnvName] = useState<string>('');
  const env = envs.find((e) => e.name === envName) ?? envs.find((e) => e.baseUrl === p.baseUrl.replace(/\/+$/, '')) ?? envs[0];
  const base = env?.baseUrl ?? p.baseUrl;
  const origin = originPattern(base);
  const host = (() => {
    try {
      return new URL(base).host;
    } catch {
      return base;
    }
  })();

  async function refreshTabs(): Promise<void> {
    setSite(await hasSiteAccess(base));
    setAllSites(await chrome.permissions.contains({ origins: ['<all_urls>'] }).catch(() => false));
    // Tabs on the project's site (their URLs are visible once site access is granted).
    const all = await chrome.tabs.query({});
    const mine = all.filter((t) => t.url && t.url.includes(`//${host}`));
    setTabs(mine);
    const preferred = mine.find((t) => t.active) ?? mine[0];
    setTabId((cur) => (cur && mine.some((t) => t.id === cur) ? cur : preferred?.id ?? null));
  }

  useEffect(() => {
    void refreshTabs();
    const onUpd = (): void => void refreshTabs();
    chrome.tabs.onUpdated.addListener(onUpd);
    chrome.tabs.onRemoved.addListener(onUpd);
    return () => {
      chrome.tabs.onUpdated.removeListener(onUpd);
      chrome.tabs.onRemoved.removeListener(onUpd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.id, base]);

  async function openSite(): Promise<void> {
    const url = new URL(app.data?.manifest?.project.homePath ?? '/', base + '/').href;
    const t = await openTab(url);
    setTabId(t.id ?? null);
  }

  async function start(): Promise<void> {
    if (!tabId) return;
    // Chrome only allows screenshots with all-sites access (or activeTab, which is lost on every
    // navigation). Ask first, while this click still counts as a user gesture; recording works without it.
    const screenshots = (await chrome.permissions.contains({ origins: ['<all_urls>'] }).catch(() => false)) || (await chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => false));
    setBusy(true);
    setErr(null);
    app.clearRecError();
    await showPanelOn(tabId); // the recorded tab comes to the front: the panel must be there too
    const r = await send<{ draftId?: string; error?: string }>({ type: 'REC_START', projectId: p.id, page: page.trim() || 'home', feature: feature.trim() || 'general', tabId, screenshots, mode });
    setBusy(false);
    if (r?.error) setErr(r.error);
  }

  return (
    <div className="stack">
      <h2>Record a flow</h2>
      <p className="muted">Use the website normally. Each click, typed value and choice becomes a step with a screenshot. Speak to add notes.</p>

      {site === false && origin && (
        <div className="alert warn row">
          <span className="grow">Allow QA Forge on {host} to record there.</span>
          <button className="btn sm" onClick={async () => { await requestSiteAccess(base); await refreshTabs(); }}>Allow</button>
        </div>
      )}

      <TourPanel onPick={(a) => { setMode('feature'); setPage(a.page); setFeature(tourFeature(a.id)); }} />

      <fieldset className="modepick" aria-label="What are you recording?">
        <legend>What are you recording?</legend>
        <label className={`modeopt ${mode === 'case' ? 'on' : ''}`}>
          <input type="radio" name="recmode" checked={mode === 'case'} onChange={() => setMode('case')} />
          <span>
            <b>One test case</b>
            <small>One scenario with a clear result. Click through it and add checks (Alt+C) for what must be true.</small>
          </span>
        </label>
        <label className={`modeopt ${mode === 'feature' ? 'on' : ''}`}>
          <input type="radio" name="recmode" checked={mode === 'feature'} onChange={() => setMode('feature')} />
          <span>
            <b>A whole feature</b>
            <small>Walk through the feature and explain it out loud: rules, variations, what must be true. AI turns it into test cases.</small>
          </span>
        </label>
      </fieldset>

      <div className="row" style={{ alignItems: 'flex-start' }}>
        <PickOrType label="Page" value={page} onChange={setPage} options={pages} names={PAGE_NAMES} otherLabel="Other page…" placeholder="e.g. store-locator" />
        <PickOrType label="Feature" value={feature} onChange={setFeature} options={features} otherLabel="New feature…" placeholder="e.g. banner, coupon" />
      </div>

      {envs.length > 1 && (
        <label className="f">
          Record on
          <select aria-label="Record on" value={env?.name ?? ''} onChange={(e) => setEnvName(e.target.value)}>
            {envs.map((e) => <option key={e.name} value={e.name}>{e.name}{e.production ? ' (production)' : ''} · {e.baseUrl.replace(/^https?:\/\//, '')}</option>)}
          </select>
          <small className="muted">The saved test runs on any site you pick when running.</small>
        </label>
      )}

      <label className="f">
        Tab to record
        <select value={tabId ?? ''} onChange={(e) => setTabId(Number(e.target.value))} disabled={!tabs.length}>
          {!tabs.length && <option value="">No {host} tab open</option>}
          {tabs.map((t) => <option key={t.id} value={t.id}>{t.title?.slice(0, 50) || t.url}</option>)}
        </select>
      </label>
      {!tabs.length && <button className="btn block" onClick={openSite}>Open {host}</button>}

      <button className="btn rec block" disabled={busy || !tabId || site === false} onClick={start}>
        {busy ? <span className="spin" /> : '● Start recording'}
      </button>
      {!allSites && <div className="muted">Chrome will ask for access to all sites: Chrome only allows screenshots with it. Say no to record without screenshots.</div>}
      {(err ?? app.recError) && <div className="alert bad" role="alert">{err ?? app.recError}</div>}
      <div className="muted">Shortcuts while recording: <b>Alt+C</b> add a check · <b>Esc</b> cancel check.</div>
      <MyRecordings projectId={p.id} />
    </div>
  );
}

/** Every recording of this project stays in this browser until you delete it: open one to continue. */
function MyRecordings({ projectId }: { projectId: string }) {
  const app = useApp();
  const drafts = useDrafts(projectId).filter((d) => d.status !== 'recording');
  if (!drafts.length) return null;
  const label = (s: string): string => (s === 'saved' ? 'saved to repo' : 'not saved yet');
  return (
    <section className="stack" aria-label="My recordings">
      <h3 style={{ marginBottom: 0 }}>My recordings ({drafts.length})</h3>
      <div className="muted">Kept in this browser. Open one to continue reviewing, export the PDF again, or save it.</div>
      <div className="list">
        {drafts.map((r) => (
          <div key={r.id} className="li" data-testid="my-recording">
            <div className="t grow click" role="button" tabIndex={0} onClick={() => app.openReview(r.id)} onKeyDown={(e) => e.key === 'Enter' && app.openReview(r.id)}>
              <b>{r.title || `${r.page} → ${r.feature || 'recording'}`}</b>
              <small>{r.mode === 'feature' ? 'Whole feature' : 'One test case'} · {r.steps.filter((s) => s.type !== 'note').length} steps · {new Date(r.updatedAt).toLocaleString()}</small>
            </div>
            <span className={`pill ${r.status === 'saved' ? 'ok' : 'brand'}`}>{label(r.status)}</span>
            <button className="btn sm" onClick={() => app.openReview(r.id)}>Open</button>
            <button className="btn sm danger" title="Delete this recording" aria-label={`Delete ${r.title || r.page}`}
              onClick={async () => {
                if (!confirm(`Delete the recording "${r.title || `${r.page} → ${r.feature}`}" and its screenshots from this browser? This can't be undone.`)) return;
                await db.deleteDraft(r.id);
                chrome.runtime.sendMessage({ type: 'DRAFT_UPDATED', draftId: r.id }).catch(() => undefined);
              }}>✕</button>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Live step list while recording. */
function Recording() {
  const app = useApp();
  const rec = app.rec!;
  const [draft] = useDraft(rec.draftId);
  const [manual, setManual] = useState('');
  const [note, setNote] = useState('');
  const [stopping, setStopping] = useState(false);
  const speech = useSpeech((t, startedAt) => void send({ type: 'REC_NOTE', note: t, spokenAt: startedAt }));
  const elapsed = useElapsed(rec.startedAt);

  async function stop(): Promise<void> {
    setStopping(true);
    const r = await send<{ draftId?: string } | null>({ type: 'REC_STOP' });
    setStopping(false);
    if (r?.draftId) app.openReview(r.draftId);
  }

  // Keep the newest step in view (the list scrolls; the controls below never move off screen).
  const listRef = useRef<HTMLDivElement>(null);
  const count = draft?.steps.length ?? 0;
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [count]);

  return (
    <div className="recview">
      <div className="row">
        <span className="pill bad">● Recording {elapsed}</span>
        <span className="muted">{draft?.page} → {draft?.feature}</span>
      </div>
      {app.recError && <div className="alert warn" role="alert">{app.recError}</div>}
      {!rec.screenshots && <div className="alert warn">Screenshots are off: Chrome needs “access to all sites” to capture the page. Steps are still recorded.</div>}

      <div className="list recsteps" ref={listRef} aria-live="polite" aria-label="Recorded steps">
        {draft?.steps.length ? draft.steps.map((s) => <StepRow key={s.id} s={s} />) : <div className="li muted">Waiting for your first action…</div>}
      </div>

      <div className="reccontrols stack">
      <div className="row">
        <button className={`btn grow ${rec.checkMode ? 'primary' : ''}`} onClick={() => void send({ type: 'REC_CHECK_MODE', on: !rec.checkMode })} aria-pressed={rec.checkMode}>
          ✓ {rec.checkMode ? 'Click an element on the page…' : 'Add check (Alt+C)'}
        </button>
        <button className="btn" onClick={() => void send({ type: 'REC_SHOT' })} title="Add a step with a screenshot of the page right now">📸 Screenshot</button>
        {speech.supported && (
          <button className={`btn ${speech.listening ? 'primary' : ''}`} onClick={speech.toggle} aria-pressed={speech.listening} title="Voice notes">
            🎙 {speech.listening ? 'On' : 'Mic'}
          </button>
        )}
      </div>
      {speech.interim && <div className="muted">🎙 {speech.interim}…</div>}
      {speech.error === 'mic-permission' && (
        <div className="alert warn row">
          <span className="grow">Chrome needs your OK to use the microphone.</span>
          <button className="btn sm" onClick={() => void openTab(chrome.runtime.getURL('mic.html'))}>Allow microphone</button>
        </div>
      )}
      {speech.error && speech.error !== 'mic-permission' && <div className="alert warn">Voice: {speech.error}</div>}

      <form className="row" onSubmit={(e) => { e.preventDefault(); if (note.trim()) { void send({ type: 'REC_NOTE', note }); setNote(''); } }}>
        <input className="in grow" style={{ marginTop: 0 }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Type a note for the last step" aria-label="Note" />
        <button className="btn" disabled={!note.trim()}>Add note</button>
      </form>
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (manual.trim()) { void send({ type: 'REC_MANUAL', instruction: manual }); setManual(''); } }}>
        <input className="in grow" style={{ marginTop: 0 }} value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Manual step, e.g. Enter the OTP" aria-label="Manual step" />
        <button className="btn" disabled={!manual.trim()}>✋ Add</button>
      </form>

      <button className="btn primary block" onClick={stop} disabled={stopping}>{stopping ? <span className="spin" /> : '■ Stop & review'}</button>
      </div>
    </div>
  );
}

function useElapsed(since: number): string {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - since) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
