/**
 * The side panel lives on its own tabs, not on every tab (like a tab-scoped assistant):
 *   - pressing the QA Forge button opens the panel on THAT tab and puts it in a purple "QA Forge" tab group;
 *   - a tab opened from one of those tabs (a link in a new tab, right-click → open in new tab, or QA Forge
 *     opening the site) joins the group and shows the panel too; a blank new tab (Ctrl+T) does not;
 *   - a tab dragged into the group shows it; dragged out, it doesn't;
 *   - every other tab never shows it, so switching tabs doesn't open QA Forge everywhere.
 * Which tabs and groups are QA Forge's is kept in session storage (the worker restarts often). Changes run one at a
 * time: a group event fired while a tab is being grouped must not undo it.
 */
const PATH = 'sidepanel.html';
const KEY = 'qaf.panelTabs';
const GROUP_TITLE = 'QA Forge';

interface PanelState {
  tabs: number[];
  groups: number[];
}

let queue: Promise<unknown> = Promise.resolve();
/** One change at a time (load → change → save), in the order they came. */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

async function load(): Promise<PanelState> {
  const v = (await chrome.storage.session.get(KEY))[KEY] as PanelState | undefined;
  return { tabs: v?.tabs ?? [], groups: v?.groups ?? [] };
}

async function save(s: PanelState): Promise<void> {
  await chrome.storage.session.set({ [KEY]: { tabs: [...new Set(s.tabs)], groups: [...new Set(s.groups)] } });
}

export async function isPanelTab(tabId: number): Promise<boolean> {
  return (await load()).tabs.includes(tabId);
}

/** A QA Forge group in this window: the one of `near` if it has one, else any of ours there. */
async function groupFor(s: PanelState, windowId: number, near?: number): Promise<number> {
  const ref = near !== undefined ? await chrome.tabs.get(near).catch(() => null) : null;
  if (ref && ref.windowId === windowId && s.groups.includes(ref.groupId)) return ref.groupId;
  for (const g of s.groups) {
    const info = await chrome.tabGroups.get(g).catch(() => null);
    if (info && info.windowId === windowId) return g;
  }
  return -1;
}

async function enable(tabId: number, near?: number): Promise<void> {
  await chrome.sidePanel.setOptions({ tabId, path: PATH, enabled: true });
  const s = await load();
  s.tabs.push(tabId);
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab.groupId === -1) {
      // a tab already in the tester's own group stays there
      const g0 = await groupFor(s, tab.windowId, near);
      if (g0 !== -1) await chrome.tabs.group({ tabIds: [tabId], groupId: g0 });
      else {
        const g = await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId: tab.windowId } });
        s.groups.push(g);
        await save(s); // before the title change: the group event for this tab must see the group as ours
        await chrome.tabGroups.update(g, { title: GROUP_TITLE, color: 'purple' });
      }
    }
  } catch {
    // grouping is a convenience: the panel still works without it (e.g. a tab in a window being closed)
  }
  await save(s);
}

async function disable(tabId: number): Promise<void> {
  await chrome.sidePanel.setOptions({ tabId, enabled: false }).catch(() => undefined);
  const s = await load();
  await save({ ...s, tabs: s.tabs.filter((t) => t !== tabId) });
}

/** Show the panel on `tabId` and put it in a QA Forge group (the group of `near`, a panel tab, when it has one). */
export function enablePanel(tabId: number, near?: number): Promise<void> {
  return serial(() => enable(tabId, near));
}

export function disablePanel(tabId: number): Promise<void> {
  return serial(() => disable(tabId));
}

const BLANK = /^(chrome:\/\/newtab|chrome:\/\/new-tab-page|about:blank|edge:\/\/newtab)/;

/** A new tab opened from a panel tab joins it; a blank new tab (Ctrl+T, the + button) never does. */
export function onTabCreated(tab: chrome.tabs.Tab): Promise<void> {
  return serial(async () => {
    if (tab.id === undefined || tab.openerTabId === undefined) return;
    const url = tab.pendingUrl || tab.url || '';
    if (!url || BLANK.test(url)) return;
    if ((await load()).tabs.includes(tab.openerTabId)) await enable(tab.id, tab.openerTabId);
  });
}

/** A tab dragged into a QA Forge group shows the panel; moved into another group (or out of ours), it doesn't. */
export function onTabGroupChanged(tabId: number, groupId: number): Promise<void> {
  return serial(async () => {
    const s = await load();
    const ours = s.groups.includes(groupId);
    const has = s.tabs.includes(tabId);
    if (ours && !has) await enable(tabId);
    else if (!ours && has) {
      if (groupId !== -1) return disable(tabId); // moved into someone else's group
      // ungrouped: hide the panel only when it was dragged out of a group of ours that still exists
      const left = await Promise.all(s.groups.map((g) => chrome.tabGroups.get(g).then(() => true, () => false)));
      if (left.some(Boolean)) await disable(tabId);
    }
  });
}

export function onTabRemoved(tabId: number): Promise<void> {
  return serial(async () => {
    const s = await load();
    if (s.tabs.includes(tabId)) await save({ ...s, tabs: s.tabs.filter((t) => t !== tabId) });
  });
}

export function onGroupRemoved(groupId: number): Promise<void> {
  return serial(async () => {
    const s = await load();
    if (s.groups.includes(groupId)) await save({ ...s, groups: s.groups.filter((g) => g !== groupId) });
  });
}

/** Wire it up. Runs every time the worker starts. */
export function initPanelTabs(): void {
  // No panel by default; the toolbar button opens it on the current tab only.
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => undefined);
  chrome.sidePanel.setOptions({ enabled: false }).catch(() => undefined);
  chrome.action.onClicked.addListener((tab) => {
    if (tab.id === undefined) return;
    // open() must run right away, in the click (Chrome refuses it a few seconds later)
    void chrome.sidePanel.setOptions({ tabId: tab.id, path: PATH, enabled: true });
    chrome.sidePanel.open({ tabId: tab.id }).catch((e: unknown) => console.error('[QA Forge] open panel', e));
    void enablePanel(tab.id);
  });
  chrome.tabs.onCreated.addListener((t) => void onTabCreated(t));
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (change.groupId !== undefined) void onTabGroupChanged(id, change.groupId);
  });
  chrome.tabs.onRemoved.addListener((id) => void onTabRemoved(id));
  chrome.tabGroups.onRemoved.addListener((g) => void onGroupRemoved(g.id));
}
