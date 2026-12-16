import { blockedRequest, WATCH_PATTERNS } from '../core/netGuard';

/**
 * Phase 0.5: on a production site, order / payment requests never leave the browser (In this Chrome and Replay).
 * Uses the debugger session that is already attached to the tab; only addresses that may pay / order are paused.
 */
let blocked: string[] = [];
let allow: string[] = [];
let watchedTab: number | null = null;

type Paused = { requestId: string; request: { method: string; url: string; postData?: string } };
function onEvent(src: chrome.debugger.Debuggee, method: string, params?: object): void {
  if (method !== 'Fetch.requestPaused' || src.tabId !== watchedTab) return;
  const p = params as Paused;
  const why = blockedRequest(p.request.method, p.request.url, p.request.postData, allow);
  if (why) blocked.push(why);
  void chrome.debugger.sendCommand(src, why ? 'Fetch.failRequest' : 'Fetch.continueRequest', why ? { requestId: p.requestId, errorReason: 'BlockedByClient' } : { requestId: p.requestId }).catch(() => undefined);
}

export async function startNetGuard(tabId: number, profile?: object): Promise<void> {
  const list = (profile as { networkAllow?: unknown } | undefined)?.networkAllow;
  allow = Array.isArray(list) ? list.map(String) : [];
  blocked = [];
  watchedTab = tabId;
  chrome.debugger.onEvent.removeListener(onEvent);
  chrome.debugger.onEvent.addListener(onEvent);
  await chrome.debugger.sendCommand({ tabId }, 'Fetch.enable', { patterns: WATCH_PATTERNS.map((urlPattern) => ({ urlPattern, requestStage: 'Request' })) });
}

export function stopNetGuard(): void {
  chrome.debugger.onEvent.removeListener(onEvent);
  watchedTab = null;
  blocked = [];
}

/** The requests stopped since the last call, as one sentence for the step result (null when none). */
export function takeBlocked(): string | null {
  if (!blocked.length) return null;
  const first = blocked[0].replace(/^\S+ \S+ /, '');
  blocked = [];
  return `the live site was about to send a request that ${first}: QA Forge stopped it (production guard). Run this test on a test environment.`;
}
