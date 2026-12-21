import { Check, Pencil, Plus, ScanSearch, X } from 'lucide-react';
import { useState } from 'react';
import { cleanAddress, environmentsOf, guessEnvironmentName, updateManifest, withEditedEnvironment, withEnvironment, withoutEnvironment, type Environment } from '../../core/environments';
import { checkSite, normaliseUrl, type SiteCheck } from '../../core/siteCheck';
import { requestSiteAccess } from '../../shared/storage';
import { useApp } from '../state';

/** Check results by address, kept while the panel is open (a ✓ stays when you open another screen and come back). */
const checks = new Map<string, SiteCheck>();
const keyOf = (u: string): string => u.trim().replace(/\/+$/, '').toLowerCase();
const SUGGEST = ['qa', 'dev', 'dev1', 'dev2', 'staging', 'uat', 'preprod'];

type Draft = { oldName: string | null; isMain: boolean; name: string; url: string; production: boolean; suites: string[] };

/**
 * The project's sites as a table: name | address | check | edit. Every row can be edited, the main website too
 * (it is what runs start on and always keeps the safety rules). Any name works (dev1, dev2...).
 */
export function SitesTable() {
  const app = useApp();
  const p = app.active!;
  const manifest = app.data!.manifest;
  const envs = environmentsOf(manifest, p.baseUrl);
  const mainHost = hostOf(manifest?.project.baseUrl || p.baseUrl);
  const suites = Object.keys(app.data!.suites.suites);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [, rerender] = useState(0);

  async function check(url: string): Promise<SiteCheck> {
    setChecking(keyOf(url));
    try {
      const r = await checkSite(normaliseUrl(url)).catch((e: unknown) => ({ ok: false, text: (e as Error).message }));
      checks.set(keyOf(url), r);
      return r;
    } finally {
      setChecking('');
      rerender((n) => n + 1);
    }
  }

  const edit = (e: Environment): void => {
    setMsg('');
    setErr('');
    setDraft({ oldName: e.name, isMain: hostOf(e.baseUrl) === mainHost, name: e.name, url: e.baseUrl, production: e.production, suites: e.suites ?? [] });
  };
  const addNew = (): void => {
    setMsg('');
    setErr('');
    setDraft({ oldName: null, isMain: false, name: '', url: 'https://', production: false, suites: [] });
  };

  async function save(anyway = false): Promise<void> {
    if (!draft || !manifest) return;
    setErr('');
    setMsg('');
    let url: string;
    try {
      url = cleanAddress(normaliseUrl(draft.url));
    } catch (e) {
      return setErr((e as Error).message);
    }
    const name = draft.name.trim();
    if (!name) return setErr('Give the site a name (qa, dev1, staging...).');
    if (envs.some((e) => e.name.toLowerCase() === name.toLowerCase() && e.name !== draft.oldName)) return setErr(`There is already a site called "${name}": edit that row instead.`);
    // the address is opened once first, so a typo or a VPN-only site shows now, not when tests run there
    const r = checks.get(keyOf(url)) ?? (await check(url));
    if (!r.ok && !anyway) return setErr(`${r.text} Press "Save anyway" to keep it (e.g. it needs the VPN).`);
    setBusy(true);
    try {
      const env: Environment = { name, baseUrl: url, production: draft.isMain || draft.production, ...(draft.suites.length ? { suites: draft.suites } : {}) };
      void requestSiteAccess(url).catch(() => false); // record and run "In this Chrome" there too (Chrome asks once)
      const next = await updateManifest(
        app.gh!,
        p,
        (m) => (draft.oldName === null ? withEnvironment(m, env) : withEditedEnvironment(m, draft.oldName, env, draft.isMain)),
        draft.oldName === null ? `Site "${name}": ${url}` : `Site "${name}" changed: ${url}${draft.isMain ? ' (main website)' : ''}`,
      );
      if (draft.isMain && next.project.baseUrl !== p.baseUrl) await app.updateProject({ ...p, baseUrl: next.project.baseUrl });
      await app.refresh();
      const kept = draft.isMain && hostOf(url) !== mainHost ? environmentsOf(next, '').find((e) => hostOf(e.baseUrl) === mainHost) : undefined;
      setMsg(`Saved "${name}" in qa-forge.project.json.${kept ? ` The old main address is kept as "${kept.name}", so recordings made there still work.` : ''}`);
      setDraft(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const remove = async (e: Environment): Promise<void> => {
    if (!confirm(`Remove the site "${e.name}" (${e.baseUrl})? Tests that ran there keep their results.`)) return;
    setBusy(true);
    setErr('');
    try {
      await updateManifest(app.gh!, p, (m) => withoutEnvironment(m, e.name), `Remove site "${e.name}"`);
      await app.refresh();
      setMsg(`Removed "${e.name}".`);
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const status = (url: string) => {
    const c = checks.get(keyOf(url));
    if (checking === keyOf(url)) return <span className="spin" aria-label="Checking" />;
    if (!c) return null;
    return c.ok ? <Check size={16} className="okmark" aria-label={`${url} answers`} /> : <X size={16} className="badmark" aria-label={`${url} did not answer`} />;
  };

  const form = (d: Draft) => (
    <tr className="siteedit">
      <td colSpan={3}>
        <div className="stack" aria-label={d.oldName === null ? 'New site' : `Edit ${d.oldName}`}>
          <div className="sitegrid">
            <label className="f">Name<input value={d.name} onChange={(e) => setDraft({ ...d, name: e.target.value })} placeholder="qa" aria-label="Site name" spellCheck={false} /></label>
            <label className="f">Website address
              <span className="row" style={{ gap: 6 }}>
                <input value={d.url} spellCheck={false} aria-label="Site address" placeholder="https://qa.example.com"
                  onChange={(e) => setDraft({ ...d, url: e.target.value, name: d.name || (d.oldName === null ? guessEnvironmentName(e.target.value) : d.name) })} />
                <button type="button" className="btn sm" disabled={!!checking || d.url.trim().length < 10} onClick={() => void check(d.url)} aria-label="Check the address">Check</button>
                <span className="sitestatus">{status(d.url)}</span>
              </span>
            </label>
          </div>
          {d.oldName === null && (
            <div className="row" style={{ flexWrap: 'wrap', gap: 6 }} aria-label="Suggested names">
              {SUGGEST.filter((n) => !envs.some((e) => e.name === n)).map((n) => (
                <button key={n} type="button" className={`chip ${d.name === n ? 'on' : ''}`} onClick={() => setDraft({ ...d, name: n })}>{n}</button>
              ))}
            </div>
          )}
          {checks.get(keyOf(d.url)) && checking !== keyOf(d.url) && (
            <div className={`alert ${checks.get(keyOf(d.url))!.ok ? 'ok' : 'bad'}`} role="status" aria-label="Address check">{checks.get(keyOf(d.url))!.text}</div>
          )}
          {d.isMain ? (
            <div className="muted">🛡 The main website: runs start here and it always keeps the safety rules (no payments). If this is a test site, put the live site's address here; the test site is then kept as its own row.</div>
          ) : (
            <label className="chk"><input type="checkbox" checked={d.production} onChange={(e) => setDraft({ ...d, production: e.target.checked })} /> A production (live) site: keep the safety rules</label>
          )}
          {suites.length > 0 && (
            <details>
              <summary className="muted">Only allow some suites here ({d.suites.length ? d.suites.join(', ') : 'all allowed'})</summary>
              <div className="row" style={{ flexWrap: 'wrap', marginTop: 6 }}>
                {suites.map((s) => (
                  <label key={s} className="chk" style={{ marginRight: 8 }}>
                    <input type="checkbox" checked={d.suites.includes(s)} onChange={(e) => setDraft({ ...d, suites: e.target.checked ? [...d.suites, s] : d.suites.filter((x) => x !== s) })} /> {s}
                  </label>
                ))}
              </div>
            </details>
          )}
          <div className="row" style={{ gap: 6 }}>
            <button className="btn primary" disabled={busy || !!checking} onClick={() => void save()}>{busy ? <span className="spin" /> : 'Save to GitHub'}</button>
            {checks.get(keyOf(d.url))?.ok === false && <button className="btn" disabled={busy} onClick={() => void save(true)}>Save anyway</button>}
            <button className="btn" disabled={busy} onClick={() => { setDraft(null); setErr(''); }}>Cancel</button>
          </div>
        </div>
      </td>
    </tr>
  );

  return (
    <div className="stack" aria-label="Environments">
      <div className="muted">Where tests can run. On 🛡 production sites, payment tests never run and tests that change data need your OK.</div>
      <table className="sites" aria-label="Sites">
        <thead>
          <tr><th>Environment</th><th>Website address</th><th aria-label="Actions" /></tr>
        </thead>
        <tbody>
          {envs.map((e) => {
            const main = hostOf(e.baseUrl) === mainHost;
            return draft && draft.oldName === e.name ? (
              <FormRow key={e.name}>{form(draft)}</FormRow>
            ) : (
              <tr key={e.name} aria-label={`Site ${e.name}`}>
                <td>
                  <b>{e.production ? '🛡 ' : ''}{e.name}</b>
                  {main && <div><span className="pill brand">main</span></div>}
                </td>
                <td>
                  <span className="row" style={{ gap: 6, alignItems: 'center' }}>
                    <span className="siteurl" title={e.baseUrl}>{e.baseUrl.replace(/^https?:\/\//, '')}</span>
                    <span className="sitestatus">{status(e.baseUrl)}</span>
                  </span>
                  {e.suites && <small className="muted">only {e.suites.join(', ')}</small>}
                </td>
                <td className="siteacts">
                  {!checks.get(keyOf(e.baseUrl)) && checking !== keyOf(e.baseUrl) && <button className="btn sm icon" disabled={!!checking} onClick={() => void check(e.baseUrl)} aria-label={`Check ${e.name}`} title="Check the address opens"><ScanSearch size={14} /></button>}
                  <button className="btn sm icon" disabled={busy || !!draft} onClick={() => edit(e)} aria-label={`Edit ${e.name}`} title="Edit"><Pencil size={14} /></button>
                  {!main && <button className="btn sm icon danger" disabled={busy || !!draft} onClick={() => void remove(e)} aria-label={`Remove ${e.name}`} title="Remove"><X size={14} /></button>}
                </td>
              </tr>
            );
          })}
          {draft?.oldName === null && form(draft)}
        </tbody>
      </table>
      {!draft && <button className="btn" onClick={addNew}><Plus size={14} style={{ verticalAlign: -2 }} /> Add environment</button>}
      {msg && <div className="alert ok" role="status">{msg}</div>}
      {err && <div className="alert bad" role="alert">{err}</div>}
    </div>
  );
}

function FormRow({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

function hostOf(u: string): string {
  try {
    return new URL(u).hostname.toLowerCase();
  } catch {
    return '';
  }
}
