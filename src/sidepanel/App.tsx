import { ChevronDown, CircleDot, House, LibraryBig, Play, Settings as Cog, type LucideIcon } from 'lucide-react';
import { AppProvider, useApp, type Screen } from './state';
import { ConnectScreen } from './screens/Connect';
import { ProjectsScreen } from './screens/Projects';
import { HomeScreen } from './screens/Home';
import { LibraryScreen } from './screens/Library';
import { SettingsScreen } from './screens/Settings';
import { RecordScreen } from './screens/Record';
import { ReviewScreen } from './screens/Review';
import { RunScreen } from './screens/Run';
import { SetupScreen } from './screens/Setup';

export function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}

const NAV: { key: Screen; icon: LucideIcon; label: string; soon?: string; needsRepo?: boolean }[] = [
  { key: 'home', icon: House, label: 'Home' },
  { key: 'record', icon: CircleDot, label: 'Record' },
  { key: 'library', icon: LibraryBig, label: 'Library', needsRepo: true },
  { key: 'run', icon: Play, label: 'Run', needsRepo: true },
  { key: 'settings', icon: Cog, label: 'Settings' },
];

function Shell() {
  const app = useApp();
  if (!app.ready) {
    return (
      <div className="app">
        <div className="body muted"><span className="spin" /> Loading…</div>
      </div>
    );
  }

  const s = app.screen;
  const body = !app.inApp ? (
    <ConnectScreen />
  ) : s === 'settings' ? (
    <SettingsScreen />
  ) : s === 'projects' || !app.active ? (
    <ProjectsScreen />
  ) : s === 'setup' ? (
    <SetupScreen />
  ) : s === 'library' ? (
    <LibraryScreen />
  ) : s === 'record' ? (
    <RecordScreen />
  ) : s === 'review' ? (
    <ReviewScreen />
  ) : s === 'run' && !app.active.local && app.data ? (
    <RunScreen />
  ) : (
    <HomeScreen />
  );

  return (
    <div className="app">
      <header className="head">
        <div className="logo" aria-hidden>QF</div>
        <span className="title">QA Forge</span>
        {app.rec && <span className="pill bad" title="Recording in progress">● REC</span>}
        {app.inApp && (
          <button className="btn sm proj" onClick={() => app.go('projects')} title="Switch project" disabled={!!app.rec}>
            {app.active ? app.active.name : 'Choose project'} <ChevronDown size={14} aria-hidden />
          </button>
        )}
      </header>
      <main className="body">{body}</main>
      {app.inApp && (
        <nav className="nav" aria-label="Main">
          {NAV.map((n) => {
            const blocked = !!n.soon || (!app.active && n.key !== 'settings') || (n.needsRepo && !!app.active?.local);
            return (
              <button
                key={n.key}
                title={n.soon ?? (n.needsRepo && app.active?.local ? 'Needs a GitHub project' : n.label)}
                disabled={blocked}
                aria-current={s === n.key || (n.key === 'record' && s === 'review') ? 'page' : undefined}
                onClick={() => app.go(n.key as Screen)}
              >
                <n.icon size={19} strokeWidth={s === n.key ? 2.4 : 2} aria-hidden />
                {n.label}
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
