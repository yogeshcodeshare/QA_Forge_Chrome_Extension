/**
 * MV3 service worker. M2 only wires the toolbar button to the side panel;
 * recording (M3) and run orchestration (M5/M6) will live here.
 */
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((e: unknown) => console.error('[QA Forge] setPanelBehavior', e));
});

chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined);
});
