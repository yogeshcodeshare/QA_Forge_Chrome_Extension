import { useEffect, useState } from 'react';
import { stats } from '../../core/library';
import { hasSiteAccess, requestSiteAccess } from '../../shared/storage';
import { useApp } from '../state';

export function HomeScreen() {
  const app = useApp();
  const p = app.active!;
  const d = app.data;
  const [site, setSite] = useState<boolean | null>(null);

  useEffect(() => {
    void hasSiteAccess(p.baseUrl).then(setSite);
  }, [p.baseUrl]);

  const s = d ? stats(d.testCases, d.suites) : null;
  const max = Math.max(1, ...(s?.byPage.map((x) => x.count) ?? [1]));

  return (
    <div className="stack">
      <div className="row">
        <div className="grow">
          <h2 style={{ margin: 0 }}>{p.name}</h2>
          <div className="muted">
            <a href={`https://github.com/${p.id}`} target="_blank" rel="noreferrer">{p.id}</a> · {p.baseUrl}
          </div>
        </div>
        <button className="btn sm" onClick={() => void app.refresh()} disabled={app.loading} title="Reload from GitHub">
          {app.loading ? <span className="spin" /> : '⟳'}
        </button>
      </div>

      {app.error && <div className="alert bad" role="alert">{app.error}</div>}

      {site === false && (
        <div className="alert warn row">
          <span className="grow">QA Forge can't access {new URL(p.baseUrl).host} yet (needed to record and run in M3+).</span>
          <button className="btn sm" onClick={async () => setSite(await requestSiteAccess(p.baseUrl))}>Allow site access</button>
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
          {s.manual > 0 && <div className="muted">{s.manual} manual case{s.manual > 1 ? 's' : ''} (OTP, CAPTCHA or payment steps)</div>}

          <div className="row">
            <button className="btn primary grow" onClick={() => app.go('library')}>☰ Open library</button>
            <button className="btn grow" disabled title="Recording arrives in M3">● Record</button>
          </div>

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
