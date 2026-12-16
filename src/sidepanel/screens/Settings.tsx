import { TEMPLATE } from '../../core/project';
import { AiSettings } from '../components/AiSettings';
import { SiteProfileBox } from '../components/SiteProfileBox';
import { checkSite, normaliseUrl, type SiteCheck } from '../../core/siteCheck';
import { ScheduleBox } from '../components/ScheduleBox';
import { useEffect, useRef, useState } from 'react';
import { requestSiteAccess } from '../../shared/storage';
import { ALERT_ON_LABEL, alertOnOf, channelStates, type AlertOn, type ChannelState } from '../../core/alerts';
import { environmentsOf, updateManifest, withEnvironment, withoutEnvironment } from '../../core/environments';
import { useApp } from '../state';

export function SettingsScreen() {
  const app = useApp();
  const [clientId, setClientId] = useState(app.settings.oauthClientId);
  const [saved, setSaved] = useState(false);

  return (
    <div className="stack">
      <h2>Settings</h2>
      <div className="box stack">
        <b>GitHub</b>
        {!app.user && (
          <div className="stack">
            <div className="muted">Not connected: you're using QA Forge without GitHub (record &amp; document). Your recordings stay when you connect.</div>
            <button className="btn primary block" onClick={() => void app.signOut()}>Connect GitHub</button>
          </div>
        )}
        {app.user && (
          <div className="row">
            <img className="avatar" src={app.user.avatar_url} alt="" />
            <span className="grow">{app.user.name ?? app.user.login} <span className="muted">@{app.user.login}</span></span>
            <button className="btn sm danger" onClick={() => void app.signOut()}>Sign out</button>
          </div>
        )}
        <label className="f">
          OAuth App Client ID (device-code sign-in)
          <input value={clientId} onChange={(e) => { setClientId(e.target.value); setSaved(false); }} spellCheck={false} />
        </label>
        <button className="btn" onClick={async () => { await app.saveSettings({ ...app.settings, oauthClientId: clientId.trim() }); setSaved(true); }}>
          {saved ? 'Saved ✓' : 'Save'}
        </button>
      </div>
      <div className="box stack">
        <b>Setup checklist</b>
        <div className="muted">GitHub, runner, project folder, browser tools, website access, AI key, Claude Code: see what is done and fix what isn't.</div>
        <button className="btn" onClick={() => app.go('setup')} disabled={!app.active}>Open setup</button>
      </div>
      {app.active && !app.active.local && app.data && <EnvironmentsBox />}
      {app.active && !app.active.local && app.data && <SiteProfileBox />}
      {app.active && !app.active.local && app.data && <AlertsBox />}
      {app.active && !app.active.local && app.data && <ScheduleBox />}
      <AiSettings />
      <div className="box stack">
        <b>About</b>
        <div className="muted">QA Forge v{chromeVersion()} · M2 (projects + library). Template: {TEMPLATE.owner}/{TEMPLATE.repo} (or your own, chosen when creating a project).</div>
        <button className="btn" onClick={() => app.go('projects')}>Manage projects</button>
      </div>
    </div>
  );
}

function chromeVersion(): string {
  try {
    return chrome.runtime.getManifest().version;
  } catch {
    return 'dev';
  }
}

/** G9: the project's environments (production, staging, …), saved in qa-forge.project.json. */
/** G2: where the workflow sends run summaries (channels = repo secrets) and when. */
function AlertsBox() {
  const app = useApp();
  const p = app.active!;
  const [states, setStates] = useState<ChannelState[] | null | undefined>(undefined);
  const [on, setOn] = useState<AlertOn>(alertOnOf(app.data!.manifest));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!app.gh) return;
    void app.gh.listSecretNames(p.owner, p.repo).then((n) => setStates(n ? channelStates(n) : null));
  }, [app.gh, p, tick]);

  async function choose(v: AlertOn): Promise<void> {
    if (!app.gh) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await updateManifest(app.gh, p, (m) => ({ ...m, alerts: { ...(m as { alerts?: object }).alerts, on: v } }), `Alerts: ${ALERT_ON_LABEL[v].toLowerCase()} (QA Forge)`);
      setOn(v);
      setMsg('Saved to GitHub.');
      await app.refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="box stack" role="region" aria-label="Alerts">
      <b>Alerts</b>
      <div className="muted">After each run on GitHub (nightly, pull request, or started here), a short summary goes to your team's channels: totals, each failure in plain words and a link. Free; you set a channel up once in GitHub.</div>
      <div className="seg" role="group" aria-label="When to send alerts">
        {(['failures', 'always', 'never'] as AlertOn[]).map((v) => (
          <button key={v} aria-pressed={on === v} disabled={busy} onClick={() => void choose(v)}>{ALERT_ON_LABEL[v]}</button>
        ))}
      </div>
      {states === undefined && <div className="muted"><span className="spin" /> Checking the repo's secrets…</div>}
      {states === null && <div className="alert warn">Can't read the repo's secret names (you may not be an admin of it). Channels set up in GitHub still work.</div>}
      {states && (
        <div className="list" aria-label="Alert channels">
          {states.map((s) => (
            <div key={s.channel.name} className="li">
              <div className="t">
                <b>{s.channel.name}</b>
                <small>{s.state === 'on' ? 'Set up' : `${s.channel.how}. Then add the secret${s.missing.length > 1 ? 's' : ''} ${s.missing.join(', ')} in GitHub.`} {s.state !== 'on' && <a href={s.channel.guide} target="_blank" rel="noreferrer">Guide</a>}</small>
              </div>
              <span className={`pill ${s.state === 'on' ? 'ok' : s.state === 'partly' ? 'warn' : ''}`}>{s.state === 'on' ? 'on' : s.state === 'partly' ? 'incomplete' : 'off'}</span>
            </div>
          ))}
        </div>
      )}
      <div className="row">
        <a className="btn sm" href={`https://github.com/${p.id}/settings/secrets/actions`} target="_blank" rel="noreferrer">Open the repo's secrets</a>
        <button className="btn sm" onClick={() => setTick((t) => t + 1)}>⟳ Check again</button>
      </div>
      <div className="muted">You paste webhook URLs and passwords into GitHub only; QA Forge never sees them. A project made before 13 Dec 2026 needs the newer workflow file from the template (it has the Alerts step).</div>
      {msg && <div className="alert ok" role="status">{msg}</div>}
      {err && <div className="alert bad" role="alert">{err}</div>}
    </div>
  );
}

/** The project's sites (Settings, and Setup → Your sites). `inSetup`: no box / title, Setup explains it already. */
export function EnvironmentsBox({ inSetup = false }: { inSetup?: boolean } = {}) {
  const app = useApp();
  const p = app.active!;
  const envs = environmentsOf(app.data!.manifest, p.baseUrl);
  const suites = Object.keys(app.data!.suites.suites);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [prod, setProd] = useState(false);
  const [only, setOnly] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [site, setSite] = useState<(SiteCheck & { url: string }) | null>(null);
  const [checking, setChecking] = useState(false);
  const running = useRef<{ url: string; p: Promise<SiteCheck> } | null>(null);

  /** Open the address once and say what came back, so a typo or a VPN-only site shows before tests run there. */
  function check(): Promise<SiteCheck> {
    // leaving the field starts a check; pressing Save right after waits for that same check
    const key = url.trim();
    if (running.current?.url === key) return running.current.p;
    const p = runCheck();
    running.current = { url: key, p };
    void p.finally(() => {
      if (running.current?.p === p) running.current = null;
    });
    return p;
  }

  async function runCheck(): Promise<SiteCheck> {
    setChecking(true);
    try {
      const u = normaliseUrl(url);
      // (no permission prompt here: it would wait for a click; without access the check still sees "reachable")
      const r = await checkSite(u);
      setSite({ ...r, url: url.trim() });
      return r;
    } catch (e) {
      const r = { ok: false, text: (e as Error).message };
      setSite({ ...r, url: url.trim() });
      return r;
    } finally {
      setChecking(false);
    }
  }

  async function save(fn: () => Promise<unknown>, done: string): Promise<void> {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await fn();
      await app.refresh();
      setMsg(done);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const add = async (): Promise<void> => {
    // Check first; a site that can't be opened is saved only when the tester presses Save again (e.g. VPN later).
    if (site?.url !== url.trim()) {
      const r = await check();
      if (!r.ok) return;
    }
    return save(async () => {
      const env = { name: name.trim(), baseUrl: normaliseUrl(url).replace(/\/$/, ''), production: prod, suites: only };
      withEnvironment({ project: { name: '', baseUrl: '' } }, env); // validate before touching GitHub
      // Record and run "In this Chrome" there too: ask Chrome now, while the click still counts. Saving doesn't
      // wait for the answer (Record asks again if it was declined).
      void requestSiteAccess(env.baseUrl).catch(() => false);
      await updateManifest(app.gh!, p, (m) => withEnvironment(m, env), `Environment "${env.name}": ${env.baseUrl}${prod ? ' (production)' : ''}`);
      setName('');
      setUrl('');
      setProd(false);
      setOnly([]);
      setSite(null);
    }, `Saved "${name.trim()}" in qa-forge.project.json.`);
  };

  return (
    <div className={inSetup ? 'stack' : 'box stack'} aria-label="Environments">
      {!inSetup && <b>Environments</b>}
      <div className="muted">Where tests can run. On 🛡 production, payment tests never run and tests that change data need your OK.</div>
      <div className="list">
        {envs.map((e) => (
          <div key={e.name} className="li">
            <div className="t">
              <b>{e.production ? '🛡 ' : ''}{e.name}</b>
              <small>{e.baseUrl}{e.suites ? ` · only ${e.suites.join(', ')}` : ''}</small>
            </div>
            {(app.data!.manifest?.environments ?? []).some((x) => x.name === e.name) && e.baseUrl !== p.baseUrl.replace(/\/+$/, '') && (
              <button className="btn sm" disabled={busy} aria-label={`Remove ${e.name}`} onClick={() => void save(() => updateManifest(app.gh!, p, (m) => withoutEnvironment(m, e.name), `Remove environment "${e.name}"`), `Removed "${e.name}".`)}>✕</button>
            )}
          </div>
        ))}
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }} aria-label="Quick names">
        <span className="muted">Add:</span>
        {['production', 'qa', 'dev', 'staging', 'uat', 'preprod'].filter((n) => !envs.some((e) => e.name === n)).map((n) => (
          <button key={n} type="button" className={`chip ${name === n ? 'on' : ''}`} onClick={() => { setName(n); setProd(n === 'production'); }}>+ {n === 'production' ? 'PRODUCTION' : n.toUpperCase()}</button>
        ))}
      </div>
      <label className="f">Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="staging" aria-label="Environment name" /></label>
      <label className="f">Website address<input value={url} onChange={(e) => { setUrl(e.target.value); setSite(null); }} onBlur={() => url.trim() && site?.url !== url.trim() && void check()} placeholder="https://staging.example.com" spellCheck={false} aria-label="Environment address" /></label>
      <label className="chk"><input type="checkbox" checked={prod} onChange={(e) => setProd(e.target.checked)} /> This is a production (live) site: keep the safety rules</label>
      {suites.length > 0 && (
        <div className="stack">
          <span className="muted">Only allow these suites here (none ticked = all):</span>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {suites.map((s) => (
              <label key={s} className="chk" style={{ marginRight: 8 }}>
                <input type="checkbox" checked={only.includes(s)} onChange={(e) => setOnly(e.target.checked ? [...only, s] : only.filter((x) => x !== s))} /> {s}
              </label>
            ))}
          </div>
        </div>
      )}
      <button className="btn" disabled={busy || !name.trim() || !url.trim()} onClick={() => void (site && !site.ok && site.url === url.trim() ? save(async () => { const env = { name: name.trim(), baseUrl: normaliseUrl(url).replace(/\/$/, ''), production: prod, suites: only }; withEnvironment({ project: { name: '', baseUrl: '' } }, env); await updateManifest(app.gh!, p, (m) => withEnvironment(m, env), `Environment "${env.name}": ${env.baseUrl}${prod ? ' (production)' : ''}`); setName(''); setUrl(''); setSite(null); }, `Saved "${name.trim()}" (not checked).`) : add())}>{busy ? <span className="spin" /> : 'Check and save to GitHub'}</button>
      {checking && <div className="muted"><span className="spin" /> Checking the address…</div>}
      {site && !checking && site.url === url.trim() && (
        <div className={`alert ${site.ok && !site.warn ? 'ok' : site.ok ? 'warn' : 'bad'}`} role="status" aria-label="Address check">
          {site.ok ? '✓ ' : '✗ '}{site.text}{!site.ok && ' Press Save again to keep it anyway.'}
        </div>
      )}
      {msg && <div className="alert ok" role="status">{msg}</div>}
      {err && <div className="alert bad" role="alert">{err}</div>}
    </div>
  );
}
