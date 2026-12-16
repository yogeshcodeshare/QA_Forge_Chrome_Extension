/**
 * "Is this website address right?" for the environments a tester adds (production, QA, dev, staging, UAT…).
 * Opens the address once and says what came back, in words: reachable (with the page title and any redirect),
 * asks for a password (401), not found, server error, or not reachable at all (typo, VPN, offline).
 */
export interface SiteCheck {
  ok: boolean;
  /** Reachable, but worth a look (redirect to another site, password, error page). */
  warn?: boolean;
  text: string;
  finalUrl?: string;
  title?: string;
}

type Fetch = (u: string, init?: RequestInit) => Promise<Response>;

export function normaliseUrl(raw: string): string {
  const t = raw.trim();
  if (!t) throw new Error('Enter the website address.');
  const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
  if (!/^https?:$/.test(u.protocol)) throw new Error('The address must start with https:// or http://');
  return u.href;
}

export async function checkSite(raw: string, fetchImpl: Fetch = (...a) => fetch(...a), timeoutMs = 15_000): Promise<SiteCheck> {
  let url: string;
  try {
    url = normaliseUrl(raw);
  } catch (e) {
    return { ok: false, text: (e as Error).message };
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    let res: Response;
    try {
      res = await fetchImpl(url, { method: 'GET', redirect: 'follow', cache: 'no-store', credentials: 'omit', signal: ctl.signal });
    } catch (e) {
      if (ctl.signal.aborted) return { ok: false, text: `${new URL(url).host} did not answer within ${timeoutMs / 1000} s. Check the address, or connect the VPN if this site needs one.` };
      // No access to read the site (CORS): an opaque request still tells us it is reachable.
      try {
        await fetchImpl(url, { method: 'GET', mode: 'no-cors', cache: 'no-store', credentials: 'omit', signal: ctl.signal });
        return { ok: true, text: `${new URL(url).host} is reachable.` };
      } catch {
        return { ok: false, text: `Could not open ${new URL(url).host} (${(e as Error).message}). Check the spelling, or connect the VPN if this site needs one.` };
      }
    }
    if (res.type === 'opaque') return { ok: true, text: `${new URL(url).host} is reachable.` };
    const finalUrl = res.url || url;
    const moved = new URL(finalUrl).host !== new URL(url).host;
    const html = /html/i.test(res.headers.get('content-type') ?? '') ? await res.text().catch(() => '') : '';
    const title = (/<title[^>]*>([^<]{1,120})/i.exec(html)?.[1] ?? '').replace(/\s+/g, ' ').trim();
    const where = `${title ? `"${title}"` : 'the page'}${moved ? ` (it redirects to ${new URL(finalUrl).host})` : ''}`;
    if (res.status === 401) return { ok: true, warn: true, finalUrl, title, text: `${new URL(url).host} asks for a user name and password (HTTP 401). Tests will need them: add them as secrets in the project.` };
    if (res.status === 403) return { ok: true, warn: true, finalUrl, title, text: `${new URL(url).host} answered "forbidden" (HTTP 403): it may allow only some networks (office / VPN) or block robots.` };
    if (res.status === 404) return { ok: false, warn: true, finalUrl, title, text: `${new URL(url).host} answered "not found" (HTTP 404). Check the path after the site name.` };
    if (res.status >= 500) return { ok: false, warn: true, finalUrl, title, text: `${new URL(url).host} has a server error right now (HTTP ${res.status}).` };
    return { ok: true, warn: moved, finalUrl, title, text: `Opened ${where}.` };
  } finally {
    clearTimeout(timer);
  }
}
