/**
 * Plan 1C: run QA Forge test cases inside the tester's own Chrome, in a "QA Forge" tab group, in a window of
 * its own (so the tester keeps working in their tabs; Chrome only draws, and so only screenshots, the visible
 * tab of a window). Real clicks and typing go through the debugger, like Live replay; checks run in the page
 * (src/core/rulesDom.ts, the same rules as the Playwright rules library). Results are written to the run
 * record in the same shape as GitHub / local runs, so the results view, PDF and "Run again" work unchanged.
 */
import { samePage } from '../core/urlMatch';
import type { PlanStep } from '../ai/plan';
import { stepGuard } from '../core/risk';
import type { Banner } from '../core/rulesDom';
import type { CaseResult, RunRecord } from '../core/runs';
import type { SpecCase } from '../core/specPlan';
import type { RuleName } from '../content/player';
import { db } from '../shared/db';
import { keepRunShot } from '../shared/runShots';
import { startNetGuard, stopNetGuard, takeBlocked } from './netWatch';
import { cdp, keyGuard, mouseClick, pressKey, setPlayerProfile, toPlayer, waitComplete, waitForLoad } from './live';

export type TabRunMsg = { type: 'TAB_RUN_START'; runId: string; baseUrl: string; cases: SpecCase[]; production?: boolean; allowDestructive?: boolean; profile?: object } | { type: 'TAB_RUN_STOP' };

const STEP_TIMEOUT = 12_000;
let stopRequested = false;
/** Phase 2.8: why the browser control ended on its own (debugging bar closed, tab closed), or null. */
let detached: string | null = null;
/** The run this worker is doing (Phase 2.8 recovery leaves it alone). */
let currentRunId: string | null = null;
/** Screenshot counter of the current run (each one is stored once, the run keeps a reference). */
let shotNo = 0;
const DETACHED = 'Not run: the run stopped because Chrome\'s debugging bar (or the test window) was closed.';
let running = false;
/** G1: the run's site is production (from the panel's environments). */
let production = false;
/** Phase 0.4: the tester ticked "Also run the tests tagged @destructive" for this production run. */
let allowDestructive = false;
/** The site profile's own cookie button text (Settings → Site profile). */
let cookieButton: string | undefined;
const ASK_STOP = (what: string): string => `Stopped before ${what}: on the live site it changes real data (production guard). Tick "Also run the tests tagged @destructive" if you mean it, or run on a test environment.`;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function shot(tabId: number): Promise<string | undefined> {
  try {
    const r = await cdp<{ data: string }>(tabId, 'Page.captureScreenshot', { format: 'jpeg', quality: 55 });
    return `data:image/jpeg;base64,${r.data}`;
  } catch {
    return undefined;
  }
}

async function update(runId: string, patch: Partial<RunRecord>): Promise<void> {
  const cur = await db.getRun(runId);
  if (cur) await db.putRun({ ...cur, ...patch });
}

const urlOf = async (tabId: number): Promise<string> => (await chrome.tabs.get(tabId)).url ?? '';
const pathOf = (u: string): string => {
  try {
    return new URL(u).pathname.replace(/\/+$/, '') || '/';
  } catch {
    return '';
  }
};
/** A site path under the run's base path ("/cart" on https://x.com/store/ → https://x.com/store/cart). */
const siteUrl = (path: string, base: string): string => {
  if (/^https?:/i.test(path)) return path;
  const b = pathOf(base) === '/' ? '' : pathOf(base);
  const p = path.startsWith('/') ? path : `/${path}`;
  return new URL(b && !(p === b || p.startsWith(`${b}/`)) ? `${b}${p}` : p, base).href;
};

const okOr = (r: { ok: boolean; message: string }): string | null => (r.ok ? null : r.message);

async function rule(tabId: number, name: RuleName, args: unknown[] = [], timeoutMs = STEP_TIMEOUT): Promise<{ ok: boolean; message: string }> {
  return toPlayer(tabId, { type: 'PLAY_RULE', rule: name, args, timeoutMs });
}

/** A marketing pop-up covering the page (spin-to-win, newsletter) is closed before a click or typing. */
async function closePopup(tabId: number): Promise<void> {
  for (let i = 0; i < 2; i++) {
    const r = await toPlayer<{ found: boolean; x: number; y: number }>(tabId, { type: 'PLAY_POPUP' }).catch(() => ({ found: false, x: 0, y: 0 }));
    if (!r.found) return;
    await mouseClick(tabId, r.x, r.y);
    await sleep(400);
  }
}

async function acceptCookies(tabId: number): Promise<void> {
  // Phase 2.11: the site profile's own button, else a privacy-friendly choice inside a cookie banner (any language)
  const r = await toPlayer<{ found: boolean; x: number; y: number }>(tabId, { type: 'PLAY_COOKIES', own: cookieButton, timeoutMs: 1200 }).catch(() => ({ found: false, x: 0, y: 0 }));
  if (r.found) {
    await mouseClick(tabId, r.x, r.y);
    await sleep(400);
  }
}

/** One plan step. Returns a failure message, or null when it passed. */
async function runStep(tabId: number, base: string, s: PlanStep, opened: { name: string; url: string }[] = []): Promise<string | null> {
  switch (s.do) {
    case 'open': {
      await chrome.tabs.update(tabId, { url: siteUrl(s.path, base) });
      await waitForLoad(tabId, undefined, 30_000, 3000);
      await acceptCookies(tabId);
      return null;
    }
    case 'click': {
      // G1: never press a pay / order button on the live site (even when a case was not tagged)
      const g = production ? stepGuard(`Click "${s.text}"`) : null;
      if (g === 'block') return `Stopped before "${s.text}": on the live site it would pay or place a real order (production guard). Run this test on a test environment.`;
      if (g === 'ask' && !allowDestructive) return ASK_STOP(`"${s.text}"`);
      await closePopup(tabId);
      const r = await toPlayer<{ found: boolean; x: number; y: number; info?: string }>(tabId, { type: 'PLAY_FIND', kind: 'target', name: s.text, within: s.within, timeoutMs: STEP_TIMEOUT });
      if (!r.found) return r.info ?? `"${s.text}" not found`;
      const before = await urlOf(tabId);
      await mouseClick(tabId, r.x, r.y);
      await waitForLoad(tabId, before, 20_000);
      return null;
    }
    case 'fill': {
      await closePopup(tabId);
      const r = await toPlayer<{ found: boolean; x: number; y: number; info?: string }>(tabId, { type: 'PLAY_FIND', kind: 'field', name: s.field, timeoutMs: STEP_TIMEOUT });
      if (!r.found) return r.info ?? `field "${s.field}" not found`;
      await mouseClick(tabId, r.x, r.y);
      await toPlayer(tabId, { type: 'PLAY_FIND', kind: 'field', name: s.field, timeoutMs: 2000 }); // focus + select, so typing replaces
      await cdp(tabId, 'Input.insertText', { text: s.value });
      await sleep(300);
      return null;
    }
    case 'press': {
      if (production) {
        const k = await keyGuard(tabId, s.key);
        if (k.verdict === 'block') return `Stopped before pressing ${s.key}: on the live site ${k.why}, which would pay or place a real order (production guard). Run this test on a test environment.`;
        if (k.verdict === 'ask' && !allowDestructive) return ASK_STOP(`pressing ${s.key} (${k.why})`);
      }
      const before = await urlOf(tabId);
      await pressKey(tabId, s.key);
      await waitForLoad(tabId, before, 20_000);
      return null;
    }
    case 'back': {
      await chrome.tabs.goBack(tabId).catch(() => undefined);
      await waitComplete(tabId, 20_000);
      return null;
    }
    case 'landsOnPath': {
      const [p, route] = s.path.split('#');
      const want = pathOf(siteUrl(p || '/', base)) + (route !== undefined ? `#${route}` : '');
      const got = async (): Promise<string> => {
        const u = await urlOf(tabId);
        return pathOf(u) + (route !== undefined ? `#${(new URL(u).hash.slice(1) || '').split('?')[0]}` : '');
      };
      // parts that change on every visit ("/referer/<encoded>", tokens) may differ, as in the rules library
      const same = (g: string): boolean => {
        const [wp, wr] = want.split('#');
        const [gp, gr] = g.split('#');
        return samePage(wp, gp) && wr === gr;
      };
      const end = Date.now() + STEP_TIMEOUT;
      while (Date.now() < end) {
        if (same(await got())) return null;
        await sleep(200);
      }
      return `should land on ${want}, but the page is ${await got()}`;
    }
    case 'visible': {
      const r = await rule(tabId, 'visible', [s.text, !!s.exact]);
      return r.ok ? null : r.message;
    }
    case 'pageKind':
    case 'headingContains':
    case 'categoryHasProducts':
    case 'categoryContainsProduct':
    case 'productTitleMatches':
    case 'productBuyable':
    case 'landingMatches':
    case 'imagesHaveAlt':
    case 'imagesLoad': {
      const args = s.do === 'pageKind' ? [s.kind] : s.do === 'headingContains' || s.do === 'productTitleMatches' ? [s.text] : s.do === 'categoryContainsProduct' ? [s.name] : s.do === 'landingMatches' ? [{ linkText: s.linkText, bannerText: s.bannerText, imageFiles: s.imageFiles }] : [];
      const r = await rule(tabId, s.do, args);
      return r.ok ? null : r.message;
    }
    case 'forEachBannerButton': {
      const start = await urlOf(tabId);
      const buttons = await toPlayer<Banner[]>(tabId, { type: 'PLAY_BANNERS' });
      if (!buttons.length) return 'the page should have banner buttons';
      const problems: string[] = [];
      for (const b of buttons) {
        if (stopRequested) break;
        await toPlayer(tabId, { type: 'PLAY_BADGE', text: `Banner "${b.bannerText.slice(0, 30)}" → "${b.linkText}"`, state: 'run' }).catch(() => undefined);
        await chrome.tabs.update(tabId, { url: b.href });
        await waitForLoad(tabId, undefined, 30_000, 3000);
        for (const c of s.checks) {
          const r =
            c === 'landingMatches'
              ? await rule(tabId, 'landingMatches', [b], 8000)
              : c === 'categoryHasProducts'
                ? (await rule(tabId, 'pageKind', ['category'], 2000)).ok || (await rule(tabId, 'pageKind', ['search'], 500)).ok
                  ? await rule(tabId, 'categoryHasProducts', [], 8000)
                  : { ok: true, message: '' } // not a listing: products not checked (said in the Playwright report)
                : await rule(tabId, 'imagesLoad', [], 8000);
          if (!r.ok) problems.push(r.message);
        }
      }
      await chrome.tabs.update(tabId, { url: start });
      await waitForLoad(tabId, undefined, 30_000, 3000);
      return problems.length ? `${problems.length} of ${buttons.length} banner buttons failed: ${problems.join(' | ')}` : null;
    }
    case 'linksNotBroken':
      return 'link checking runs only with the runner or in GitHub';
    case 'openAnyProduct': {
      let r = await toPlayer<{ name: string; href: string } | { error: string }>(tabId, { type: 'PLAY_PICK_PRODUCT', within: s.within, done: opened.map((o) => o.name) });
      // the block is not on every page or environment: any other product still tests the flow
      if ('error' in r && s.within && /^no block with the heading/.test(r.error)) r = await toPlayer(tabId, { type: 'PLAY_PICK_PRODUCT', done: opened.map((o) => o.name) });
      if ('error' in r) return r.error;
      await chrome.tabs.update(tabId, { url: r.href });
      await waitForLoad(tabId, undefined, 30_000, 3000);
      const k = await rule(tabId, 'pageKind', ['product']);
      if (!k.ok) return `"${r.name}" should open a product page: ${k.message}`;
      await sleep(1500); // shops save "recently viewed" after the page loads
      opened.push({ name: r.name, url: await urlOf(tabId) });
      return null;
    }
    case 'reopenProduct': {
      const o = opened[s.n - 1];
      if (!o) return `only ${opened.length} products were opened in this test`;
      await chrome.tabs.update(tabId, { url: o.url });
      await waitForLoad(tabId, undefined, 30_000, 3000);
      await sleep(1500);
      opened.push(o);
      return null;
    }
    case 'sectionShowsOpened': {
      const here = pathOf(await urlOf(tabId));
      const want = [...new Set(opened.filter((o) => pathOf(o.url) !== here).map((o) => o.name))];
      if (!want.length) return 'open at least two products first';
      const r = await rule(tabId, 'sectionShows', [s.section, want], 15_000);
      return r.ok ? null : r.message;
    }
    case 'sectionNoDuplicates': {
      const r = await rule(tabId, 'sectionNoDuplicates', [s.section], 15_000);
      return r.ok ? null : r.message;
    }
    // G4 general steps
    case 'select':
      return okOr(await rule(tabId, 'select', [s.field, s.option]));
    case 'check':
      return okOr(await rule(tabId, 'check', [s.field, s.on]));
    case 'hover': {
      const r = await toPlayer<{ found: boolean; x: number; y: number; info?: string }>(tabId, { type: 'PLAY_FIND', kind: 'target', name: s.text, timeoutMs: STEP_TIMEOUT });
      if (!r.found) return r.info ?? `"${s.text}" not found`;
      await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
      await sleep(500);
      return null;
    }
    case 'urlContains': {
      const end = Date.now() + STEP_TIMEOUT;
      while (Date.now() < end) {
        if (decodeURIComponent(await urlOf(tabId)).includes(s.text)) return null;
        await sleep(200);
      }
      return `the address should contain "${s.text}", it is ${await urlOf(tabId)}`;
    }
    case 'titleContains':
      return okOr(await rule(tabId, 'titleContains', [s.text]));
    case 'textIn':
      return okOr(await rule(tabId, 'textIn', [s.region, s.text]));
    case 'countAtLeast':
      return okOr(await rule(tabId, 'countAtLeast', [s.text, s.n]));
    case 'waitGone':
      return okOr(await rule(tabId, 'waitGone', [s.text], 30_000));
    case 'fieldError':
      return okOr(await rule(tabId, 'fieldError', [s.field, s.text ?? '']));
    case 'tableHas':
      return okOr(await rule(tabId, 'tableHas', [s.cells]));
    case 'clickNewTab':
    case 'clickInFrame':
    case 'fillInFrame':
    case 'download':
      return `"${s.do}" steps run with the runner on this PC or in GitHub, not in this Chrome`;
  }
}

async function runCase(tabId: number, base: string, c: SpecCase): Promise<CaseResult> {
  const started = Date.now();
  const steps: CaseResult['steps'] = [];
  let error: string | undefined;
  const opened: { name: string; url: string }[] = []; // products opened by openAnyProduct, for the section checks
  for (const [i, s] of c.plan.entries()) {
    if (stopRequested) break;
    await toPlayer(tabId, { type: 'PLAY_BADGE', text: `${c.id} · ${i + 1}/${c.plan.length}: ${s.say}`, state: 'run' }).catch(() => undefined);
    let r: string | null;
    try {
      r = await runStep(tabId, base, s, opened);
    } catch (e) {
      r = (e as Error).message;
    }
    const stopped = takeBlocked();
    if (stopped) r = stopped;
    steps.push({ title: s.say, ok: !r, shot: await keepRunShot(currentRunId ?? 'run', ++shotNo, await shot(tabId)) });
    if (r) {
      error = `Step ${i + 1} "${s.say}" failed: ${r}`;
      await toPlayer(tabId, { type: 'PLAY_BADGE', text: `✗ ${c.id}: ${r}`, state: 'fail' }).catch(() => undefined);
      break;
    }
  }
  const failed = !!error;
  // Known bug (test.fail): failing as expected counts as passed; passing means it may be fixed (Playwright semantics).
  // A production-guard stop is neither a pass nor a failure (the test could not run here), known bug or not.
  const guarded = /production guard/.test(error ?? '');
  if (detached) return { id: c.id, title: `${c.id} ${c.title}`, project: 'this Chrome', tags: c.tags, status: 'skipped', skipReason: DETACHED, durationMs: Date.now() - started, steps };
  const status: CaseResult['status'] = guarded ? 'skipped' : stopRequested && !failed && steps.length < c.plan.length ? 'skipped' : c.knownBug ? (failed ? 'passed' : 'failed') : failed ? 'failed' : 'passed';
  return {
    id: c.id,
    title: `${c.id} ${c.title}`,
    project: 'this Chrome',
    tags: c.tags,
    status,
    durationMs: Date.now() - started,
    error: guarded ? error : c.knownBug ? (failed ? undefined : `Known bug "${c.knownBug}" seems fixed: the test passed. Remove test.fail() from the spec.`) : error,
    ...(c.knownBug ? { knownBug: c.knownBug } : {}),
    steps,
    failureShot: failed && !c.knownBug && !guarded ? steps.at(-1)?.shot : undefined,
  };
}

/** Phase 2.1: the same counting as GitHub / PC runs (a known bug failing as expected is counted apart). */
function totalsOf(cases: CaseResult[], total: number): NonNullable<RunRecord['results']>['totals'] {
  const n = (s: CaseResult['status']): number => cases.filter((x) => x.status === s).length;
  return { total, passed: n('passed'), failed: n('failed'), flaky: 0, skipped: n('skipped'), knownBug: cases.filter((x) => x.status === 'passed' && x.knownBug).length };
}

async function run(msg: Extract<TabRunMsg, { type: 'TAB_RUN_START' }>): Promise<void> {
  production = !!msg.production;
  allowDestructive = !!msg.allowDestructive;
  setPlayerProfile(msg.profile);
  cookieButton = (msg.profile as { cookieButton?: string } | undefined)?.cookieButton || undefined;
  // In front, so the tester sees the run (it used to open behind the current window and looked like nothing happened).
  const win = await chrome.windows.create({ url: 'about:blank', focused: true, state: 'normal', width: 1280, height: 900 });
  const tabId = win.tabs![0].id!;
  const group = await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId: win.id } });
  await chrome.tabGroups.update(group, { title: 'QA Forge', color: 'purple' });
  const cases: CaseResult[] = [];
  detached = null;
  shotNo = 0;
  // Phase 2.8: closing the "debugging" bar (or the window) is a Stop, not a pile of failures
  const onDetach = (src: chrome.debugger.Debuggee, reason: string): void => {
    if (src.tabId !== tabId) return;
    detached = reason || 'detached';
    stopRequested = true;
  };
  chrome.debugger.onDetach.addListener(onDetach);
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
    if (production) {
      // Phase 0.5: order / payment requests never leave the browser on the live site
      await startNetGuard(tabId, msg.profile);
    }
    for (const c of msg.cases) {
      if (stopRequested) break;
      await update(msg.runId, { status: 'in_progress', phase: `Running ${c.id} ${c.title}`.slice(0, 80) });
      cases.push(await runCase(tabId, msg.baseUrl, c));
      const totals = totalsOf(cases, msg.cases.length);
      await update(msg.runId, { results: { totals, cases: [...cases] } });
    }
  } finally {
    chrome.debugger.onDetach.removeListener(onDetach);
    stopNetGuard();
    await chrome.debugger.detach({ tabId }).catch(() => undefined);
    // Phase 2.8: tests a Stop left out are listed as skipped (the total still says how many were chosen)
    for (const c of msg.cases.slice(cases.length)) cases.push({ id: c.id, title: `${c.id} ${c.title}`, project: 'this Chrome', tags: c.tags, status: 'skipped', skipReason: detached ? DETACHED : 'Not run: the run was stopped.', durationMs: 0, steps: [] });
    const totals = totalsOf(cases, cases.length);
    await update(msg.runId, { status: 'completed', conclusion: stopRequested ? 'cancelled' : totals.failed ? 'failure' : 'success', phase: '', finishedAt: Date.now(), results: { totals, cases }, ...(stopRequested ? { error: detached ? 'Stopped: Chrome\'s debugging bar (or the test window) was closed.' : 'Stopped.' } : {}) });
    await chrome.windows.remove(win.id!).catch(() => undefined);
    running = false;
    stopRequested = false;
  }
}

/**
 * Phase 2.8: Chrome may restart the extension's background worker (update, crash, long idle). A run that was
 * going on then can never finish: mark it stopped instead of showing "running" forever.
 */
export async function recoverInterruptedRuns(): Promise<number> {
  await new Promise((r) => setTimeout(r, 1500)); // let a start message that woke the worker be handled first
  const stale = (await db.allRuns()).filter((r) => r.mode === 'tab' && (r.status === 'in_progress' || r.status === 'queued'));
  for (const r of stale) {
    // the worker may have woken up FOR a new run: never touch the run this worker is doing
    if (r.id === currentRunId) continue;
    await db.putRun({ ...r, status: 'completed', conclusion: 'cancelled', phase: '', finishedAt: Date.now(), error: 'Stopped: QA Forge was restarted by Chrome while this ran. Run it again.' });
  }
  return stale.length;
}

export async function handleTabRun(msg: TabRunMsg): Promise<unknown> {
  if (msg.type === 'TAB_RUN_STOP') {
    stopRequested = true;
    return null;
  }
  if (running) return { error: 'A tab-group run is already in progress.' };
  running = true;
  currentRunId = msg.runId;
  stopRequested = false;
  run(msg).catch(async (e: Error) => {
    running = false;
    await update(msg.runId, { status: 'error', error: `The run could not finish: ${e.message}`, finishedAt: Date.now() });
  });
  return { ok: true };
}
