import { useEffect, useState } from 'react';
import { callAi, PROVIDERS, type ProviderId } from '../../ai/providers';
import { storage } from '../../shared/storage';

/**
 * Settings → AI. Two ways to give QA Forge a "brain":
 *  - API key (here): Gemini, Groq, OpenRouter, Claude or OpenAI with the user's own key.
 *  - MCP / CLI (your own AI tool such as Claude Code or Codex): planned, shown for orientation.
 */
export function AiSettings() {
  const [provider, setProvider] = useState<ProviderId>('gemini');
  const [model, setModel] = useState(PROVIDERS.gemini.defaultModel);
  const [key, setKey] = useState('');
  const [remember, setRemember] = useState(true);
  const [saved, setSaved] = useState<string | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void storage.getAi().then((c) => {
      if (!c) return;
      setProvider(c.provider);
      setModel(c.model);
      setKey(c.key);
      setRemember(c.remember);
      setSaved(c.key ? c.provider : null);
    });
  }, []);

  const info = PROVIDERS[provider];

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
        <button aria-pressed="true">API key</button>
        <button disabled title="Planned: Claude Code / Codex / Cursor through QA Forge's MCP server">MCP / CLI (planned)</button>
      </div>

      <label className="f">
        Provider
        <select value={provider} onChange={(e) => { const p = e.target.value as ProviderId; setProvider(p); setModel(PROVIDERS[p].defaultModel); setStatus(null); }}>
          {Object.values(PROVIDERS).map((p) => (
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
    </div>
  );
}
