import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { GitHubClient, GitHubError, type GhUser } from '../core/github';
import { loadProjectData } from '../core/project';
import type { Project, ProjectData } from '../core/types';
import { storage, type Settings } from '../shared/storage';

export type Screen = 'connect' | 'projects' | 'home' | 'library' | 'settings';

interface AppState {
  ready: boolean;
  screen: Screen;
  go: (s: Screen) => void;
  user: GhUser | null;
  gh: GitHubClient | null;
  signIn: (token: string, remember: boolean) => Promise<void>;
  signOut: () => Promise<void>;
  settings: Settings;
  saveSettings: (s: Settings) => Promise<void>;
  projects: Project[];
  active: Project | null;
  data: ProjectData | null;
  loading: boolean;
  error: string | null;
  selectProject: (id: string) => Promise<void>;
  addProject: (p: Project) => Promise<void>;
  removeProject: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside provider');
  return v;
}

const describe = (e: unknown): string =>
  e instanceof GitHubError && e.code === 'GH_AUTH' ? 'GitHub sign-in expired. Reconnect in Settings.' : (e as Error).message;

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [screen, setScreen] = useState<Screen>('connect');
  const [user, setUser] = useState<GhUser | null>(null);
  const [gh, setGh] = useState<GitHubClient | null>(null);
  const [settings, setSettings] = useState<Settings>({ oauthClientId: '', rememberToken: false });
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeId, setActiveId] = useState<string | undefined>();
  const [data, setData] = useState<ProjectData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const active = useMemo(() => projects.find((p) => p.id === activeId) ?? null, [projects, activeId]);

  const load = useCallback(async (client: GitHubClient, p: Project) => {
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

  // Boot: restore token, settings, projects; show cached data immediately, then refresh.
  useEffect(() => {
    (async () => {
      const [token, s, list, act] = await Promise.all([storage.getToken(), storage.getSettings(), storage.getProjects(), storage.getActiveProjectId()]);
      setSettings(s);
      setProjects(list);
      setActiveId(act);
      if (token) {
        const client = new GitHubClient(token);
        try {
          setUser(await client.getUser());
          setGh(client);
          const p = list.find((x) => x.id === act);
          if (p) {
            const cached = await storage.getCache(p.id);
            if (cached) setData(cached);
            setScreen('home');
            void load(client, p);
          } else setScreen('projects');
        } catch (e) {
          setError(describe(e));
          setScreen('connect');
        }
      }
      setReady(true);
    })();
  }, [load]);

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
    setUser(null);
    setGh(null);
    setData(null);
    setScreen('connect');
  }, []);

  const saveSettings = useCallback(async (s: Settings) => {
    await storage.setSettings(s);
    setSettings(s);
  }, []);

  const selectProject = useCallback(
    async (id: string) => {
      const p = projects.find((x) => x.id === id);
      if (!p || !gh) return;
      setActiveId(id);
      await storage.setActiveProjectId(id);
      setData((await storage.getCache(id)) ?? null);
      setScreen('home');
      await load(gh, p);
    },
    [projects, gh, load],
  );

  const addProject = useCallback(
    async (p: Project) => {
      await storage.saveProject(p);
      const list = await storage.getProjects();
      setProjects(list);
      setActiveId(p.id);
      await storage.setActiveProjectId(p.id);
      setData(null);
      setScreen('home');
      if (gh) await load(gh, p);
    },
    [gh, load],
  );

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
    if (gh && active) await load(gh, active);
  }, [gh, active, load]);

  const value: AppState = {
    ready,
    screen,
    go: setScreen,
    user,
    gh,
    signIn,
    signOut,
    settings,
    saveSettings,
    projects,
    active,
    data,
    loading,
    error,
    selectProject,
    addProject,
    removeProject,
    refresh,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
