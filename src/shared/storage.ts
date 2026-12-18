import type { ProviderId } from '../ai/providers';
import type { Project, ProjectData } from '../core/types';

/** AI coding agents the runner can drive (runner/agents.mjs AGENT_CLIS). */
export type AgentCli = 'claude' | 'codex';

/**
 * Where things live:
 *  - token: chrome.storage.session (cleared when Chrome closes), or local when "remember me" is on
 *  - projects, settings, cache: chrome.storage.local
 * Falls back to an in-memory map when chrome.storage is missing (plain browser preview / tests).
 */

const mem = new Map<string, unknown>();
const hasChrome = typeof chrome !== 'undefined' && !!chrome.storage?.local;

// Phase 1.8: "session" data (the token of a tester who chose to be signed out when Chrome closes) is never written
// to disk: without chrome.storage.session it stays in memory only, instead of silently going to local storage.
const noSession = (area: 'local' | 'session'): boolean => area === 'session' && !chrome.storage.session;

async function get<T>(area: 'local' | 'session', key: string): Promise<T | undefined> {
  if (!hasChrome || noSession(area)) return mem.get(`${area}:${key}`) as T | undefined;
  const store = area === 'session' && chrome.storage.session ? chrome.storage.session : chrome.storage.local;
  return (await store.get(key))[key] as T | undefined;
}

async function set(area: 'local' | 'session', key: string, value: unknown): Promise<void> {
  if (!hasChrome || noSession(area)) {
    mem.set(`${area}:${key}`, value);
    return;
  }
  const store = area === 'session' && chrome.storage.session ? chrome.storage.session : chrome.storage.local;
  await store.set({ [key]: value });
}

async function remove(area: 'local' | 'session', key: string): Promise<void> {
  if (!hasChrome || noSession(area)) {
    mem.delete(`${area}:${key}`);
    return;
  }
  const store = area === 'session' && chrome.storage.session ? chrome.storage.session : chrome.storage.local;
  await store.remove(key);
}

export interface Settings {
  oauthClientId: string;
  /** Old setting ("stay signed in", off by default: testers had to sign in again after every Chrome restart). Ignored. */
  rememberToken?: boolean;
  /** Sign out when Chrome closes (for a shared computer). Off: the tester stays signed in on their own PC. */
  forgetToken?: boolean;
  /** Use QA Forge without GitHub (record + document only). */
  localOnly: boolean;
}

export const DEFAULT_SETTINGS: Settings = { oauthClientId: '', forgetToken: false, localOnly: false };

export const storage = {
  async getToken(): Promise<string | undefined> {
    return (await get<string>('session', 'ghToken')) ?? (await get<string>('local', 'ghToken'));
  },
  async setToken(token: string, remember: boolean): Promise<void> {
    await set('session', 'ghToken', token);
    if (remember) await set('local', 'ghToken', token);
    else await remove('local', 'ghToken');
  },
  async clearToken(): Promise<void> {
    await remove('session', 'ghToken');
    await remove('local', 'ghToken');
  },

  /** The kit version last brought into this project (see core/kit.ts), so it is checked once per version. */
  async getKitVersion(projectId: string): Promise<number | undefined> {
    return (await get<Record<string, number>>('local', 'kitVersions'))?.[projectId];
  },
  async setKitVersion(projectId: string, version: number): Promise<void> {
    const all = (await get<Record<string, number>>('local', 'kitVersions')) ?? {};
    await set('local', 'kitVersions', { ...all, [projectId]: version });
  },

  async getSettings(): Promise<Settings> {
    return { ...DEFAULT_SETTINGS, ...((await get<Settings>('local', 'settings')) ?? {}) };
  },
  async setSettings(s: Settings): Promise<void> {
    await set('local', 'settings', s);
  },

  async getProjects(): Promise<Project[]> {
    return (await get<Project[]>('local', 'projects')) ?? [];
  },
  async saveProject(p: Project): Promise<void> {
    const list = (await this.getProjects()).filter((x) => x.id !== p.id);
    await set('local', 'projects', [...list, p]);
  },
  async removeProject(id: string): Promise<void> {
    await set('local', 'projects', (await this.getProjects()).filter((x) => x.id !== id));
    await remove('local', `cache:${id}`);
  },

  async getActiveProjectId(): Promise<string | undefined> {
    return get<string>('local', 'activeProject');
  },
  async setActiveProjectId(id: string | undefined): Promise<void> {
    if (id) await set('local', 'activeProject', id);
    else await remove('local', 'activeProject');
  },

  /** AI provider settings. The key lives in session storage, or local storage when "remember" is on. */
  async getAi(): Promise<{ provider: ProviderId; model: string; key: string; remember: boolean; allowImages: boolean; saveFeatureDocs: boolean } | null> {
    const cfg = await get<{ provider: ProviderId; model: string; remember: boolean; allowImages?: boolean; saveFeatureDocs?: boolean }>('local', 'aiCfg');
    if (!cfg) return null;
    const key = (await get<string>('session', 'aiKey')) ?? (await get<string>('local', 'aiKey')) ?? '';
    return { allowImages: false, saveFeatureDocs: true, ...cfg, key };
  },
  async setAi(cfg: { provider: ProviderId; model: string; key: string; remember: boolean; allowImages?: boolean; saveFeatureDocs?: boolean }): Promise<void> {
    const { key, ...rest } = cfg;
    await set('local', 'aiCfg', rest);
    await set('session', 'aiKey', key);
    if (cfg.remember) await set('local', 'aiKey', key);
    else await remove('local', 'aiKey');
  },
  async patchAi(p: Partial<{ allowImages: boolean; saveFeatureDocs: boolean }>): Promise<void> {
    const cfg = await get<Record<string, unknown>>('local', 'aiCfg');
    if (cfg) await set('local', 'aiCfg', { ...cfg, ...p });
  },
  async clearAi(): Promise<void> {
    await remove('local', 'aiCfg');
    await remove('local', 'aiKey');
    await remove('session', 'aiKey');
  },

  /** Folder on this PC where the project repo is cloned (for Local runs). */
  async getLocalPath(projectId: string): Promise<string> {
    return (await get<Record<string, string>>('local', 'localPaths'))?.[projectId] ?? '';
  },
  async setLocalPath(projectId: string, p: string): Promise<void> {
    const all = (await get<Record<string, string>>('local', 'localPaths')) ?? {};
    await set('local', 'localPaths', { ...all, [projectId]: p });
  },

  /** Which AI answers: 'auto' (default) = Claude Code / Codex subscription on this PC first, API key as fallback. */
  async getAiMode(): Promise<'auto' | 'fixed'> {
    return (await get<string>('local', 'aiMode')) === 'fixed' ? 'fixed' : 'auto';
  },
  async setAiMode(m: 'auto' | 'fixed'): Promise<void> {
    await set('local', 'aiMode', m);
  },
  /** The subscription program on this PC the tester tested/picked (kept apart from the API key, which stays the fallback). */
  async getAiLocal(): Promise<{ provider: ProviderId; model: string } | null> {
    return (await get<{ provider: ProviderId; model: string }>('local', 'aiLocal')) ?? null;
  },
  async setAiLocal(v: { provider: ProviderId; model: string }): Promise<void> {
    await set('local', 'aiLocal', v);
  },

  /** The AI coding agent that runs the Playwright healer / planner / generator on this PC (tester's choice). */
  async getAgentCli(): Promise<AgentCli | ''> {
    const v = await get<string>('local', 'agentCli');
    return v === 'claude' || v === 'codex' ? v : '';
  },
  async setAgentCli(cli: AgentCli): Promise<void> {
    await set('local', 'agentCli', cli);
  },

  /** The Setup screen was finished (or skipped) for this project: open Home, not Setup, next time. */
  async getSetupSeen(projectId: string): Promise<boolean> {
    return !!(await get<Record<string, boolean>>('local', 'setupSeen'))?.[projectId];
  },
  async setSetupSeen(projectId: string): Promise<void> {
    const all = (await get<Record<string, boolean>>('local', 'setupSeen')) ?? {};
    await set('local', 'setupSeen', { ...all, [projectId]: true });
  },

  async getCache(id: string): Promise<ProjectData | undefined> {
    return get<ProjectData>('local', `cache:${id}`);
  },
  async setCache(id: string, data: ProjectData): Promise<void> {
    await set('local', `cache:${id}`, data);
  },
};

/** Ask Chrome for access to the project's website (per-project, never at install). */
export async function requestSiteAccess(baseUrl: string): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions) return false;
  const origin = originPattern(baseUrl);
  if (!origin) return false;
  if (await chrome.permissions.contains({ origins: [origin] })) return true;
  return chrome.permissions.request({ origins: [origin] });
}

export async function hasSiteAccess(baseUrl: string): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions) return false;
  const origin = originPattern(baseUrl);
  return origin ? chrome.permissions.contains({ origins: [origin] }) : false;
}

export function originPattern(baseUrl: string): string | null {
  try {
    const u = new URL(baseUrl);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) return null;
    return `${u.protocol}//${u.hostname}/*`;
  } catch {
    return null;
  }
}
