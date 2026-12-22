import { useEffect, useRef, useState } from 'react';
import { requestDeviceCode, waitForToken, type DeviceCode } from '../../core/deviceFlow';
import { useApp } from '../state';

const EXT_REPO = 'https://github.com/yogeshcodeshare/QA_Forge_Chrome_Extension';

/**
 * Sign-in screen. Explains WHEN GitHub is needed, then offers two ways to connect, each with a
 * step-by-step guide:
 *  - Access token (fine-grained PAT): quickest, recommended for one person.
 *  - GitHub device code: needs a one-time OAuth App (Client ID only, no secret); best for a team.
 */
export function ConnectScreen() {
  const app = useApp();
  const [mode, setMode] = useState<'token' | 'device'>(app.settings.oauthClientId ? 'device' : 'token');
  const [clientId, setClientId] = useState(app.settings.oauthClientId);
  const [remember, setRemember] = useState(!app.settings.forgetToken);
  const [code, setCode] = useState<DeviceCode | null>(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(app.error);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  async function startDevice() {
    setErr(null);
    setBusy(true);
    try {
      await app.saveSettings({ ...app.settings, oauthClientId: clientId.trim(), forgetToken: !remember });
      const c = await requestDeviceCode(clientId.trim());
      setCode(c);
      abort.current = new AbortController();
      const { token: t } = await waitForToken(clientId.trim(), c, { signal: abort.current.signal });
      await app.signIn(t, remember);
    } catch (e) {
      if ((e as Error).message !== 'Cancelled') setErr((e as Error).message);
      setCode(null);
    } finally {
      setBusy(false);
    }
  }

  async function useToken() {
    setErr(null);
    setBusy(true);
    try {
      await app.saveSettings({ ...app.settings, forgetToken: !remember });
      await app.signIn(token.trim(), remember);
    } catch (e) {
      setErr(`That token did not work: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <h2>Welcome to QA Forge</h2>
      <p>
        Record, document and run website tests as <b>Playwright</b> suites stored in <b>your own GitHub</b>. There is no QA Forge server.
      </p>

      <WhenGitHub onLocal={() => void app.useLocalOnly()} />

      <div className="seg" role="group" aria-label="Sign-in method">
        <button aria-pressed={mode === 'token'} onClick={() => setMode('token')}>Access token (quickest)</button>
        <button aria-pressed={mode === 'device'} onClick={() => setMode('device')}>GitHub sign-in code</button>
      </div>

      {mode === 'token' ? (
        <div className="box stack">
          <TokenGuide />
          <label className="f">
            Paste your token
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="github_pat_…" autoComplete="off" spellCheck={false} />
          </label>
          <button className="btn primary block" disabled={busy || token.trim().length < 20} onClick={useToken}>
            {busy ? <span className="spin" /> : 'Connect'}
          </button>
          <div className="muted">🔒 The token stays in this browser and is only sent to api.github.com.</div>
        </div>
      ) : code ? (
        <div className="box stack">
          <b>Step 2: enter this code on GitHub</b>
          <div className="code" aria-label="Device code">{code.user_code}</div>
          <div className="row">
            <button className="btn primary grow" onClick={() => { void navigator.clipboard?.writeText(code.user_code); window.open(code.verification_uri, '_blank'); }}>
              Copy code & open GitHub
            </button>
            <button className="btn" onClick={() => abort.current?.abort()}>Cancel</button>
          </div>
          <ol className="muted" style={{ margin: 0, paddingLeft: 18 }}>
            <li>Paste the code on the GitHub page and press <b>Continue</b>.</li>
            <li>Press <b>Authorize</b>. QA Forge asks for <code>repo</code> and <code>workflow</code>: GitHub has no narrower choice for this sign-in, so it covers <b>all</b> your repositories. For access to one project repo only, use an access token instead.</li>
            <li>Come back here: this screen moves on by itself.</li>
          </ol>
          <div className="muted"><span className="spin" /> Waiting for you to approve on GitHub…</div>
        </div>
      ) : (
        <div className="box stack">
          <OAuthGuide />
          <label className="f">
            OAuth App Client ID
            <input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="Ov23li…" spellCheck={false} />
          </label>
          <button className="btn primary block" disabled={busy || !clientId.trim()} onClick={startDevice}>
            {busy ? <span className="spin" /> : 'Get sign-in code'}
          </button>
        </div>
      )}

      <label className="chk">
        <input type="checkbox" checked={!remember} onChange={(e) => setRemember(!e.target.checked)} />
        Sign me out when Chrome closes (only on a shared computer)
      </label>
      <div className="muted">
        {remember
          ? 'The token is kept on this PC in Chrome’s storage for this extension (never sent anywhere except GitHub). Anyone who can use this Windows account and Chrome profile could use it: tick the box on a shared PC.'
          : 'The token is kept only until Chrome closes; then you sign in again.'}
      </div>

      {err && <div className="alert bad" role="alert">{err}</div>}
    </div>
  );
}

/** When do I need GitHub? Recording alone doesn't. */
function WhenGitHub({ onLocal }: { onLocal: () => void }) {
  return (
    <div className="box stack" aria-label="When to connect GitHub">
      <b>Do I need GitHub?</b>
      <div className="perm">
        <span>Record a flow, step document with screenshots, PDF, replay in the tab</span><span className="pill ok">no</span>
        <span>Save test cases + Playwright code, library, suites</span><span className="pill brand">yes</span>
        <span>Run suites in GitHub Actions or on this PC, reports, history</span><span className="pill brand">yes</span>
      </div>
      <button className="btn block" onClick={onLocal}>Start without GitHub (record &amp; document only)</button>
      <div className="muted">You can connect GitHub later in Settings; your recordings stay.</div>
    </div>
  );
}

function TokenGuide() {
  return (
    <details className="guide" open>
      <summary>How to create the access token (2 minutes)</summary>
      <ol>
        <li>
          Open <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">GitHub → New fine-grained token</a> (sign in if asked).
        </li>
        <li><b>Token name</b>: <code>QA Forge</code> · <b>Expiration</b>: 90 days (you'll make a new one then).</li>
        <li><b>Resource owner</b>: your account (or the organisation that owns the test repos).</li>
        <li>
          <b>Repository access</b>: <i>Only select repositories</i>, then pick <b>only this project's repo</b> (the repo of the project you will test, e.g. <code>your-username/your-project-tests</code>).
          One token per project is safest: if the token leaks, only that repo is exposed. QA Forge then shows that repo directly, no typing.
          <div className="muted">Only to let QA Forge <b>create a new project repo</b> do you need <i>All repositories</i>; afterwards, make a token for just the new repo.</div>
        </li>
        <li>
          <b>Permissions → Repository permissions</b>, set:
          <div className="perm">
            <span>Contents</span><b>Read and write</b>
            <span>Actions</span><b>Read and write</b>
            <span>Pull requests</span><b>Read and write</b>
            <span>Issues (draft bug reports)</span><b>Read and write</b>
            <span>Workflows</span><b>Read and write</b>
            <span>Secrets (optional: lets QA Forge save the test account before a run, and see which are set)</span><b>Read and write</b>
            <span>Administration (only for "New project")</span><b>Read and write</b>
            <span>Metadata</span><b>Read (automatic)</b>
          </div>
        </li>
        <li>Press <b>Generate token</b>, copy it (starts with <code>github_pat_</code>) and paste it below. GitHub shows it only once.</li>
      </ol>
    </details>
  );
}

function OAuthGuide() {
  return (
    <details className="guide" open>
      <summary>Step 1: one-time OAuth App setup (for a team)</summary>
      <ol>
        <li>
          Open <a href="https://github.com/settings/applications/new" target="_blank" rel="noreferrer">GitHub → Register a new OAuth app</a> (for an organisation: its Settings → Developer settings → OAuth Apps).
        </li>
        <li>
          <b>Application name</b>: <code>QA Forge</code> · <b>Homepage URL</b> and <b>Authorization callback URL</b>: <code>{EXT_REPO}</code> (the callback isn't used, but GitHub requires one).
        </li>
        <li>Press <b>Register application</b>, then tick <b>Enable Device Flow</b> and press <b>Update application</b>.</li>
        <li>Copy the <b>Client ID</b> (starts with <code>Ov23</code>) and paste it below. No client secret is needed; never paste a secret here.</li>
        <li>Share the Client ID with your team: everyone signs in with their own GitHub account.</li>
      </ol>
    </details>
  );
}
