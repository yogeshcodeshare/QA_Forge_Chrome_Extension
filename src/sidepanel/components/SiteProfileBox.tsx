import { useState } from 'react';
import { detectProfile, type SiteProfile } from '../../core/siteProfile';
import { updateManifest } from '../../core/environments';
import { useApp } from '../state';

/** G3: how QA Forge's checks recognise this site. Detected from an open tab of the site, confirmed by the tester. */
export function SiteProfileBox() {
  const app = useApp();
  const p = app.active!;
  const saved = app.data?.manifest?.siteProfile ?? {};
  const [prof, setProf] = useState<SiteProfile>(saved);
  const [seen, setSeen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const set = <K extends keyof SiteProfile>(k: K, v: SiteProfile[K]): void => setProf({ ...prof, [k]: v });

  async function detect(): Promise<void> {
    setErr('');
    setMsg('');
    const host = (u: string): string => { try { return new URL(u).host; } catch { return ''; } };
    const envHosts = new Set([p.baseUrl, ...(app.data?.manifest?.environments ?? []).map((e) => e.baseUrl)].map(host));
    const tab = (await chrome.tabs.query({})).find((t) => t.url && envHosts.has(host(t.url)));
    if (!tab?.id) return setErr(`Open a page of ${host(p.baseUrl)} in a tab (a listing or product page tells the most), then press Detect.`);
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['player.js'] });
      const r = (await chrome.tabs.sendMessage(tab.id, { type: 'PLAY_DETECT_PROFILE' })) as ReturnType<typeof detectProfile>;
      setProf({ ...r.profile, ...Object.fromEntries(Object.entries(saved).filter(([, v]) => v !== undefined && v !== '')) });
      setSeen(r.seen);
    } catch (e) {
      setErr(`Could not read the tab: ${(e as Error).message}. Allow QA Forge on this site (Settings → Environments) and try again.`);
    }
  }

  async function save(): Promise<void> {
    setBusy(true);
    setErr('');
    try {
      const clean = Object.fromEntries(Object.entries(prof).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length))) as SiteProfile;
      await updateManifest(app.gh!, p, (m) => ({ ...m, siteProfile: clean }), 'Site profile (QA Forge)');
      await app.refresh();
      setMsg('Saved in qa-forge.project.json. Checks use it on the next run.');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const field = (label: string, k: 'productCard' | 'productName' | 'addToCart' | 'price' | 'cookieButton' | 'language', ph: string) => (
    <label className="f">{label}<input value={(prof[k] as string) ?? ''} onChange={(e) => set(k, e.target.value)} placeholder={ph} spellCheck={false} aria-label={label} /></label>
  );
  return (
    <details className="box stack" aria-label="Site profile">
      <summary><b>Site profile</b> <span className="muted">how checks recognise your site ({prof.kind ?? 'not set: shop defaults'})</span></summary>
      <div className="muted">Any platform, any language. Open a page of your site, press Detect, check the guesses, save. Empty fields use the defaults (common shop platforms, English).</div>
      <button className="btn" onClick={() => void detect()}>🔍 Detect from the open tab</button>
      {seen.length > 0 && <div className="alert info" role="status">Seen: {seen.join(' · ')}</div>}
      <label className="f">Kind of site
        <select value={prof.kind ?? ''} onChange={(e) => set('kind', (e.target.value || undefined) as SiteProfile['kind'])}>
          <option value="">not set</option><option value="shop">Shop</option><option value="saas">Web app (SaaS)</option><option value="forms">Forms / portal</option><option value="banking">Banking / finance</option><option value="content">Content / news</option><option value="other">Other</option>
        </select>
      </label>
      {field('Language', 'language', 'en')}
      {field('Cookie button to press', 'cookieButton', 'Accept Necessary Cookies')}
      <label className="f">Site name words (ignored when comparing a banner with its page)<input value={(prof.brandWords ?? []).join(', ')} onChange={(e) => set('brandWords', e.target.value.split(/,\s*/).filter(Boolean))} placeholder="acme, acme store" aria-label="Site name words" /></label>
      {field('Product card (CSS)', 'productCard', '.product-item')}
      {field('Product name inside the card (CSS)', 'productName', '.product-item-link')}
      {field('Add-to-cart button words (regex)', 'addToCart', 'add to (cart|bag)')}
      {field('Price pattern (regex)', 'price', '(SAR|\\$)\\s?\\d')}
      <label className="f">Product pages: URL pattern (regex)<input value={prof.pages?.product?.url ?? ''} onChange={(e) => set('pages', { ...prof.pages, product: { ...prof.pages?.product, url: e.target.value || undefined } })} placeholder="\.html$ or ^/p/" aria-label="Product page URL" /></label>
      <label className="f">Listing pages: CSS only on those pages<input value={prof.pages?.category?.selector ?? ''} onChange={(e) => set('pages', { ...prof.pages, category: { ...prof.pages?.category, selector: e.target.value || undefined } })} placeholder="body.category-page" aria-label="Listing page selector" /></label>
      <button className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? <span className="spin" /> : 'Save site profile to GitHub'}</button>
      {msg && <div className="alert ok" role="status">{msg}</div>}
      {err && <div className="alert bad" role="alert">{err}</div>}
    </details>
  );
}
