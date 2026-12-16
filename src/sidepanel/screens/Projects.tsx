import { useEffect, useState } from 'react';
import { parseRepoRef, type GhRepo } from '../../core/github';
import { createProjectRepo, loadProjectData, repoNameFor, TEMPLATE } from '../../core/project';
import type { Project } from '../../core/types';
import { originPattern, requestSiteAccess } from '../../shared/storage';
import { useApp } from '../state';

export function ProjectsScreen() {
  const app = useApp();
  const github = !!app.gh;
  const [mode, setMode] = useState<'none' | 'add' | 'new' | 'local'>(app.projects.length ? 'none' : github ? 'add' : 'local');

  return (
    <div className="stack">
      <div className="row">
        <h2 style={{ margin: 0 }}>Projects</h2>
        {github ? (
          <>
            <button className="btn sm right" onClick={() => setMode(mode === 'add' ? 'none' : 'add')}>+ Add existing</button>
            <button className="btn sm primary" onClick={() => setMode(mode === 'new' ? 'none' : 'new')}>+ New</button>
          </>
        ) : (
          <button className="btn sm primary right" onClick={() => setMode(mode === 'local' ? 'none' : 'local')}>+ New local project</button>
        )}
      </div>
      {!github && <div className="alert info">Local-only mode: projects live in this browser. Connect GitHub in Settings to use repos.</div>}

      {app.projects.length > 0 && (
        <div className="list">
          {app.projects.map((p) => (
            <div key={p.id} className="li click" onClick={() => void app.selectProject(p.id)} role="button" tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && void app.selectProject(p.id)}>
              <div className="t">
                <b>{p.name}</b>
                <small>{p.local ? 'local only' : p.id} · {hostOf(p.baseUrl)}</small>
              </div>
              {app.active?.id === p.id && <span className="pill brand">active</span>}
              <button className="btn sm danger" title="Remove from this list (the repo is not deleted)"
                onClick={(e) => { e.stopPropagation(); if (confirm(`Remove "${p.name}" from QA Forge? The GitHub repo is NOT deleted.`)) void app.removeProject(p.id); }}>
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      {mode === 'add' && <AddExisting />}
      {mode === 'new' && <NewProject />}
      {mode === 'local' && <NewLocalProject />}
      {!app.projects.length && mode === 'none' && <p className="muted">No projects yet. Add an existing project repo or create a new one from the template.</p>}
    </div>
  );
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

function AddExisting() {
  const app = useApp();
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [repos, setRepos] = useState<GhRepo[] | null>(null);
  const [typing, setTyping] = useState(false);

  // The repos this token can use: pick one instead of typing its name.
  useEffect(() => {
    if (!app.gh) return;
    void app.gh.listMyRepos().then((list) => {
      const added = new Set(app.projects.map((p) => p.id));
      const free = list.filter((r) => !added.has(r.full_name));
      setRepos(free);
      if (free.length === 1) setRef(free[0].full_name);
    }).catch(() => setRepos([]));
  }, [app.gh, app.projects]);

  async function add() {
    const r = parseRepoRef(ref);
    if (!r || !app.gh) return setErr('Use owner/repo or a github.com URL.');
    setBusy(true);
    setErr(null);
    try {
      const repo = await app.gh.getRepo(r.owner, r.repo);
      const data = await loadProjectData(app.gh, repo.owner.login, repo.name, repo.default_branch);
      if (!data.manifest) throw new Error('This repo has no qa-forge.project.json. Create it from the QA Forge template first.');
      const p: Project = {
        id: repo.full_name,
        owner: repo.owner.login,
        repo: repo.name,
        name: data.manifest.project.name,
        baseUrl: data.manifest.project.baseUrl,
        defaultBranch: repo.default_branch,
        addedAt: Date.now(),
      };
      // Site access is asked from Home ("Allow site access"): Chrome only shows its
      // prompt directly after a click, and the network calls above lose that gesture.
      await app.addProject(p);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="box stack">
      <b>Add an existing project repo</b>
      {repos === null && <div className="muted"><span className="spin" /> Finding the repos your token can use…</div>}
      {repos && repos.length > 0 && !typing && (
        <div className="list" role="radiogroup" aria-label="Repositories this token can use">
          {repos.map((r) => (
            <label key={r.full_name} className={`li click repo-pick ${ref === r.full_name ? 'picked' : ''}`}>
              <input type="radio" name="repo" checked={ref === r.full_name} onChange={() => setRef(r.full_name)} />
              <div className="t">
                <b>{r.name}</b>
                <small>{r.owner.login} · {r.private ? 'private' : 'public'}</small>
              </div>
            </label>
          ))}
        </div>
      )}
      {repos && repos.length > 1 && (
        <div className="alert warn" role="note">
          This token can use <b>{repos.length} repositories</b>. For safety, create a token for <b>only this project's repo</b> (GitHub → token → Repository access → <i>Only select repositories</i> → pick just that one), then connect again with it.
        </div>
      )}
      {repos && repos.length === 0 && <div className="muted">No repos found for this token. Type the repo below, or give the token access to your project repo.</div>}
      {(typing || (repos !== null && repos.length === 0)) ? (
        <label className="f">
          Repository
          <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. your-username/your-project-tests" spellCheck={false}
            onKeyDown={(e) => e.key === 'Enter' && void add()} />
        </label>
      ) : (
        repos && repos.length > 0 && <button className="linkbtn" onClick={() => setTyping(true)}>Type a repo name instead</button>
      )}
      <button className="btn primary block" disabled={busy || !ref.trim()} onClick={add}>
        {busy ? <span className="spin" /> : 'Add project'}
      </button>
      {err && <div className="alert bad">{err}</div>}
    </div>
  );
}

function NewProject() {
  const app = useApp();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('https://');
  const [homePath, setHomePath] = useState('/');
  const [isPrivate, setPrivate] = useState(false);
  const [tpl, setTpl] = useState('');
  const tplRepo = /^[\w.-]+\/[\w.-]+$/.test(tpl.trim()) ? { owner: tpl.trim().split('/')[0], repo: tpl.trim().split('/')[1] } : TEMPLATE;
  const [repoName, setRepoName] = useState('');
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const finalRepo = repoName.trim() || repoNameFor(name || 'project');
  const urlOk = !!originPattern(url);

  async function create() {
    if (!app.gh || !app.user) return;
    setBusy(true);
    setErr(null);
    try {
      // Ask for site access first: it needs the click that started this action (user gesture).
      setStep('Asking Chrome for access to the website…');
      await requestSiteAccess(url);
      setStep(`Creating ${app.user.login}/${finalRepo} from the template…`);
      const r = await createProjectRepo(app.gh, { owner: app.user.login, name: finalRepo, projectName: name.trim(), baseUrl: url.trim(), homePath, private: isPrivate, template: tplRepo });
      setStep('Loading project…');
      await app.addProject({
        id: `${r.owner}/${r.repo}`,
        owner: r.owner,
        repo: r.repo,
        name: name.trim(),
        baseUrl: url.trim().replace(/\/+$/, ''),
        defaultBranch: r.defaultBranch,
        addedAt: Date.now(),
      });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      setStep('');
    }
  }

  return (
    <div className="box stack">
      <b>New project from the standard template</b>
      <label className="f">Project name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Shop" /></label>
      <label className="f">Website URL<input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://staging.acme.com" spellCheck={false} /></label>
      <label className="f">Home path<input value={homePath} onChange={(e) => setHomePath(e.target.value)} /></label>
      <label className="f">Repository name<input value={repoName} onChange={(e) => setRepoName(e.target.value)} placeholder={finalRepo} spellCheck={false} /></label>
      <div className="seg" role="group" aria-label="Repository visibility">
        <button aria-pressed={!isPrivate} onClick={() => setPrivate(false)}>Public (unlimited free CI)</button>
        <button aria-pressed={isPrivate} onClick={() => setPrivate(true)}>Private (2,000 min/month)</button>
      </div>
      <details>
        <summary className="muted">Template (advanced)</summary>
        <label className="f">Template repository (owner/name), for a team copy of the template<input value={tpl} onChange={(e) => setTpl(e.target.value)} placeholder={`${TEMPLATE.owner}/${TEMPLATE.repo}`} spellCheck={false} aria-label="Template repository" /></label>
      </details>
      <div className="muted">Creates <b>{app.user?.login}/{finalRepo}</b> from {tplRepo.owner}/{tplRepo.repo}, writes qa-forge.project.json and removes examples/.</div>
      <button className="btn primary block" disabled={busy || !name.trim() || !urlOk} onClick={create}>
        {busy ? <><span className="spin" /> {step}</> : 'Create project repo'}
      </button>
      {!urlOk && url.length > 8 && <div className="alert warn">Use an https:// address (http only for localhost).</div>}
      {err && <div className="alert bad">{err}</div>}
    </div>
  );
}

/** Local-only project: no repo, recordings stay in this browser. */
function NewLocalProject() {
  const app = useApp();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('https://');
  const urlOk = !!originPattern(url);

  async function create() {
    // Ask for site access first, while the click still counts as a user gesture.
    await requestSiteAccess(url);
    const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
    await app.addProject({
      id: `local:${slug}-${Date.now().toString(36)}`,
      owner: '',
      repo: '',
      name: name.trim(),
      baseUrl: url.trim().replace(/\/+$/, ''),
      defaultBranch: 'main',
      addedAt: Date.now(),
      local: true,
    });
  }

  return (
    <div className="box stack">
      <b>New local project</b>
      <label className="f">Project name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Shop" /></label>
      <label className="f">Website URL<input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://staging.acme.com" spellCheck={false} /></label>
      <button className="btn primary block" disabled={!name.trim() || !urlOk} onClick={() => void create()}>Create local project</button>
      {!urlOk && url.length > 8 && <div className="alert warn">Use an https:// address (http only for localhost).</div>}
    </div>
  );
}
