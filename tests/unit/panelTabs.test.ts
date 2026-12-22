import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A small stand-in for the Chrome APIs the panel-tab logic uses. */
function fakeChrome() {
  const session: Record<string, unknown> = {};
  const tabs = new Map<number, { id: number; windowId: number; groupId: number }>();
  const groups = new Map<number, { title?: string; color?: string; windowId?: number }>();
  const options = new Map<number, boolean>();
  let nextGroup = 100;
  const api = {
    storage: { session: { get: async (k: string) => ({ [k]: session[k] }), set: async (o: Record<string, unknown>) => Object.assign(session, o) } },
    sidePanel: { setOptions: async (o: { tabId?: number; enabled?: boolean }) => { if (o.tabId !== undefined) options.set(o.tabId, !!o.enabled); } },
    tabs: {
      get: async (id: number) => { const t = tabs.get(id); if (!t) throw new Error('no tab'); return { ...t }; },
      group: async (o: { tabIds: number[]; groupId?: number }) => {
        const g = o.groupId ?? nextGroup++;
        groups.set(g, groups.get(g) ?? { windowId: tabs.get(o.tabIds[0])!.windowId });
        for (const id of o.tabIds) tabs.get(id)!.groupId = g;
        return g;
      },
    },
    tabGroups: {
      update: async (g: number, p: { title?: string; color?: string }) => groups.set(g, { ...groups.get(g), ...p }),
      get: async (g: number) => { if (!groups.has(g)) throw new Error('no group'); return groups.get(g); },
    },
  };
  return { api, tabs, groups, options };
}

let f: ReturnType<typeof fakeChrome>;
beforeEach(() => {
  f = fakeChrome();
  vi.stubGlobal('chrome', f.api);
  vi.resetModules();
});

describe('the side panel stays on QA Forge tabs only', () => {
  it('opens on the clicked tab and puts it in a purple "QA Forge" group', async () => {
    // Arrange
    const { enablePanel } = await import('../../src/sw/panelTabs');
    f.tabs.set(1, { id: 1, windowId: 1, groupId: -1 });
    // Act
    await enablePanel(1);
    // Assert
    expect(f.options.get(1)).toBe(true);
    const g = f.tabs.get(1)!.groupId;
    expect(f.groups.get(g)).toMatchObject({ title: 'QA Forge', color: 'purple' });
  });

  it('a tab opened from a panel tab joins its group and shows the panel; a blank new tab (Ctrl+T) and other tabs do not', async () => {
    // Arrange
    const { enablePanel, onTabCreated } = await import('../../src/sw/panelTabs');
    f.tabs.set(1, { id: 1, windowId: 1, groupId: -1 });
    f.tabs.set(2, { id: 2, windowId: 1, groupId: -1 });
    f.tabs.set(3, { id: 3, windowId: 1, groupId: -1 });
    f.tabs.set(5, { id: 5, windowId: 1, groupId: -1 });
    await enablePanel(1);
    // Act
    await onTabCreated({ id: 2, openerTabId: 1, pendingUrl: 'https://shop.test/product/1' } as chrome.tabs.Tab);
    await onTabCreated({ id: 3, pendingUrl: 'https://other.test/' } as chrome.tabs.Tab);
    await onTabCreated({ id: 5, openerTabId: 1, pendingUrl: 'chrome://newtab/' } as chrome.tabs.Tab);
    // Assert
    expect(f.options.get(2)).toBe(true);
    expect(f.tabs.get(2)!.groupId).toBe(f.tabs.get(1)!.groupId);
    expect(f.options.has(3)).toBe(false);
    expect(f.options.has(5)).toBe(false);
  });

  it('dragging a tab into the group shows the panel; moving it to another group hides it; closed tabs are forgotten', async () => {
    // Arrange
    const { enablePanel, onTabGroupChanged, onTabRemoved, isPanelTab } = await import('../../src/sw/panelTabs');
    f.tabs.set(1, { id: 1, windowId: 1, groupId: -1 });
    f.tabs.set(4, { id: 4, windowId: 1, groupId: -1 });
    await enablePanel(1);
    const ours = f.tabs.get(1)!.groupId;
    // Act
    await onTabGroupChanged(4, ours);
    const shownAfterDrag = f.options.get(4);
    f.groups.set(555, {});
    await onTabGroupChanged(4, 555);
    await onTabRemoved(1);
    // Assert
    expect(shownAfterDrag).toBe(true);
    expect(f.options.get(4)).toBe(false);
    expect(await isPanelTab(1)).toBe(false);
  });

  it('a group event that arrives while the tab is being grouped does not hide the panel just opened', async () => {
    // Arrange: Chrome reports the new group while enablePanel is still grouping the tab
    const { enablePanel, onTabGroupChanged, isPanelTab } = await import('../../src/sw/panelTabs');
    f.tabs.set(1, { id: 1, windowId: 1, groupId: -1 });
    const group = f.api.tabs.group;
    f.api.tabs.group = async (o) => {
      const g = await group(o);
      void onTabGroupChanged(1, g); // fired by Chrome in between
      return g;
    };
    // Act
    await enablePanel(1);
    await onTabGroupChanged(1, f.tabs.get(1)!.groupId); // let the queued event run
    // Assert
    expect(f.options.get(1)).toBe(true);
    expect(await isPanelTab(1)).toBe(true);
  });

  it('a recorded or replayed tab joins the existing QA Forge group of its window, not a new one', async () => {
    // Arrange
    const { enablePanel } = await import('../../src/sw/panelTabs');
    f.tabs.set(1, { id: 1, windowId: 1, groupId: -1 });
    f.tabs.set(6, { id: 6, windowId: 1, groupId: -1 });
    await enablePanel(1);
    // Act: the worker enables the site tab without knowing the panel's tab
    await enablePanel(6);
    // Assert
    expect(f.tabs.get(6)!.groupId).toBe(f.tabs.get(1)!.groupId);
    expect(f.groups.size).toBe(1);
  });
});
