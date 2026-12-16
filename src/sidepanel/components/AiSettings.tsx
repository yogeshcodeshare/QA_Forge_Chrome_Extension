import { useEffect, useState } from 'react';
import { callAi, PROVIDERS, type ProviderId } from '../../ai/providers';
import { storage } from '../../shared/storage';

/**
 * Settings → AI (also the "AI" step of Setup). Two steps, in the order QA Forge uses them:
 *  ① Your AI subscription on this PC: Claude Code or Codex, through the QA Forge Runner. Used first: it understands
 *    recordings best and adds the checks the tester did not say. "Check sign-in" really asks it, like the key test.
 *  ② API key (fallback): Gemini, Groq, OpenRouter, Claude or OpenAI. Used when the subscription is missing,
 *    signed out or fails. "Check & save key" really calls the provider.
 */
type Status = { ok: boolean; text: string; fix?: string };

/** What to do about a failed sign-in check, in words (any tester's PC). */
export function signInFix(cli: 'claude' | 'codex', message: string): string | undefined {
  const m = message.toLowerCase();
  if (/runner|native host|not installed|connectnative|specified native messaging host/.test(m)) return 'Install the QA Forge Runner first (Setup → "QA Forge Runner"), then press Check sign-in again.';
  if (/not found|enoent|is not recognized|no such file/.test(m)) return cli === 'claude' ? 'Claude Code is not installed on this PC. Install it (claude.com/code), sign in, then press Check sign-in again.' : 'Codex is not installed on this PC. Install it (npm i -g @openai/codex), sign in, then press Check sign-in again.';
  if (/auth|log ?in|sign ?in|expired|time limit|unauthori[sz]ed|401|credential/.test(m)) return cli === 'claude' ? 'Sign in again: open PowerShell, run  claude auth login  and finish in the browser. Then press Check sign-in again.' : 'Sign in again: open PowerShell, run  codex login  and finish in the browser. Then press Check sign-in again.';
  if (/limit|quota|usage|rate/.test(m)) return 'Your subscription has reached its usage limit for now. QA Forge uses the API key below until it resets.';
  return undefined;
}

export function AiSettings() {
  // ② API key
  const [provider, setProvider] = useState<ProviderId>('gemini');
  const [model, setModel] = useState(PROVIDERS.gemini.defaultModel);
  const [key, setKey] = useState('');
  const [remember, setRemember] = useState(true);
  const [savedKey, setSavedKey] = useState<ProviderId | null>(null);
  const [keyStatus, setKeyStatus] = useState<Status | null>(null);
  // ① subscription
  const [local, setLocal] = useState<ProviderId>('claude-code');
  const [localModel, setLocalModel] = useState('');
  const [savedLocal, setSavedLocal] = useState<ProviderId | null>(null);
  const [subStatus, setSubStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState<'' | 'sub' | 'key'>('');
  const [aiMode, setAiModeState] = useState<'auto' | 'fixed'>('auto');

  useEffect(() => {
    void storage.getAiMode().then(setAiModeState);
    void Promise.all([storage.getAi(), storage.getAiLocal()]).then(([c, l]) => {
      if (l) {
        setLocal(l.provider);
        setLocalModel(l.model);
        setSavedLocal(l.provider);
      }
      if (c && PROVIDERS[c.provider]?.local) {
        // older versions kept the subscription in the key slot
        if (!l) {
          setLocal(c.provider);
          setLocalModel(c.model);
          setSavedLocal(c.provider);
        }
      } else if (c) {
        setProvider(c.provider);
        setModel(c.model);
        setKey(c.key);
        setRemember(c.remember);
        setSavedKey(c.key ? c.provider : null);
      }
    });
  }, []);

  async function chooseAiMode(m: 'auto' | 'fixed'): Promise<void> {
    setAiModeState(m);
    await storage.setAiMode(m);
  }

  const info = PROVIDERS[provider];
  const linfo = PROVIDERS[local];
  const keyProviders = Object.values(PROVIDERS).filter((p) => !p.local);
  const localProviders = Object.values(PROVIDERS).filter((p) => p.local);
  const short = (id: ProviderId): string => PROVIDERS[id].name.replace(' on this PC', '');

  async function checkSignIn(): Promise<void> {
    setBusy('sub');
    setSubStatus(null);
    const t0 = Date.now();
    try {
      const r = await callAi({ provider: local, model: localModel.trim(), key: '' }, { system: 'You are a connection test.', user: 'Reply with the single word OK.', maxTokens: 20 });
      // Kept apart from the API key: in Auto the subscription answers first and the key stays the fallback.
      await storage.setAiLocal({ provider: local, model: localModel.trim() });
      if (aiMode === 'fixed') await storage.setAi({ provider: local, model: localModel.trim(), key: '', remember: true });
      setSavedLocal(local);
      setSubStatus({ ok: true, text: `Signed in: ${short(local)} answered in ${Math.round((Date.now() - t0) / 1000)} s ("${r.text.trim().slice(0, 40)}"). QA Forge uses it first.` });
    } catch (e) {
      const msg = (e as Error).message;
      setSubStatus({ ok: false, text: msg, fix: signInFix(linfo.local === 'codex' ? 'codex' : 'claude', msg) });
    } finally {
      setBusy('');
    }
  }

  async function saveAndTest(): Promise<void> {
    setBusy('key');
    setKeyStatus(null);
    try {
      // Ask Chrome for access to this provider's API only (straight from the click).
      const ok = await chrome.permissions.request({ origins: [info.origin] }).catch(() => false);
      if (!ok) throw new Error(`QA Forge needs access to ${new URL(info.origin.replace('/*', '/')).host} to call ${info.name}.`);
      const r = await callAi({ provider, model, key: key.trim() }, { system: 'You are a connection test.', user: 'Reply with the single word OK.', maxTokens: 20 });
      await storage.setAi({ provider, model, key: key.trim(), remember });
      setSavedKey(provider);
      setKeyStatus({ ok: true, text: `Key works: ${info.name} (${model}) answered "${r.text.trim().slice(0, 40)}".${savedLocal ? ' Used when your subscription is not available.' : ''}` });
    } catch (e) {
      setKeyStatus({ ok: false, text: (e as Error).message });
    } finally {
      setBusy('');
    }
  }

  const StatusBox = ({ s, label }: { s: Status; label: string }) => (
    <div className={`alert ${s.ok ? 'ok' : 'bad'}`} role="status" aria-label={label}>
      {s.ok ? '✓ ' : '✗ '}
      {s.text}
      {s.fix && <div style={{ marginTop: 6 }}><b>What to do:</b> {s.fix}</div>}
    </div>
  );

  return (
    <div className="box stack" aria-label="AI settings">
      <b>AI</b>
      <div className="muted">
        The AI reads your recordings, adds the checks you did not say, asks when in doubt, and repairs Replay steps that can't find their element. QA Forge tries your
        subscription first, then the API key.
      </div>

      <section className="stack" aria-label="Your AI subscription">
        <b>① Your AI subscription on this PC: used first</b>
        <div className="muted">
          Claude Code or Codex, signed in with your own Claude / ChatGPT plan: no key, nothing extra to pay. Needs the QA Forge Runner. It reads the screenshots too.
        </div>
        <div className="seg" role="group" aria-label="AI program on this PC">
          {localProviders.map((p) => (
            <button key={p.id} aria-pressed={local === p.id} onClick={() => { setLocal(p.id); setLocalModel(''); setSubStatus(null); }}>{short(p.id)}</button>
          ))}
        </div>
        <details className="guide">
          <summary>Model and first-time sign-in</summary>
          <label className="f">
            Model (optional; empty = the program's default)
            <input list="qf-local-models" value={localModel} onChange={(e) => setLocalModel(e.target.value)} spellCheck={false} placeholder={linfo.local === 'claude' ? 'sonnet' : 'default'} />
            <datalist id="qf-local-models">{linfo.models.map((m) => <option key={m} value={m} />)}</datalist>
          </label>
          <ol>
            <li>{linfo.keyHint} (<a href={linfo.keyUrl} target="_blank" rel="noreferrer">guide</a>).</li>
            <li>Press <b>Check sign-in</b>: QA Forge asks it one short question through the runner.</li>
          </ol>
        </details>
        <button className="btn primary" onClick={() => void checkSignIn()} disabled={!!busy}>
          {busy === 'sub' ? <><span className="spin" /> Asking {short(local)}… (10–30 s)</> : 'Check sign-in'}
        </button>
        {subStatus ? <StatusBox s={subStatus} label="Subscription check" /> : savedLocal && <div className="muted">Connected: {PROVIDERS[savedLocal].name}.</div>}
      </section>

      <section className="stack" aria-label="Fallback AI">
        <b>② API key: used when the subscription is not available</b>
        <div className="muted">Also needed on a PC without the runner. Free keys work (Gemini, Groq, OpenRouter).</div>
        <label className="f">
          Provider
          <select value={provider} onChange={(e) => { const p = e.target.value as ProviderId; setProvider(p); setModel(PROVIDERS[p].defaultModel); setKeyStatus(null); }}>
            {keyProviders.map((p) => (
              <option key={p.id} value={p.id}>{p.name}: {p.free}</option>
            ))}
          </select>
        </label>
        <label className="f">
          Model
          <input list="qf-models" value={model} onChange={(e) => setModel(e.target.value)} spellCheck={false} />
          <datalist id="qf-models">{info.models.map((m) => <option key={m} value={m} />)}</datalist>
        </label>
        <details className="guide">
          <summary>How to get a {info.name} API key</summary>
          <ol>
            <li>Open <a href={info.keyUrl} target="_blank" rel="noreferrer">{info.keyUrl.replace('https://', '')}</a> and sign in.</li>
            <li>{info.keyHint}.</li>
            <li>Copy the key and paste it below. It stays in this browser and is sent only to {info.name}.</li>
          </ol>
          <div className="muted">
            Reads screenshots: {info.images ? 'yes' : 'no'} · Web research for extra checks: {info.webSearch ? 'yes' : 'no (that step is skipped)'}
          </div>
        </details>
        <label className="f">
          API key
          <input type="password" value={key} onChange={(e) => { setKey(e.target.value); setKeyStatus(null); }} autoComplete="off" spellCheck={false} placeholder="Paste your key" />
        </label>
        <label className="chk"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember the key after Chrome closes</label>
        <div className="row">
          <button className="btn grow" onClick={() => void saveAndTest()} disabled={!!busy || key.trim().length < 10}>{busy === 'key' ? <span className="spin" /> : 'Check & save key'}</button>
          {savedKey && (
            <button className="btn danger" onClick={async () => { await storage.clearAi(); setKey(''); setSavedKey(null); setKeyStatus({ ok: true, text: 'AI key removed.' }); }}>Remove key</button>
          )}
        </div>
        {keyStatus ? <StatusBox s={keyStatus} label="API key check" /> : savedKey && <div className="muted">Connected: {PROVIDERS[savedKey].name}.</div>}
      </section>

      <div className="stack" aria-label="Which AI answers">
        <div className="seg" role="group" aria-label="Which AI answers">
          <button aria-pressed={aiMode === 'auto'} onClick={() => void chooseAiMode('auto')}>Auto: ① then ② (recommended)</button>
          <button aria-pressed={aiMode === 'fixed'} onClick={() => void chooseAiMode('fixed')}>Only the last one I checked</button>
        </div>
      </div>
    </div>
  );
}
