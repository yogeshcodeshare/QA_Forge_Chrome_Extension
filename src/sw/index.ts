/**
 * MV3 service worker: opens the side panel from the toolbar button and owns the
 * recording session (src/sw/recording.ts). Run orchestration (M5/M6) will join later.
 */
import type { ContentToSw, PanelToSw } from '../shared/messages';
import { handleLive, recoverLiveState, type LivePanelMsg } from './live';
import { handleTabRun, recoverInterruptedRuns, type TabRunMsg } from './tabRun';
import { enablePanel, initPanelTabs } from './panelTabs';
import { handleContent, handlePanel, toggleCheckFromCommand, watchNavigation } from './recording';

// The panel opens on the tab where the QA Forge button is pressed (and tabs opened from it), not on every tab.
initPanelTabs();

const PANEL_TYPES = new Set(['REC_START', 'REC_STOP', 'REC_CHECK_MODE', 'REC_MANUAL', 'REC_NOTE', 'REC_SHOT', 'REC_STATUS']);
const CONTENT_TYPES = new Set(['REC_EVENT', 'REC_READY', 'REC_CHECK_EXIT']);
const LIVE_TYPES = new Set(['LIVE_START', 'LIVE_CONTINUE', 'LIVE_SKIP', 'LIVE_STOP', 'LIVE_STATUS']);
const TAB_RUN_TYPES = new Set(['TAB_RUN_START', 'TAB_RUN_STOP']);

chrome.runtime.onMessage.addListener((msg: { type?: string }, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !msg?.type) return false;
  // Panel messages come from extension pages (no tab, or an extension URL); content messages from a web tab.
  const fromExtensionPage = !sender.tab || sender.url?.startsWith(`chrome-extension://${chrome.runtime.id}/`);
  let work: Promise<unknown> | null = null;
  if (PANEL_TYPES.has(msg.type) && fromExtensionPage) work = handlePanel(msg as PanelToSw);
  else if (LIVE_TYPES.has(msg.type) && fromExtensionPage) work = handleLive(msg as LivePanelMsg);
  else if (TAB_RUN_TYPES.has(msg.type) && fromExtensionPage) work = handleTabRun(msg as TabRunMsg);
  else if (CONTENT_TYPES.has(msg.type) && sender.tab) work = handleContent(msg as ContentToSw, sender);
  // The panel uses a tab (opens the site, replays in a tab it found): that tab shows the panel too.
  if (msg.type === 'PANEL_ADOPT_TAB' && fromExtensionPage) work = enablePanel((msg as { tabId: number }).tabId, (msg as { near?: number }).near).then(() => ({ ok: true }));
  if (!work) return false;
  work.then(reply, (e: unknown) => reply({ error: (e as Error).message }));
  return true; // async reply
});

chrome.commands.onCommand.addListener((cmd) => {
  if (cmd === 'add-check') void toggleCheckFromCommand();
});

watchNavigation();
// Phase 2.8: this file runs again whenever Chrome restarts the background worker
void recoverInterruptedRuns().catch(() => undefined);
void recoverLiveState().catch(() => undefined);
