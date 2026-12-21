import { CircleDot, LibraryBig, Pencil, Play, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { stats } from '../../core/library';
import { hasSiteAccess, requestSiteAccess } from '../../shared/storage';
import { useDrafts } from '../hooks';
import { SetupCard } from './Setup';
import { DocumentCard } from '../components/DocumentCard';
import { TOUR_AREAS, tourProgress } from '../../core/tour';
import { useApp } from '../state';
import { db } from '../../shared/db';
import { suiteDefaultsOf, type RunRecord } from '../../core/runs';
import { lastNightly, syncGitHubRuns } from '../syncRuns';

export function HomeScreen() {
  const app = useApp();
  const p = app.active!;
  const d = app.data;
  const drafts = useDrafts(p.id);
  const [site, setSite] = useState<boolean | null>(null);
  // G1: the latest nightly run on GitHub (scheduled), without opening the Run screen.
  const [nightly, setNightly] = useState<RunRecord | undefined>();
  useEffect(() => {
    let alive = true;
    const show = (): void => void db.listRuns(p.id).then((r) => alive && setNightly(lastNightly(r)));
    show();
    if (app.gh && !p.local) void syncGitHubRuns(app.gh, p, 5, suiteDefaultsOf(app.data?.manifest)).then((n) => n && show(), () => undefined);
    return () => {
      alive = false;
    };
  }, [app.gh, p]);

  useEffect(() => {
    void hasSiteAccess(p.baseUrl).then(setSite);
  }, [p.baseUrl]);

  const s = d ? stats(d.testCases, d.suites) : null;
  const max = Math.max(1, ...(s?.byPage.map((x) => x.count) ?? [1]));
  const host = (() => {
    try {
      return new URL(p.baseUrl).host;
    } catch {
      return p.baseUrl;
    }
  })();

  return (
    <div className="stack">
      <div className="row hero">
        <div className="grow">
          <h2 style={{ margin: 0 }}>{p.name}</h2>
          <div className="muted">
            {p.local ? <span className="pill">local only</span> : <a href={`https://github.com/${p.id}`} target="_blank" rel="noreferrer">{p.id}</a>} · {p.baseUrl}
            {!p.local && app.data?.manifest && (
              <button className="linkbtn" style={{ marginLeft: 6 }} aria-label="Edit the website addresses" title="Edit the main address and the other sites (qa, dev...)"
                onClick={() => {
                  app.go('settings');
                  setTimeout(() => document.querySelector('[aria-label="Environments"]')?.scrollIntoView({ block: 'start' }), 60);
                }}>
                <Pencil size={12} style={{ verticalAlign: -1 }} /> sites{(app.data.manifest.environments?.length ?? 0) > 0 ? ` (${(app.data.manifest.environments?.length ?? 0) + 1})` : ''}
              </button>
            )}
          </div>
        </div>
        {!p.local && (
          <button className="btn sm" onClick={() => void app.refresh()} disabled={app.loading} title="Reload from GitHub">
            {app.loading ? <span className="spin" /> : <RefreshCw size={14} aria-label="Reload" />}
          </button>
        )}
      </div>

      {app.error && !p.local && <div className="alert bad" role="alert">{app.error}</div>}

      {site === false && (
        <div className="alert warn row">
          <span className="grow">QA Forge can't access {host} yet (needed to record and run).</span>
          <button className="btn sm" onClick={async () => setSite(await requestSiteAccess(p.baseUrl))}>Allow site access</button>
        </div>
      )}

      <div className="quick" style={p.local ? { gridTemplateColumns: '1fr' } : undefined}>
        <button className="btn rec" onClick={() => app.go('record')}><CircleDot size={20} aria-hidden />Record a test</button>
        {!p.local && <button className="btn primary" onClick={() => app.go('run')}><Play size={20} aria-hidden />Run tests</button>}
        {!p.local && <button className="btn" onClick={() => app.go('library')}><LibraryBig size={20} aria-hidden />Test library</button>}
      </div>

      <SetupCard />

      {!p.local && app.gh && <DocumentCard />}
      {d && (() => {
        const n = tourProgress(drafts).size;
        return n < TOUR_AREAS.length ? (
          <div className="box row" aria-label="Site tour step">
            <div className="grow">
              <b>🧭 Site tour</b> <span className="muted">(optional, recommended) · {n} of {TOUR_AREAS.length} areas</span>
              <div className="muted">Show QA Forge the website area by area: it builds page objects and proposes positive test cases.</div>
            </div>
            <button className="btn sm" onClick={() => app.go('record')}>{n ? 'Continue' : 'Start'}</button>
          </div>
        ) : null;
      })()}

      {drafts.length > 0 && (
        <>
          <h3>Recordings ({drafts.length})</h3>
          <div className="list">
            {drafts.slice(0, 8).map((r) => (
              <div key={r.id} className="li click" role="button" tabIndex={0} onClick={() => app.openReview(r.id)} onKeyDown={(e) => e.key === 'Enter' && app.openReview(r.id)}>
                <div className="t">
                  <b>{r.title || `${r.page} → ${r.feature}`}</b>
                  <small>{r.steps.length} steps · {new Date(r.updatedAt).toLocaleString()}</small>
                </div>
                <span className={`pill ${r.status === 'recording' ? 'bad' : r.status === 'saved' ? 'ok' : 'brand'}`}>{r.status}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {p.local && (
        <div className="alert info">Local project: recordings, documents and PDF export work offline. Connect GitHub (Settings) to save test cases and run suites.</div>
      )}

      {nightly && (
        <div className={`alert ${nightly.results ? (nightly.results.totals.failed ? 'bad' : 'ok') : nightly.conclusion === 'success' ? 'ok' : 'warn'}`} role="status" aria-label="Last nightly run">
          🌙 Last nightly run ({new Date(nightly.startedAt).toLocaleString()}):{' '}
          {nightly.results ? `${nightly.results.totals.passed + nightly.results.totals.flaky}/${nightly.results.totals.total} passed${nightly.results.totals.failed ? `, ${nightly.results.totals.failed} failed` : ''}` : nightly.conclusion ?? 'finished'}.{' '}
          <button className="linkbtn" onClick={() => app.go('run')}>Open Run</button>
        </div>
      )}

      {!d && app.loading && <p className="muted"><span className="spin" /> Reading test cases from GitHub…</p>}

      {s && (
        <>
          <div className="stat">
            <div><b>{s.total}</b><span className="muted">Test cases</span></div>
            <div><b>{s.automated}</b><span className="muted">Automated</span></div>
            <div><b>{s.suites}</b><span className="muted">Suites</span></div>
          </div>
          {(s.manual > 0 || s.planned > 0) && (
            <div className="muted" aria-label="Automation coverage">
              {Math.round((s.automated / Math.max(1, s.total)) * 100)}% automated
              {s.planned > 0 && <> · {s.planned} planned (not automated yet)</>}
              {s.manual > 0 && <> · {s.manual} manual (OTP, CAPTCHA, payment or a person's judgement)</>}
            </div>
          )}

          <h3>Coverage by page</h3>
          {s.byPage.length === 0 && <p className="muted">No test cases yet.</p>}
          {s.byPage.map((x) => (
            <div key={x.page}>
              <div className="row muted"><span>{x.page}</span><span className="right">{x.count}</span></div>
              <div className="bar"><i style={{ width: `${(x.count / max) * 100}%` }} /></div>
            </div>
          ))}

          <h3>Suites</h3>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {Object.entries(d!.suites.suites).map(([name, def]) => (
              <span key={name} className="pill brand" title={`${def.description ?? ''} (grep ${def.grep})`}>{name}</span>
            ))}
          </div>

          {d!.problems.length > 0 && (
            <details className="alert warn">
              <summary>{d!.problems.length} file problem(s) in the repo</summary>
              <ul>{d!.problems.map((m) => <li key={m}>{m}</li>)}</ul>
            </details>
          )}
          <div className="muted">Synced {new Date(d!.loadedAt).toLocaleTimeString()} · commit {d!.headSha.slice(0, 7)}</div>
        </>
      )}
    </div>
  );
}
