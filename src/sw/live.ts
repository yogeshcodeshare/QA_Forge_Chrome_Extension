import { describeStep, type Draft, type Step } from '../core/steps';
import { enablePanel } from './panelTabs';
import { samePage } from '../core/urlMatch';
import { stepGuard } from '../core/risk';
import { SECRET_WORDS } from '../core/sensitive';
import { startNetGuard, stopNetGuard, takeBlocked } from './netWatch';
import { db } from '../shared/db';
import type { PlayerMsg } from '../content/player';

/**
 * Live replay: runs a recording in the user's own tab so they can watch it.
 * Clicks and typing are sent through chrome.debugger (CDP Input.*), so the site receives real,
 * trusted input, like Playwright. Chrome shows its "QA Forge started debugging this browser" bar.
 * This is a quick check while authoring; Cloud/Local runs execute the saved Playwright test.
 */

export interface LiveStepState {
  idx: number;
  status: 'pending' | 'running' | 'passed' | 'failed' | 'paused' | 'skipped';
  message?: string;
  /** a failed step waiting for the tester: Retry, Skip step or Stop */
  waiting?: boolean;
}

export interface LiveState {
  draftId: string;
  tabId: number;
  status: 'running' | 'paused' | 'passed' | 'failed' | 'stopped';
  steps: LiveStepState[];
  startedAt: number;
  finishedAt?: number;
}

export type LivePanelMsg =
  | { type: 'LIVE_START'; draftId: string; tabId: number; production?: boolean; profile?: object }
  | { type: 'LIVE_CONTINUE' }
  | { type: 'LIVE_SKIP' }
  | { type: 'LIVE_STOP' }
  | { type: 'LIVE_STATUS' };

const KEY = 'liveState';
const STEP_TIMEOUT = 8000;
let resumeWaiter: ((v: 'continue' | 'skip' | 'stop') => void) | null = null;
let stopRequested = false;

async function setState(s: LiveState | null): Promise<void> {
  if (s) await chrome.storage.session.set({ [KEY]: s });
  else await chrome.storage.session.remove(KEY);
  chrome.runtime.sendMessage({ type: 'LIVE_STATE', state: s }).catch(() => undefined);
}
/** Phase 2.8: after a background restart, a replay that was running or paused can't go on: show it stopped. */
export async function recoverLiveState(): Promise<void> {
  const s = await getState();
  if (s && (s.status === 'running' || s.status === 'paused')) await setState({ ...s, status: 'stopped', finishedAt: Date.now() });
}
async function getState(): Promise<LiveState | null> {
  return ((await chrome.storage.session.get(KEY))[KEY] as LiveState | undefined) ?? null;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function cdp<T = unknown>(tabId: number, method: string, params?: object): Promise<T> {
  return chrome.debugger.sendCommand({ tabId }, method, params) as Promise<T>;
}

/**
 * After an action that may navigate: wait up to `startWithinMs` for a navigation to start (tab loading or URL
 * changed from `before`), then for the page to finish loading. If nothing starts, the action didn't navigate.
 * (A fixed short sleep was not enough on a busy machine: the replay continued on the old page.)
 */
export async function waitForLoad(tabId: number, before: string | undefined, timeoutMs = 20000, startWithinMs = 1200): Promise<void> {
  const startEnd = Date.now() + startWithinMs;
  let started = false;
  while (Date.now() < startEnd) {
    const t = await chrome.tabs.get(tabId);
    if (t.status === 'loading' || (before !== undefined && t.url !== before)) {
      started = true;
      break;
    }
    await sleep(60);
  }
  if (!started) return;
  await waitComplete(tabId, timeoutMs);
}

export async function waitComplete(tabId: number, timeoutMs = 20000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const t = await chrome.tabs.get(tabId);
    if (t.status === 'complete') return;
    await sleep(100);
  }
}

const urlOf = async (tabId: number): Promise<string | undefined> => (await chrome.tabs.get(tabId)).url;

/** G3: the site profile of the project being run, sent along with every player message. */
let playerProfile: object | undefined;
export function setPlayerProfile(p: object | undefined): void {
  playerProfile = p;
}

export async function toPlayer<T>(tabId: number, msg0: PlayerMsg): Promise<T> {
  const msg = (playerProfile ? { ...msg0, profile: playerProfile } : msg0) as PlayerMsg;
  // (Re)inject after page loads: a new document has no player yet.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await chrome.tabs.sendMessage(tabId, msg);
      if (r !== undefined) return r as T;
    } catch {
      /* not injected yet, or the document was being replaced */
    }
    await waitComplete(tabId, 10000);
    await chrome.scripting.executeScript({ target: { tabId }, files: ['player.js'] }).catch(() => undefined);
  }
  return (await chrome.tabs.sendMessage(tabId, msg)) as T;
}

export async function mouseClick(tabId: number, x: number, y: number): Promise<void> {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'] as const) {
    await cdp(tabId, 'Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
  }
}

export async function pressKey(tabId: number, key: string): Promise<void> {
  const codes: Record<string, { code: string; keyCode: number; text?: string }> = {
    Enter: { code: 'Enter', keyCode: 13, text: '\r' },
    Tab: { code: 'Tab', keyCode: 9 },
    Escape: { code: 'Escape', keyCode: 27 },
  };
  const k = codes[key] ?? { code: key, keyCode: 0 };
  await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyDown', key, code: k.code, windowsVirtualKeyCode: k.keyCode, text: k.text });
  await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', key, code: k.code, windowsVirtualKeyCode: k.keyCode });
}

/**
 * Phase 0.4: what pressing `key` would do on the page right now, for the production guard. Enter in a form
 * submits it, so the form's own submit button decides ("Pay ₹499" → block); a form with card / CVC / one-time-code
 * fields, or one on a checkout / payment page, is blocked too. Space on a focused button presses that button.
 */
export async function keyGuard(tabId: number, key: string, at?: { x: number; y: number }): Promise<{ verdict: 'block' | 'ask' | null; why: string }> {
  if (!/^(enter|space| )$/i.test(key)) return { verdict: null, why: '' };
  const expr = `(() => {
    const a = ${at ? `document.elementFromPoint(${Math.round(at.x)}, ${Math.round(at.y)})` : 'null'} || document.activeElement;
    const form = a && a.closest ? a.closest('form') : null;
    const scope = form || document;
    const pay = !!scope.querySelector('input[autocomplete^="cc-"],input[autocomplete="one-time-code"],input[name*="card" i],input[name*="cvv" i],input[name*="cvc" i],input[id*="cardnumber" i],iframe[src*="pay" i],iframe[name*="card" i],iframe[title*="card" i]');
    const btnOf = (b) => b ? (b.innerText || b.value || b.getAttribute('aria-label') || '').trim().slice(0, 80) : '';
    const self = a && /^(button|a)$/i.test(a.tagName) ? btnOf(a) : '';
    const submit = form ? btnOf(form.querySelector('button[type=submit],input[type=submit],button:not([type])')) : '';
    return { pay, self, submit, inForm: !!form, path: location.pathname };
  })()`;
  try {
    const r = await cdp<{ result: { value?: { pay: boolean; self: string; submit: string; inForm: boolean; path: string } } }>(tabId, 'Runtime.evaluate', { expression: expr, returnByValue: true });
    const v = r.result.value;
    if (!v) return { verdict: null, why: '' };
    const enter = /^enter$/i.test(key);
    const name = enter ? v.submit || v.self : v.self;
    const byName = name ? stepGuard(`Click button "${name}"`) : null;
    if (byName === 'block') return { verdict: 'block', why: `it would press "${name}"` };
    if (enter && v.inForm && v.pay) return { verdict: 'block', why: 'it would submit a form with card / payment fields' };
    if (enter && v.inForm && /checkout|payment|billing|place-?order|\/pay(\/|$)/i.test(v.path)) return { verdict: 'block', why: 'it would submit a form on a checkout / payment page' };
    if (byName === 'ask') return { verdict: 'ask', why: `it would press "${name}" (changes real data)` };
    return { verdict: null, why: '' };
  } catch {
    // Can't read the page: on the live site, don't guess that Enter is harmless.
    return /^enter$/i.test(key) ? { verdict: 'ask', why: 'QA Forge could not check what Enter would submit' } : { verdict: null, why: '' };
  }
}

type Located = { found: boolean; x: number; y: number; info: string; checked: boolean | null };

async function locate(tabId: number, s: Step): Promise<Located> {
  return toPlayer<Located>(tabId, { type: 'PLAY_LOCATE', locator: s.locator!, fallbacks: s.fallbacks, timeoutMs: STEP_TIMEOUT });
}

/** Run one step. Returns a failure message, or null on success, or 'pause' for steps needing a human. */
async function runStep(tabId: number, s: Step): Promise<string | null | 'pause'> {
  switch (s.type) {
    case 'navigate':
      await chrome.tabs.update(tabId, { url: s.url });
      await waitForLoad(tabId, undefined, 20000, 3000);
      return null;
    case 'click': {
      const l = await locate(tabId, s);
      if (!l.found) return l.info;
      const before = await urlOf(tabId);
      await mouseClick(tabId, l.x, l.y);
      await waitForLoad(tabId, before, 10000);
      return null;
    }
    case 'check':
    case 'uncheck': {
      const l = await locate(tabId, s);
      if (!l.found) return l.info;
      if (l.checked !== (s.type === 'check')) await mouseClick(tabId, l.x, l.y);
      return null;
    }
    case 'fill': {
      if (s.masked) return 'pause'; // secrets (password, card, code) are never stored: the tester types it
      const l = await locate(tabId, s);
      if (!l.found) return l.info;
      await mouseClick(tabId, l.x, l.y);
      await toPlayer(tabId, { type: 'PLAY_PREPARE_FILL', locator: s.locator!, fallbacks: s.fallbacks });
      await cdp(tabId, 'Input.insertText', { text: s.value ?? '' });
      return null;
    }
    case 'select': {
      const r = await toPlayer<{ ok: boolean; info?: string }>(tabId, { type: 'PLAY_SELECT', locator: s.locator!, fallbacks: s.fallbacks, label: s.value ?? '', timeoutMs: STEP_TIMEOUT });
      return r.ok ? null : r.info ?? 'could not select';
    }
    case 'press': {
      const l = await locate(tabId, s);
      if (!l.found) return l.info;
      const before = await urlOf(tabId);
      await pressKey(tabId, s.value ?? 'Enter');
      await waitForLoad(tabId, before, 10000);
      return null;
    }
    case 'assert': {
      // Checks use only the exact recorded locator: a fallback (e.g. "main > h1") could match a
      // different element and make a failing check pass. Generated Playwright code does the same.
      const r = await toPlayer<{ ok: boolean; actual: string }>(tabId, { type: 'PLAY_CHECK', check: s.check ?? 'visible', locator: s.locator, value: s.value, timeoutMs: STEP_TIMEOUT });
      if (r.ok) return null;
      return s.check === 'visible' ? `${r.actual === 'not found' ? 'not found on the page' : r.actual}` : `expected ${s.check === 'urlContains' ? 'URL to contain' : s.check} "${s.value ?? ''}", got "${r.actual.slice(0, 120)}"`;
    }
    case 'manual':
      return 'pause';
    case 'note':
    case 'shot':
      return null;
    case 'landed': {
      const path = new URL(s.url).pathname;
      const end = Date.now() + STEP_TIMEOUT;
      while (Date.now() < end) {
        const t = await chrome.tabs.get(tabId);
        if (t.url && samePage(path, new URL(t.url).pathname)) {
          await waitComplete(tabId, STEP_TIMEOUT);
          return null;
        }
        await sleep(200);
      }
      const now = (await chrome.tabs.get(tabId)).url ?? '';
      return `expected to land on ${path}, but the page is ${now ? new URL(now).pathname : 'unknown'}`;
    }
  }
}

async function play(draft: Draft, tabId: number, production = false): Promise<void> {
  const steps = draft.steps.filter((s) => s.type !== 'note');
  let state: LiveState = { draftId: draft.id, tabId, status: 'running', steps: steps.map((s) => ({ idx: s.idx, status: 'pending' })), startedAt: Date.now() };
  const mark = async (i: number, patch: Partial<LiveStepState>, status: LiveState['status'] = state.status): Promise<void> => {
    state = { ...state, status, steps: state.steps.map((x, j) => (j === i ? { ...x, ...patch } : x)) };
    await setState(state);
  };
  await setState(state);
  if (!chrome.debugger) throw new Error('Live replay needs the "debugger" permission. Start it again and allow it.');
  watchDebuggerDetach();
  await chrome.debugger.attach({ tabId }, '1.3');
  await enablePanel(tabId).catch(() => undefined); // the replayed tab keeps the panel when it comes to the front
  await chrome.tabs.update(tabId, { active: true });
  let failed = false;
  let skippedFailure = false; // a failed step the tester skipped: the replay can't count as passed
  try {
    if (production) await startNetGuard(tabId, playerProfile); // Phase 0.5: order / payment requests never leave the browser
    for (let i = 0; i < steps.length; i++) {
      if (stopRequested) break;
      const s = steps[i];
      const label = `▶ Step ${s.idx}/${draft.steps.length}: ${describeStep(s)}`;
      await mark(i, { status: 'running' });
      if (s.type !== 'navigate') await toPlayer(tabId, { type: 'PLAY_BADGE', text: label, state: 'run' }).catch(() => undefined);
      let r: string | null | 'pause';
      // G1: on the live site a step that pays / orders is never pressed; one that changes real data waits for the tester.
      let guard = production && s.type !== 'navigate' && s.type !== 'assert' ? stepGuard(describeStep(s)) : null;
      // Phase 0.4: Enter / Space are checked against what they would actually submit or press
      if (production && s.type === 'press' && guard !== 'block') {
        const l = s.locator ? await locate(tabId, s).catch(() => null) : null;
        const k = await keyGuard(tabId, s.value ?? 'Enter', l?.found ? l : undefined);
        if (k.verdict === 'block' || (k.verdict === 'ask' && !guard)) guard = k.verdict;
      }
      if (guard === 'block') {
        const why = `Not pressed: on the live site "${describeStep(s)}" would pay or place a real order (production guard). Replay it on a test environment.`;
        await mark(i, { status: 'skipped', message: why }, 'stopped');
        await toPlayer(tabId, { type: 'PLAY_BADGE', text: `🛡 ${why}`, state: 'pause' }).catch(() => undefined);
        stopRequested = true;
        break;
      }
      if (guard === 'ask') {
        const what = `Live site: "${describeStep(s)}" changes real data. Continue only if you mean it (Continue = press it, Skip = leave it out).`;
        await mark(i, { status: 'paused', message: what }, 'paused');
        await toPlayer(tabId, { type: 'PLAY_BADGE', text: `⏸ ${what}`, state: 'pause' }).catch(() => undefined);
        const answer = await new Promise<'continue' | 'skip' | 'stop'>((res) => (resumeWaiter = res));
        resumeWaiter = null;
        if (answer === 'stop') break;
        if (answer === 'skip') {
          await mark(i, { status: 'skipped', message: undefined }, 'running');
          continue;
        }
        await mark(i, { status: 'running', message: undefined }, 'running');
      }
      try {
        r = await runStep(tabId, s);
      } catch (e) {
        r = (e as Error).message;
      }
      const stopped = takeBlocked();
      if (stopped) r = stopped;
      if (r === 'pause') {
        const what = s.type === 'manual' ? s.instruction ?? 'Do this step by hand' : `Type ${SECRET_WORDS[s.secret ?? 'password']} (QA Forge never stores it)`;
        await mark(i, { status: 'paused', message: what }, 'paused');
        await toPlayer(tabId, { type: 'PLAY_BADGE', text: `⏸ Your turn: ${what}. Then press Continue in QA Forge.`, state: 'pause' }).catch(() => undefined);
        const answer = await new Promise<'continue' | 'skip' | 'stop'>((res) => (resumeWaiter = res));
        resumeWaiter = null;
        if (answer === 'stop') break;
        await mark(i, { status: answer === 'skip' ? 'skipped' : 'passed', message: undefined }, 'running');
        continue;
      }
      if (r) {
        // The tester decides: fix it in the tab (or do the step by hand) and Retry, Skip it, or Stop.
        await mark(i, { status: 'failed', message: r, waiting: true }, 'paused');
        await toPlayer(tabId, { type: 'PLAY_BADGE', text: `✗ Step ${s.idx} failed: ${r}. In QA Forge: Retry, Skip step or Stop.`, state: 'fail' }).catch(() => undefined);
        const answer = await new Promise<'continue' | 'skip' | 'stop'>((res) => (resumeWaiter = res));
        resumeWaiter = null;
        if (answer === 'continue') {
          await mark(i, { status: 'pending', message: undefined, waiting: false }, 'running');
          i--; // try the same step again
          continue;
        }
        if (answer === 'skip') {
          skippedFailure = true;
          await mark(i, { status: 'skipped', message: `Skipped after it failed: ${r}`, waiting: false }, 'running');
          continue;
        }
        await mark(i, { waiting: false }, 'failed');
        failed = true;
        break;
      }
      await mark(i, { status: 'passed' });
      await sleep(250); // let the user see each step
    }
    if (!failed && !stopRequested) {
      if (skippedFailure) failed = true;
      await toPlayer(tabId, { type: 'PLAY_BADGE', text: skippedFailure ? '⚠ Replay finished, but a failed step was skipped' : '✓ Replay passed', state: skippedFailure ? 'fail' : 'ok' }).catch(() => undefined);
    }
  } finally {
    stopNetGuard();
    await chrome.debugger.detach({ tabId }).catch(() => undefined);
    state = { ...state, status: stopRequested ? 'stopped' : failed ? 'failed' : 'passed', finishedAt: Date.now() };
    await setState(state);
    stopRequested = false;
  }
}

export async function handleLive(msg: LivePanelMsg): Promise<unknown> {
  switch (msg.type) {
    case 'LIVE_STATUS':
      return getState();
    case 'LIVE_START': {
      const cur = await getState();
      if (cur && (cur.status === 'running' || cur.status === 'paused')) return { error: 'A replay is already running.' };
      const draft = await db.getDraft(msg.draftId);
      if (!draft) return { error: 'Recording not found.' };
      stopRequested = false;
      setPlayerProfile(msg.profile);
      play(draft, msg.tabId, !!msg.production).catch(async (e: Error) => {
        await setState({ draftId: draft.id, tabId: msg.tabId, status: 'failed', steps: [], startedAt: Date.now(), finishedAt: Date.now() });
        chrome.runtime.sendMessage({ type: 'REC_ERROR', message: `Replay could not start: ${e.message}` }).catch(() => undefined);
      });
      return { ok: true };
    }
    case 'LIVE_CONTINUE':
      resumeWaiter?.('continue');
      return null;
    case 'LIVE_SKIP':
      resumeWaiter?.('skip');
      return null;
    case 'LIVE_STOP':
      stopRequested = true;
      resumeWaiter?.('stop');
      return null;
  }
}

/**
 * If the user closes Chrome's "debugging" bar, treat it as Stop. chrome.debugger only exists
 * after the optional permission is granted, so this is registered when a replay starts.
 */
let watching = false;
function watchDebuggerDetach(): void {
  if (watching || !chrome.debugger) return;
  watching = true;
  chrome.debugger.onDetach.addListener(() => {
    stopRequested = true;
    resumeWaiter?.('stop');
  });
}
