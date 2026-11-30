import { AppProvider, useApp, type Screen } from './state';
import { ConnectScreen } from './screens/Connect';
import { ProjectsScreen } from './screens/Projects';
import { HomeScreen } from './screens/Home';
import { LibraryScreen } from './screens/Library';
import { SettingsScreen } from './screens/Settings';

export function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}

const NAV: { key: Screen | 'record' | 'run'; icon: string; label: string; soon?: string }[] = [
  { key: 'home', icon: '⌂', label: 'Home' },
  { key: 'record', icon: '●', label: 'Record', soon: 'Recording arrives in M3' },
  { key: 'library', icon: '☰', label: 'Library' },
  { key: 'run', icon: '▶', label: 'Run', soon: 'Running arrives in M5' },
  { key: 'settings', icon: '⚙', label: 'Settings' },
];

function Shell() {
  const app = useApp();
  if (!app.ready) {
    return (
      <div className="app">
        <div className="body muted">
          <span className="spin" /> Loading…
        </div>
      </div>
    );
  }

  const signedIn = !!app.user;
  const body = !signedIn ? (
    <ConnectScreen />
  ) : app.screen === 'projects' || !app.active ? (
    app.screen === 'settings' ? <SettingsScreen /> : <ProjectsScreen />
  ) : app.screen === 'library' ? (
    <LibraryScreen />
  ) : app.screen === 'settings' ? (
    <SettingsScreen />
  ) : (
    <HomeScreen />
  );

  return (
    <div className="app">
      <header className="head">
        <div className="logo" aria-hidden>QF</div>
        <span className="title">QA Forge</span>
        {signedIn && (
          <button className="btn sm proj" onClick={() => app.go('projects')} title="Switch project">
            {app.active ? app.active.name : 'Choose project'} ▾
          </button>
        )}
      </header>
      <main className="body">{body}</main>
      {signedIn && (
        <nav className="nav" aria-label="Main">
          {NAV.map((n) => (
            <button
              key={n.key}
              title={n.soon ?? n.label}
              disabled={!!n.soon || (!app.active && n.key !== 'settings')}
              aria-current={app.screen === n.key ? 'page' : undefined}
              onClick={() => app.go(n.key as Screen)}
            >
              <i aria-hidden>{n.icon}</i>
              {n.label}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
