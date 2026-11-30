import { useEffect, useRef, useState } from 'react';
import { requestDeviceCode, waitForToken, type DeviceCode } from '../../core/deviceFlow';
import { useApp } from '../state';

/**
 * Two ways to connect GitHub:
 *  1. Device flow (recommended): needs the Client ID of a GitHub OAuth App with Device Flow enabled.
 *  2. Token: the user pastes a fine-grained personal access token they created themselves.
 */
export function ConnectScreen() {
  const app = useApp();
  const [mode, setMode] = useState<'device' | 'token'>(app.settings.oauthClientId ? 'device' : 'token');
  const [clientId, setClientId] = useState(app.settings.oauthClientId);
  const [remember, setRemember] = useState(app.settings.rememberToken);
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
      await app.saveSettings({ ...app.settings, oauthClientId: clientId.trim(), rememberToken: remember });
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
      await app.saveSettings({ ...app.settings, rememberToken: remember });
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

      <div className="seg" role="group" aria-label="Sign-in method">
        <button aria-pressed={mode === 'device'} onClick={() => setMode('device')}>GitHub device code</button>
        <button aria-pressed={mode === 'token'} onClick={() => setMode('token')}>Access token</button>
      </div>

      {mode === 'device' ? (
        code ? (
          <div className="box stack">
            <b>Enter this code on GitHub</b>
            <div className="code" aria-label="Device code">{code.user_code}</div>
            <div className="row">
              <button className="btn primary grow" onClick={() => { void navigator.clipboard?.writeText(code.user_code); window.open(code.verification_uri, '_blank'); }}>
                Copy code & open GitHub
              </button>
              <button className="btn" onClick={() => abort.current?.abort()}>Cancel</button>
            </div>
            <div className="muted"><span className="spin" /> Waiting for you to approve on GitHub…</div>
          </div>
        ) : (
          <div className="box stack">
            <label className="f">
              OAuth App Client ID
              <input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="Ov23li…" spellCheck={false} />
            </label>
            <div className="muted">
              One-time setup: GitHub → Settings → Developer settings → OAuth Apps → New, then tick <b>Enable Device Flow</b>. Only the Client ID is needed (no secret).
            </div>
            <button className="btn primary block" disabled={busy || !clientId.trim()} onClick={startDevice}>
              {busy ? <span className="spin" /> : 'Get sign-in code'}
            </button>
          </div>
        )
      ) : (
        <div className="box stack">
          <label className="f">
            Personal access token
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="github_pat_…" autoComplete="off" spellCheck={false} />
          </label>
          <div className="muted">
            Create a <b>fine-grained token</b> on GitHub limited to your test repos, with: Contents (read and write), Actions (read and write), Metadata (read). For "New project" it also needs Administration (write). You paste it here yourself; QA Forge never sends it anywhere except api.github.com.
          </div>
          <button className="btn primary block" disabled={busy || token.trim().length < 20} onClick={useToken}>
            {busy ? <span className="spin" /> : 'Connect'}
          </button>
        </div>
      )}

      <label className="chk">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        Stay signed in after Chrome closes
      </label>

      {err && <div className="alert bad" role="alert">{err}</div>}
      <div className="alert info">🔒 No website access is granted at install. Each project asks Chrome for access to its own site only.</div>
      <div className="box stack">
        <b>Just want to try it?</b>
        <div className="muted">Use QA Forge without GitHub: record flows, get a step document with screenshots and export a PDF. Connect GitHub later to save test cases and run suites.</div>
        <button className="btn block" onClick={() => void app.useLocalOnly()}>Continue without GitHub</button>
      </div>
    </div>
  );
}
