/**
 * Tabs the panel uses. The panel is shown only on QA Forge's own tabs (see src/sw/panelTabs.ts). In Chrome each
 * tab has its own panel, which shows only once it was opened there. So when QA Forge opens or uses a tab (the site
 * to record, the tab to replay in), it opens the panel on that tab too, during the tester's click (Chrome allows
 * sidePanel.open() for a few seconds after a click), and puts the tab in the QA Forge group.
 */
export async function panelTabId(): Promise<number | undefined> {
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  return t?.id;
}

/** Show the panel on `tabId` too (call it from a click handler, before the tab comes to the front). */
export async function showPanelOn(tabId: number | undefined): Promise<void> {
  if (tabId === undefined) return;
  const near = await panelTabId();
  await chrome.sidePanel.setOptions({ tabId, path: 'sidepanel.html', enabled: true }).catch(() => undefined);
  await chrome.sidePanel.open({ tabId }).catch(() => undefined); // refused after the click's time is up: the tab still gets the panel's button
  await chrome.runtime.sendMessage({ type: 'PANEL_ADOPT_TAB', tabId, near }).catch(() => undefined);
}

export async function openTab(url: string, active = true): Promise<chrome.tabs.Tab> {
  const opener = await panelTabId();
  const t = await chrome.tabs.create({ url, active, ...(opener !== undefined ? { openerTabId: opener } : {}) });
  await showPanelOn(t.id);
  return t;
}
