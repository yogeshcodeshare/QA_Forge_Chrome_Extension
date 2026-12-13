import { useEffect, useState } from 'react';
import { callAi, PROVIDERS, type ProviderId } from '../../ai/providers';
import { storage } from '../../shared/storage';

/**
 * Settings → AI. Two ways to give QA Forge a "brain":
 *  - API key (here): Gemini, Groq, OpenRouter, Claude or OpenAI with the user's own key.
 *  - On this PC (G15): Claude Code or Codex with the tester's own subscription, through the QA Forge Runner. No key.
 */
export function AiSettings() {
  const [provider, setProvider] = useState<ProviderId>('gemini');
  const [model, setModel] = useState(PROVIDERS.gemini.defaultModel);
  const [key, setKey] = useState('');
  const [remember, setRemember] = useState(true);
  const [saved, setSaved] = useState<string | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'key' | 'local'>('key');

  useEffect(() => {
    void storage.getAi().then((c) => {
      if (!c) return;
      setProvider(c.provider);
      setModel(c.model);
      setKey(c.key);
      setRemember(c.remember);
      setMode(PROVIDERS[c.provider]?.local ? 'local' : 'key');
      setSaved(c.key || PROVIDERS[c.provider]?.local ? c.provider : null);
    });
  }, []);

  const info = PROVIDERS[provider];
  const keyProviders = Object.values(PROVIDERS).filter((p) => !p.local);
  const localProviders = Object.values(PROVIDERS).filter((p) => p.local);

  function pickMode(m: 'key' | 'local'): void {
    setMode(m);
    setStatus(null);
    const first = m === 'local' ? 'claude-code' : 'gemini';
    if (!!PROVIDERS[provider].local !== (m === 'local')) {
      setProvider(first);
      setModel(PROVIDERS[first].defaultModel);
    }
  }

  async function saveLocal(): Promise<void> {
    setBusy(true);
    setStatus(null);
    try {
      const t0 = Date.now();
      const r = await callAi({ provider, model: model.trim(), key: '' }, { system: 'You are a connection test.', user: 'Reply with the single word OK.', maxTokens: 20 });
      await storage.setAi({ provider, model: model.trim(), key: '', remember: true });
      setSaved(provider);
      setStatus({ ok: true, text: `Connected to ${info.name}${model.trim() ? ` (${model.trim()})` : ''} in ${Math.round((Date.now() - t0) / 1000)} s. Answer: "${r.text.trim().slice(0, 40)}"` });
    } catch (e) {
      setStatus({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function saveAndTest(): Promise<void> {
    setBusy(true);
    setStatus(null);
    try {
      // Ask Chrome for access to this provider's API only (straight from the click).
      const ok = await chrome.permissions.request({ origins: [info.origin] }).catch(() => false);
      if (!ok) throw new Error(`QA Forge needs access to ${new URL(info.origin.replace('/*', '/')).host} to call ${info.name}.`);
      const r = await callAi({ provider, model, key: key.trim() }, { system: 'You are a connection test.', user: 'Reply with the single word OK.', maxTokens: 20 });
      await storage.setAi({ provider, model, key: key.trim(), remember });
      setSaved(provider);
      setStatus({ ok: true, text: `Connected to ${info.name} (${model}). Answer: "${r.text.trim().slice(0, 40)}"` });
    } catch (e) {
      setStatus({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="box stack" aria-label="AI settings">
      <b>AI</b>
      <div className="muted">
        Used for <b>whole-feature</b> recordings: the AI reads the steps and transcript, asks you questions and proposes test cases for you to approve. Nothing is sent
        until you press Send, and you see what will be sent first.
      </div>

      <div className="seg" role="group" aria-label="How to connect an AI">
        <button aria-pressed={mode === 'key'} onClick={() => pickMode('key')}>API key</button>
        <button aria-pressed={mode === 'local'} onClick={() => pickMode('local')}>On this PC (subscription)</button>
      </div>

      {mode === 'local' ? (
        <div className="stack">
          <div className="muted">
            Uses <b>Claude Code</b> or <b>Codex</b> installed on this PC, signed in with your own subscription: no API key, nothing extra to pay. QA Forge asks it through the QA Forge Runner, with no tools (it can only answer; Claude Code may search the web for "suggested extra checks"). Answers take longer than an API (often 10–60 s). Screenshots are not sent.
          </div>
          <div className="seg" role="group" aria-label="AI program on this PC">
            {localProviders.map((p) => (
              <button key={p.id} aria-pressed={provider === p.id} onClick={() => { setProvider(p.id); setModel(p.defaultModel); setStatus(null); }}>{p.name.replace(' on this PC', '')}</button>
            ))}
          </div>
          <label className="f">
            Model (optional; empty = the program's default)
            <input list="qf-local-models" value={model} onChange={(e) => setModel(e.target.value)} spellCheck={false} placeholder={info.local === 'claude' ? 'sonnet' : 'default'} />
            <datalist id="qf-local-models">{info.models.map((m) => <option key={m} value={m} />)}</datalist>
          </label>
          <details className="guide">
            <summary>Set up {info.name.replace(' on this PC', '')}</summary>
            <ol>
              <li>{info.keyHint} (<a href={info.keyUrl} target="_blank" rel="noreferrer">guide</a>).</li>
              <li>Install the QA Forge Runner (Settings → Setup checklist), then press <b>Save &amp; test</b>.</li>
            </ol>
          </details>
          <button className="btn primary" onClick={() => void saveLocal()} disabled={busy}>{busy ? <><span className="spin" /> Asking {info.name.replace(' on this PC', '')}…</> : 'Save & test'}</button>
          {status && <div className={`alert ${status.ok ? 'ok' : 'bad'}`} role="status">{status.text}</div>}
          {saved && !status && <div className="muted">Connected: {PROVIDERS[saved as ProviderId].name}.</div>}
        </div>
      ) : (
      <>

      <label className="f">
        Provider
        <select value={provider} onChange={(e) => { const p = e.target.value as ProviderId; setProvider(p); setModel(PROVIDERS[p].defaultModel); setStatus(null); }}>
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
        <input type="password" value={key} onChange={(e) => { setKey(e.target.value); setStatus(null); }} autoComplete="off" spellCheck={false} placeholder="Paste your key" />
      </label>
      <label className="chk"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember the key after Chrome closes</label>
      <div className="row">
        <button className="btn primary grow" onClick={() => void saveAndTest()} disabled={busy || key.trim().length < 10}>{busy ? <span className="spin" /> : 'Save & test key'}</button>
        {saved && (
          <button className="btn danger" onClick={async () => { await storage.clearAi(); setKey(''); setSaved(null); setStatus({ ok: true, text: 'AI key removed.' }); }}>Remove key</button>
        )}
      </div>
      {status && <div className={`alert ${status.ok ? 'ok' : 'bad'}`} role="status">{status.text}</div>}
      {saved && !status && <div className="muted">Connected: {PROVIDERS[saved as ProviderId].name}.</div>}
      </>
      )}
    </div>
  );
}
