import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { GitHubClient, GitHubError, type GhUser } from '../core/github';
import { loadProjectData } from '../core/project';
import type { Project, ProjectData } from '../core/types';
import type { RecState, SwToPanel } from '../shared/messages';
import { DEFAULT_SETTINGS, storage, type Settings } from '../shared/storage';

export type Screen = 'connect' | 'projects' | 'home' | 'library' | 'settings' | 'record' | 'review' | 'run' | 'setup';

interface AppState {
  ready: boolean;
  screen: Screen;
  go: (s: Screen) => void;
  /** Open Run with these test cases selected (from "Run these" buttons). */
  pendingRun: import('../core/runs').Selection | null;
  runCases: (sel: import('../core/runs').Selection | null) => void;
  user: GhUser | null;
  gh: GitHubClient | null;
  /** Signed in to GitHub OR using local-only mode. */
  inApp: boolean;
  signIn: (token: string, remember: boolean) => Promise<void>;
  signOut: () => Promise<void>;
  useLocalOnly: () => Promise<void>;
  settings: Settings;
  saveSettings: (s: Settings) => Promise<void>;
  projects: Project[];
  active: Project | null;
  data: ProjectData | null;
  loading: boolean;
  error: string | null;
  selectProject: (id: string) => Promise<void>;
  addProject: (p: Project) => Promise<void>;
  /** Save a changed project (e.g. a new main website address) without switching screens. */
  updateProject: (p: Project) => Promise<void>;
  removeProject: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
  rec: RecState | null;
  reviewDraftId: string | null;
  openReview: (draftId: string) => void;
  recError: string | null;
  clearRecError: () => void;
}

const Ctx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside provider');
  return v;
}

const describe = (e: unknown): string =>
  e instanceof GitHubError && e.code === 'GH_AUTH' ? 'GitHub sign-in expired. Reconnect in Settings.' : (e as Error).message;

const hasRuntime = typeof chrome !== 'undefined' && !!chrome.runtime?.id;

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [screen, setScreen] = useState<Screen>('connect');
  const [pendingRun, setPendingRun] = useState<import('../core/runs').Selection | null>(null);
  const [user, setUser] = useState<GhUser | null>(null);
  const [gh, setGh] = useState<GitHubClient | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeId, setActiveId] = useState<string | undefined>();
  const [data, setData] = useState<ProjectData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rec, setRec] = useState<RecState | null>(null);
  const [reviewDraftId, setReviewDraftId] = useState<string | null>(null);
  const [recError, setRecError] = useState<string | null>(null);

  const active = useMemo(() => projects.find((p) => p.id === activeId) ?? null, [projects, activeId]);

  const load = useCallback(async (client: GitHubClient | null, p: Project) => {
    if (p.local || !client) {
      setData(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const d = await loadProjectData(client, p.owner, p.repo, p.defaultBranch);
      setData(d);
      await storage.setCache(p.id, d);
    } catch (e) {
      setError(describe(e));
    } finally {
      setLoading(false);
    }
  }, []);

  // Recording state from the service worker (it owns the session).
  useEffect(() => {
    if (!hasRuntime) return;
    void chrome.runtime.sendMessage({ type: 'REC_STATUS' }).then((s: RecState | null) => setRec(s ?? null)).catch(() => undefined);
    const onMsg = (m: SwToPanel): void => {
      if (m.type === 'REC_STATE') setRec(m.state);
      if (m.type === 'REC_ERROR') setRecError(m.message);
    };
    chrome.runtime.onMessage.addListener(onMsg);
    return () => chrome.runtime.onMessage.removeListener(onMsg);
  }, []);

  // Boot
  useEffect(() => {
    (async () => {
      const [token, s, list, act] = await Promise.all([storage.getToken(), storage.getSettings(), storage.getProjects(), storage.getActiveProjectId()]);
      setSettings(s);
      // Tokens saved before "stay signed in" became the default lived only until Chrome closed: keep them now.
      if (token && !s.forgetToken) await storage.setToken(token, true);
      setProjects(list);
      setActiveId(act);
      const p = list.find((x) => x.id === act);
      let client: GitHubClient | null = null;
      if (token) {
        client = new GitHubClient(token);
        try {
          setUser(await client.getUser());
          setGh(client);
        } catch (e) {
          setError(describe(e));
          client = null;
        }
      }
      if (client || s.localOnly) {
        if (p) {
          const cached = p.local ? undefined : await storage.getCache(p.id);
          if (cached) setData(cached);
          // Setup first: a project opens on the Setup screen until it was finished (or skipped) once.
          setScreen((await storage.getSetupSeen(p.id)) ? 'home' : 'setup');
          void load(client, p);
        } else setScreen('projects');
      }
      setReady(true);
    })();
  }, [load]);

  // If a recording is running when the panel opens, show it.
  useEffect(() => {
    if (rec && ready && screen !== 'record') setScreen('record');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec?.draftId, ready]);

  // Each tab has its own panel copy: one opened while a replay runs (on the replayed tab) shows that replay.
  useEffect(() => {
    if (!ready || rec) return;
    void chrome.runtime.sendMessage({ type: 'LIVE_STATUS' }).then((s: { draftId?: string; status?: string; finishedAt?: number } | null) => {
      if (s?.draftId && (s.status === 'running' || s.status === 'paused')) {
        setReviewDraftId(s.draftId);
        setScreen('review');
      }
    }, () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const signIn = useCallback(async (token: string, remember: boolean) => {
    const client = new GitHubClient(token);
    const u = await client.getUser(); // throws on a bad token
    await storage.setToken(token, remember);
    setUser(u);
    setGh(client);
    setError(null);
    setScreen('projects');
  }, []);

  const signOut = useCallback(async () => {
    await storage.clearToken();
    const s = { ...settings, localOnly: false };
    await storage.setSettings(s);
    setSettings(s);
    setUser(null);
    setGh(null);
    setData(null);
    setScreen('connect');
  }, [settings]);

  const useLocalOnly = useCallback(async () => {
    const s = { ...settings, localOnly: true };
    await storage.setSettings(s);
    setSettings(s);
    setScreen('projects');
  }, [settings]);

  const saveSettings = useCallback(async (s: Settings) => {
    await storage.setSettings(s);
    setSettings(s);
  }, []);

  const selectProject = useCallback(
    async (id: string) => {
      const p = projects.find((x) => x.id === id);
      if (!p) return;
      setActiveId(id);
      await storage.setActiveProjectId(id);
      setData(p.local ? null : ((await storage.getCache(id)) ?? null));
      setScreen('home');
      await load(gh, p);
    },
    [projects, gh, load],
  );

  const addProject = useCallback(
    async (p: Project) => {
      await storage.saveProject(p);
      setProjects(await storage.getProjects());
      setActiveId(p.id);
      await storage.setActiveProjectId(p.id);
      setData(null);
      setScreen((await storage.getSetupSeen(p.id)) ? 'home' : 'setup');
      await load(gh, p);
    },
    [gh, load],
  );

  const updateProject = useCallback(async (p: Project) => {
    await storage.saveProject(p);
    setProjects(await storage.getProjects());
  }, []);

  const removeProject = useCallback(
    async (id: string) => {
      await storage.removeProject(id);
      setProjects(await storage.getProjects());
      if (activeId === id) {
        setActiveId(undefined);
        await storage.setActiveProjectId(undefined);
        setData(null);
      }
    },
    [activeId],
  );

  const refresh = useCallback(async () => {
    if (active) await load(gh, active);
  }, [gh, active, load]);

  const openReview = useCallback((draftId: string) => {
    setReviewDraftId(draftId);
    setScreen('review');
  }, []);

  const value: AppState = {
    ready,
    screen,
    go: setScreen,
    pendingRun,
    runCases: (sel) => {
      setPendingRun(sel);
      if (sel) setScreen('run');
    },
    user,
    gh,
    inApp: !!user || settings.localOnly,
    signIn,
    signOut,
    useLocalOnly,
    settings,
    saveSettings,
    projects,
    active,
    data,
    loading,
    error,
    selectProject,
    addProject,
    updateProject,
    removeProject,
    refresh,
    rec,
    reviewDraftId,
    openReview,
    recError,
    clearRecError: () => setRecError(null),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
