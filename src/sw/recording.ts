import { appendStep, attachNote, renumber, type Draft, type Step } from '../core/steps';
import { enablePanel } from './panelTabs';
import type { PageFacts } from '../core/facts';
import { db } from '../shared/db';
import type { ContentToSw, PanelToSw, RecState, SwToContent, SwToPanel } from '../shared/messages';

/**
 * Recording session, owned by the service worker so it survives the side panel closing.
 * State lives in chrome.storage.session (the SW itself can be suspended at any time).
 */

const KEY = 'recState';
const uid = (p: string): string => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

async function getState(): Promise<RecState | null> {
  return ((await chrome.storage.session.get(KEY))[KEY] as RecState | undefined) ?? null;
}
async function setState(s: RecState | null): Promise<void> {
  if (s) await chrome.storage.session.set({ [KEY]: s });
  else await chrome.storage.session.remove(KEY);
  broadcast({ type: 'REC_STATE', state: s });
}

function broadcast(msg: SwToPanel): void {
  chrome.runtime.sendMessage(msg).catch(() => undefined); // no panel open is fine
}

function toTab(tabId: number, msg: SwToContent): Promise<unknown> {
  return chrome.tabs.sendMessage(tabId, msg).catch(() => undefined);
}

async function inject(tabId: number, immediately = false): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['recorder.js'], injectImmediately: immediately });
}

// captureVisibleTab is limited to ~2 calls/second: serialise and space captures.
let lastShot = 0;
let shotChain: Promise<unknown> = Promise.resolve();
/**
 * Phase 1.2: every screenshot covers the secret fields first. `premasked` = the page already put the covers on
 * (a recorded action); otherwise the page is asked to, and without its answer no screenshot is taken.
 */
function capture(windowId: number, tabId: number, premasked = false): Promise<string | null> {
  const run = async (): Promise<string | null> => {
    if (!premasked) {
      const r = (await toTab(tabId, { type: 'REC_MASK', on: true })) as { ok?: boolean } | undefined;
      if (!r?.ok) return null;
    }
    try {
      return await shoot();
    } finally {
      if (!premasked) void toTab(tabId, { type: 'REC_MASK', on: false });
    }
  };
  const shoot = async (): Promise<string | null> => {
    // At least 80 ms after the step: the page has painted the step outline and the password masks.
    const wait = Math.max(80, lastShot + 550 - Date.now());
    if (wait) await new Promise((r) => setTimeout(r, wait));
    // captureVisibleTab shoots whatever tab is in front. If the user switched to another tab,
    // skip the screenshot rather than capture an unrelated (possibly private) page.
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab?.active || tab.windowId !== windowId) return null;
    lastShot = Date.now();
    try {
      return await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 70 });
    } catch (e) {
      console.warn('[QA Forge] screenshot failed', e);
      return null;
    }
  };
  const p = shotChain.then(run, run);
  shotChain = p;
  return p;
}

// Updates to one draft are serialised so fast events never overwrite each other.
let draftChain: Promise<unknown> = Promise.resolve();
function updateDraft(id: string, fn: (d: Draft) => Draft | Promise<Draft>): Promise<Draft | undefined> {
  const run = async (): Promise<Draft | undefined> => {
    const d = await db.getDraft(id);
    if (!d) return undefined;
    const next = await fn(d);
    await db.putDraft(next);
    broadcast({ type: 'DRAFT_UPDATED', draftId: id });
    return next;
  };
  const p = draftChain.then(run, run);
  draftChain = p;
  return p;
}

/**
 * Append the step immediately (so the list and notes stay in real order), then take the
 * screenshot and attach it. The caller (content script) waits for this to resolve before
 * removing the highlight and password masks, so the capture always sees them.
 */
async function addStep(st: RecState, partial: Omit<Step, 'id' | 'idx' | 'ts' | 'screenshotId'>, withShot: boolean, premasked = false): Promise<void> {
  let id = uid('s');
  let oldShot: string | undefined;
  await updateDraft(st.draftId, (d) => {
    if (d.status !== 'recording') return d; // stopped meanwhile
    // Same typing session as the last step: update its value (and screenshot) instead of adding a step.
    const last = d.steps.filter((x) => x.type !== 'note').at(-1);
    // Clicked into a box, then typed in it: the "Type" step says it all, so it replaces the click.
    if (partial.type === 'fill' && last?.type === 'click' && last.intoField && JSON.stringify(last.locator) === JSON.stringify(partial.locator)) {
      id = last.id;
      oldShot = last.screenshotId;
      return { ...d, steps: d.steps.map((s) => (s.id === last.id ? { ...s, ...partial, intoField: undefined, ts: Date.now() } : s)) };
    }
    if (partial.type === 'fill' && partial.typingId && last?.type === 'fill' && last.typingId === partial.typingId) {
      id = last.id;
      oldShot = last.screenshotId;
      return { ...d, steps: d.steps.map((s) => (s.id === last.id ? { ...s, value: partial.value, masked: partial.masked, secret: partial.secret, url: partial.url, ts: Date.now() } : s)) };
    }
    return { ...d, steps: appendStep(d.steps, { ...partial, id, idx: 0, ts: Date.now() }) };
  });
  if (!withShot || !st.screenshots) return;
  const dataUrl = await capture(st.windowId, st.tabId, premasked);
  if (!dataUrl) return;
  const screenshotId = uid('shot');
  await db.putShot({ id: screenshotId, draftId: st.draftId, dataUrl, w: 0, h: 0 });
  await updateDraft(st.draftId, (d) => ({ ...d, steps: d.steps.map((s) => (s.id === id ? { ...s, screenshotId } : s)) }));
  if (oldShot) await db.deleteShot(oldShot).catch(() => undefined);
}

export async function handlePanel(msg: PanelToSw): Promise<unknown> {
  switch (msg.type) {
    case 'REC_STATUS':
      return getState();

    case 'REC_START': {
      const existing = await getState();
      if (existing) return { error: 'A recording is already running. Stop it first.' };
      const tab = await chrome.tabs.get(msg.tabId);
      if (!tab.url || !/^https?:/.test(tab.url)) return { error: 'Open the website you want to record in a normal tab first.' };
      const now = Date.now();
      const draft: Draft = {
        id: uid('d'),
        projectId: msg.projectId,
        page: msg.page,
        feature: msg.feature,
        mode: msg.mode,
        title: '',
        status: 'recording',
        startUrl: tab.url,
        tabId: msg.tabId,
        steps: [],
        createdAt: now,
        updatedAt: now,
      };
      await db.putDraft(draft);
      try {
        await inject(msg.tabId);
      } catch (e) {
        await db.deleteDraft(draft.id);
        return { error: `Can't record this tab: ${(e as Error).message}. Allow site access on Home first.` };
      }
      const st: RecState = { draftId: draft.id, tabId: msg.tabId, windowId: tab.windowId, projectId: msg.projectId, checkMode: false, startedAt: now, screenshots: msg.screenshots };
      await setState(st);
      await enablePanel(msg.tabId).catch(() => undefined); // the recorded tab keeps the panel when it comes to the front
      await chrome.tabs.update(msg.tabId, { active: true });
      await addStep(st, { type: 'navigate', url: tab.url }, true);
      // Facts of the start page (its "ready" message can arrive before the session is stored).
      const facts = (await toTab(msg.tabId, { type: 'REC_FACTS' })) as PageFacts | undefined;
      if (facts?.url) await updateDraft(draft.id, (d) => ({ ...d, pageFacts: [facts] }));
      return { draftId: draft.id };
    }

    case 'REC_STOP': {
      const st = await getState();
      if (!st) return null;
      // Stop first, tell the page after: anything that happens once the tester pressed Stop (a navigation, a late
      // click) must not become a step. (Seen on a busy PC: "Open /" recorded after Stop.)
      await setState(null);
      await updateDraft(st.draftId, (d) => ({ ...d, status: 'review' }));
      await toTab(st.tabId, { type: 'REC_STOP' });
      return { draftId: st.draftId };
    }

    case 'REC_CHECK_MODE': {
      const st = await getState();
      if (!st) return null;
      await toTab(st.tabId, { type: 'REC_CHECK_MODE', on: msg.on });
      await setState({ ...st, checkMode: msg.on });
      return null;
    }

    case 'REC_SHOT': {
      // The tester asked for a screenshot of this moment (button in the panel).
      const st = await getState();
      if (!st) return null;
      const tab = await chrome.tabs.get(st.tabId);
      await addStep(st, { type: 'shot', url: tab.url ?? '' }, true);
      return null;
    }
    case 'REC_MANUAL': {
      const st = await getState();
      if (!st) return null;
      const tab = await chrome.tabs.get(st.tabId);
      await addStep(st, { type: 'manual', url: tab.url ?? '', instruction: msg.instruction }, true);
      return null;
    }

    case 'REC_NOTE': {
      const st = await getState();
      if (!st) return null;
      // Keep the full narration (transcript) and also attach it to the latest step.
      // Spoken notes say when the tester started speaking: the note goes on the step on screen at that moment.
      const spokenAt = typeof msg.spokenAt === 'number' && msg.spokenAt >= st.startedAt && msg.spokenAt <= Date.now() ? msg.spokenAt : undefined;
      await updateDraft(st.draftId, (d) => {
        const steps = renumber(attachNote(d.steps, msg.note, Date.now(), spokenAt));
        const on = spokenAt === undefined ? steps.at(-1) : [...steps].reverse().find((s) => s.ts <= spokenAt) ?? steps[0];
        return { ...d, steps, transcript: [...(d.transcript ?? []), { atMs: (spokenAt ?? Date.now()) - st.startedAt, text: msg.note.trim(), stepIdx: on?.idx }] };
      });
      return null;
    }
  }
}

export async function handleContent(msg: ContentToSw, sender: chrome.runtime.MessageSender): Promise<unknown> {
  const st = await getState();
  if (!st || sender.tab?.id !== st.tabId || sender.id !== chrome.runtime.id) return null; // only the recorded tab counts
  switch (msg.type) {
    case 'REC_EVENT':
      await addStep(st, msg.step, true, true); // the recorder covered the secret fields before sending
      return { ok: true };
    case 'REC_READY': {
      if (st.checkMode) await toTab(st.tabId, { type: 'REC_CHECK_MODE', on: true });
      // A click or Enter opened a new page: record where it landed (with a screenshot), so the
      // document reads "Click 'Adults gifts' → Lands on category page 'ADULTS GIFTS'".
      // Keep the page facts (one entry per URL, latest wins) for the AI.
      if (msg.page?.facts) {
        const facts = msg.page.facts;
        await updateDraft(st.draftId, (dd) => ({ ...dd, pageFacts: [...(dd.pageFacts ?? []).filter((p) => p.url !== facts.url), facts].slice(-40) }));
      }
      await recordLanded(st, msg.url, msg.page);
      return null;
    }
    case 'REC_CHECK_EXIT':
      await setState({ ...st, checkMode: false });
      return null;
  }
}

/** A click or Enter that opened another page: "Lands on <kind> page '<heading>'" (with a screenshot). */
async function recordLanded(st: RecState, url: string, page?: { kind?: string; heading?: string }): Promise<void> {
  const d = await db.getDraft(st.draftId);
  const last = d?.steps.filter((x) => x.type !== 'note').at(-1);
  const strip = (u: string): string => u.split('#')[0];
  if (last && ['click', 'press'].includes(last.type) && strip(url) !== strip(last.url)) {
    await addStep(st, { type: 'landed', url, value: page?.heading || undefined, pageKind: page?.kind as Step['pageKind'] }, true);
  }
}

/** Keep recording across page loads: re-inject after each top-level navigation. */
export function watchNavigation(): void {
  // Phase 2.10: single-page sites change the address without loading a page (React / Vue / Angular shops):
  // record where the click landed there too, once the new view has drawn.
  chrome.webNavigation.onHistoryStateUpdated.addListener(async (d) => {
    if (d.frameId !== 0) return;
    const st = await getState();
    if (!st || d.tabId !== st.tabId) return;
    await new Promise((r) => setTimeout(r, 700));
    const facts = (await toTab(st.tabId, { type: 'REC_FACTS' })) as PageFacts | undefined;
    if (facts) await updateDraft(st.draftId, (dd) => ({ ...dd, pageFacts: [...(dd.pageFacts ?? []).filter((p) => p.url !== facts.url), facts].slice(-40) }));
    const now = await getState();
    if (now && now.tabId === d.tabId) await recordLanded(now, d.url, facts ? { kind: facts.kind, heading: facts.heading } : undefined);
  });

  // Come back as soon as the new page starts, not after its full load: a shop page can take seconds to load its
  // images, and a click in that time was lost. DOMContentLoaded and the full load inject again as fallbacks (the
  // recorder ignores a second injection into the same page); only the last one reports a failure.
  const reinject = async (d: { frameId: number; tabId: number }, when: 'start' | 'parsed' | 'loaded'): Promise<void> => {
    if (d.frameId !== 0) return;
    const st = await getState();
    if (!st || d.tabId !== st.tabId) return;
    try {
      await inject(d.tabId, when === 'start');
    } catch (e) {
      if (when === 'loaded') broadcast({ type: 'REC_ERROR', message: `Recording paused on this page: ${(e as Error).message}` });
    }
  };
  chrome.webNavigation.onCommitted.addListener((d) => void reinject(d, 'start'));
  chrome.webNavigation.onDOMContentLoaded.addListener((d) => void reinject(d, 'parsed'));
  chrome.webNavigation.onCompleted.addListener((d) => void reinject(d, 'loaded'));

  // Address-bar navigations are real steps ("Open /cart"); link clicks are already recorded as clicks.
  chrome.webNavigation.onCommitted.addListener(async (d) => {
    if (d.frameId !== 0) return;
    const st = await getState();
    if (!st || d.tabId !== st.tabId) return;
    if (d.transitionType === 'typed' || d.transitionType === 'auto_bookmark' || d.transitionQualifiers.includes('from_address_bar')) {
      await addStep(st, { type: 'navigate', url: d.url }, false);
    }
  });

  chrome.tabs.onRemoved.addListener(async (tabId) => {
    const st = await getState();
    if (st && st.tabId === tabId) {
      await updateDraft(st.draftId, (d) => ({ ...d, status: 'review' }));
      await setState(null);
      broadcast({ type: 'REC_ERROR', message: 'The recorded tab was closed. The recording was stopped and saved as a draft.' });
    }
  });
}

/** Alt+C from anywhere: toggle check mode on the recorded tab. */
export async function toggleCheckFromCommand(): Promise<void> {
  const st = await getState();
  if (st) await handlePanel({ type: 'REC_CHECK_MODE', on: !st.checkMode });
}
