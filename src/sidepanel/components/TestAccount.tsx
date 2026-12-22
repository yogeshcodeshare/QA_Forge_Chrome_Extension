import { useState } from 'react';
import { LOGIN_SECRETS } from '../../core/environments';
import type { GitHubClient } from '../../core/github';

/**
 * The test account a run needs for its tests that start signed in (@auth), asked for right before the run when
 * it is missing:
 *   - on GitHub: saved as the repo's Actions secrets, sealed in this browser (only GitHub Actions can read them);
 *   - on this PC: handed to the runner for runs from this panel, kept only in memory (never saved, never logged).
 * QA Forge never keeps the password.
 */

/** Environments the template's workflow passes their own account for (TEST_USER_EMAIL_QA, …). */
export const ENV_ACCOUNT_SUFFIXES = ['QA', 'DEV', 'STAGING', 'UAT', 'PREPROD'];
export const envSuffix = (name: string | undefined): string => (name ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');

/** The names that give `envName` a test account: its own pair, else the shared pair. */
export function hasAccount(names: string[], envName?: string): boolean {
  const sfx = envSuffix(envName);
  const own = sfx && LOGIN_SECRETS.every((n) => names.includes(`${n}_${sfx}`));
  return !!own || LOGIN_SECRETS.every((n) => names.includes(n));
}

/** The runner on this PC takes an account for a run from 0.14.6 on. */
export function runnerTakesAccount(version: string | undefined): boolean {
  const [a = 0, b = 0, c = 0] = (version ?? '').split('.').map((x) => Number(x) || 0);
  return a > 0 || b > 14 || (b === 14 && c >= 6);
}

// For runs on this PC: per project, only while the panel is open.
const memory = new Map<string, { email: string; password: string }>();
export const sessionAccount = (projectId: string): { email: string; password: string } | undefined => memory.get(projectId);

const plural = (n: number): string => `${n} test${n > 1 ? 's' : ''} start${n > 1 ? '' : 's'} signed in with the test account`;

function Fields({ email, password, setEmail, setPassword }: { email: string; password: string; setEmail: (s: string) => void; setPassword: (s: string) => void }) {
  return (
    <div className="stack">
      <label className="f">
        Test account email
        <input type="email" value={email} autoComplete="off" spellCheck={false} onChange={(e) => setEmail(e.target.value)} placeholder="qa.user@example.com" />
      </label>
      <label className="f">
        Test account password
        <input type="password" value={password} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />
      </label>
    </div>
  );
}

/** Runs on GitHub: save the account as the repo's secrets. */
export function CloudAccount({ gh, owner, repo, loginCases, secrets, envName, production, onSaved }: { gh: GitHubClient; owner: string; repo: string; loginCases: number; secrets: string[] | null | undefined; envName?: string; production: boolean; onSaved: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [onlyEnv, setOnlyEnv] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const sfx = envSuffix(envName);
  const canEnv = ENV_ACCOUNT_SUFFIXES.includes(sfx);
  if (!loginCases || secrets === undefined) return null;
  const missing = secrets !== null && !hasAccount(secrets, envName);
  if (secrets !== null && !missing && !msg) return null;
  const link = `https://github.com/${owner}/${repo}/settings/secrets/actions`;

  async function save(): Promise<void> {
    setBusy(true);
    setMsg(null);
    const names = LOGIN_SECRETS.map((n) => (onlyEnv && canEnv ? `${n}_${sfx}` : n));
    try {
      await gh.putSecret(owner, repo, names[0], email.trim());
      await gh.putSecret(owner, repo, names[1], password);
      setEmail('');
      setPassword('');
      setMsg({ ok: true, text: `✓ Saved as the GitHub secrets ${names.join(' and ')}. Only GitHub Actions can read them; QA Forge doesn't keep them.` });
      onSaved();
    } catch (e) {
      const status = (e as { status?: number }).status;
      setMsg({ ok: false, text: status === 403 || status === 404 ? 'Your GitHub token may not save secrets. Give it "Secrets: Read and write" in its settings on GitHub, or add them in the repo yourself.' : `Could not save: ${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`alert ${msg?.ok ? 'ok' : 'warn'} stack`} role="group" aria-label="Test account">
      {msg?.ok ? (
        <div>{msg.text}</div>
      ) : (
        <>
          <div>
            🔑 {plural(loginCases)}
            {secrets === null ? '. QA Forge can\'t see which secrets the repo has; if it has no test account, they are skipped.' : `, but the repo has no ${LOGIN_SECRETS.join(' / ')} secret: they would be skipped.`} Enter the test account to save it as GitHub secrets.
          </div>
          <Fields email={email} password={password} setEmail={setEmail} setPassword={setPassword} />
          {canEnv && (
            <label className="chk">
              <input type="checkbox" checked={onlyEnv} onChange={(e) => setOnlyEnv(e.target.checked)} /> Only for {envName} ({LOGIN_SECRETS[0]}_{sfx})
            </label>
          )}
          <small className="muted">Use a test account{production ? ' made for testing, never a real customer\'s' : ''}. It goes to GitHub encrypted; QA Forge never keeps it.</small>
          <div className="row">
            <button type="button" className="btn sm primary" disabled={busy || !/^\S+@\S+$/.test(email.trim()) || !password} onClick={() => void save()}>
              {busy ? <span className="spin" /> : 'Save as GitHub secrets'}
            </button>
            <a href={link} target="_blank" rel="noreferrer">Open the repo's secrets</a>
          </div>
          {msg && <div className="alert bad" role="alert">{msg.text}</div>}
        </>
      )}
    </div>
  );
}

/** Runs on this PC: use the .env account, or one typed here for this panel session. */
export function LocalAccount({ projectId, loginCases, envKeys, envName, runnerOld }: { projectId: string; loginCases: number; envKeys?: string[]; envName?: string; runnerOld: boolean }) {
  const [email, setEmail] = useState(memory.get(projectId)?.email ?? '');
  const [password, setPassword] = useState(memory.get(projectId)?.password ?? '');
  if (!loginCases || (envKeys && hasAccount(envKeys, envName))) return null;
  const set = (e: string, p: string): void => {
    setEmail(e);
    setPassword(p);
    if (e.trim() && p) memory.set(projectId, { email: e.trim(), password: p });
    else memory.delete(projectId);
  };
  return (
    <div className="alert warn stack" role="group" aria-label="Test account">
      <div>
        🔑 {plural(loginCases)}
        {envKeys ? ", but this project's .env on this PC has none" : ''}: without it they are skipped.
        {runnerOld ? ' Update the runner on this PC (run its install command again) to enter it here, or put TEST_USER_EMAIL and TEST_USER_PASSWORD in the project\'s .env.' : ' Enter it for runs from this panel:'}
      </div>
      {!runnerOld && (
        <>
          <Fields email={email} password={password} setEmail={(e) => set(e, password)} setPassword={(p) => set(email, p)} />
          <small className="muted">Kept only until you close the panel; never saved or written to the project. To keep it, put it in the project's .env yourself.</small>
        </>
      )}
    </div>
  );
}
