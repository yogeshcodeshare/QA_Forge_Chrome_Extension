import { AiSettings } from '../components/AiSettings';
import { useState } from 'react';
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
