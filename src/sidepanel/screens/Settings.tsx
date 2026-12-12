import { AiSettings } from '../components/AiSettings';
import { useState } from 'react';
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
      <AiSettings />
      <div className="box stack">
        <b>About</b>
        <div className="muted">QA Forge v{chromeVersion()} · M2 (projects + library). Template: yogeshcodeshare/QA_Forge_Std_Template.</div>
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
function EnvironmentsBox() {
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
  const add = (): Promise<void> =>
    save(async () => {
      const env = { name: name.trim(), baseUrl: url.trim(), production: prod, suites: only };
      withEnvironment({ project: { name: '', baseUrl: '' } }, env); // validate before touching GitHub
      await updateManifest(app.gh!, p, (m) => withEnvironment(m, env), `Environment "${env.name}": ${env.baseUrl}${prod ? ' (production)' : ''}`);
      setName('');
      setUrl('');
      setProd(false);
      setOnly([]);
    }, `Saved "${name.trim()}" in qa-forge.project.json.`);

  return (
    <div className="box stack" aria-label="Environments">
      <b>Environments</b>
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
      <label className="f">Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="staging" aria-label="Environment name" /></label>
      <label className="f">Website address<input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://staging.example.com" spellCheck={false} aria-label="Environment address" /></label>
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
      <button className="btn" disabled={busy || !name.trim() || !url.trim()} onClick={() => void add()}>{busy ? <span className="spin" /> : 'Save environment to GitHub'}</button>
      {msg && <div className="alert ok" role="status">{msg}</div>}
      {err && <div className="alert bad" role="alert">{err}</div>}
    </div>
  );
}
