import * as fs from 'node:fs';
import nacl from 'tweetnacl';
import * as path from 'node:path';

/**
 * In-memory fake of the GitHub REST endpoints the extension uses.
 * Shared by unit tests (as fetchImpl) and the extension E2E test (via page.route).
 */
export interface FakeRepo {
  full_name: string;
  default_branch: string;
  private: boolean;
  files: Record<string, string>;
  commits: { sha: string; message: string; files: Record<string, string> }[];
  /** Non-default branches: name → commit sha. */
  branches?: Record<string, string>;
  /** Actions secret names (G7). */
  secrets?: string[];
  /** Sealed values QA Forge saved (name → base64 encrypted_value), to open in tests with `secretKey`. */
  sealed?: Record<string, string>;
}

export interface FakeState {
  user: { login: string; name: string; avatar_url: string };
  token: string;
  repos: Record<string, FakeRepo>;
  calls: string[];
  pulls?: { title: string; head: string; base: string; body: string; number: number }[];
  /** Issues share GitHub's numbering with pulls in real life; here they have their own. */
  issues?: { number: number; title: string; body: string; labels: string[]; state: 'open' | 'closed'; comments: string[] }[];
  labels?: string[];
  /** GitHub's checks per commit sha (default: none). */
  checks?: Record<string, { name: string; status: string; conclusion: string | null; html_url: string }[]>;
  dispatches?: { ref: string; inputs: Record<string, string> }[];
  /** G3: repository events ("deployed"). */
  events?: { event_type: string; client_payload: Record<string, string> }[];
  runs?: { id: number; display_title: string; status: string; conclusion: string | null; html_url: string; created_at: string; updated_at: string; head_sha: string; reads: number; event?: string; actor?: { login: string } }[];
  /** Zip returned as the run's "qa-forge-results" artifact. */
  artifactZip?: Uint8Array;
  runConclusion?: 'success' | 'failure';
  /** The repos' Actions public key pair (base64), made on first use. */
  secretKey?: { publicKey: string; secretKey: string };
  /** The token may read secret names but not save secrets (403 on save). */
  secretsReadOnly?: boolean;
}

const b64 = (s: string): string => Buffer.from(s, 'utf8').toString('base64');
/** The template has the project kit (src/core/kit.ts), so projects made from it have nothing to add. */
/** The project kit exactly as QA Forge ships it (a repo with these is up to date: no kit commit or pull request). */
const KIT_DIR = path.resolve(process.cwd(), 'src/kit-runtime');
export const KIT_STUBS: Record<string, string> = Object.fromEntries(
  (JSON.parse(fs.readFileSync(path.join(KIT_DIR, 'kit-files.json'), 'utf8')) as { files: { path: string; copy: string }[] }).files.map((f) => [f.path, fs.readFileSync(path.join(KIT_DIR, f.copy), 'utf8')]),
);
let n = 0;
const sha = (): string => (++n).toString(16).padStart(40, 'a');

export function newState(files: Record<string, string>, opts: Partial<FakeState> = {}): FakeState {
  return {
    user: { login: 'tester', name: 'Test User', avatar_url: 'data:,' },
    token: 'good-token-0123456789abcdef',
    repos: {
      'tester/Lego_QA_Forge': { full_name: 'tester/Lego_QA_Forge', default_branch: 'main', private: false, files: { ...files }, commits: [{ sha: sha(), message: 'init', files: { ...files } }] },
      'yogeshcodeshare/QA_Forge_Std_Template': {
        full_name: 'yogeshcodeshare/QA_Forge_Std_Template',
        default_branch: 'main',
        private: false,
        files: { 'qa-forge.project.json': '{"project":{"name":"My Project","baseUrl":"https://example.com"}}', 'examples/lego-ksa/README.md': '# ex', 'examples/lego-ksa/data.json': '{}', 'suites.json': '{"suites":{"smoke":{"grep":"@smoke"}}}', ...KIT_STUBS },
        commits: [],
      },
    },
    calls: [],
    ...opts,
  };
}

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Returns a fetch-compatible function backed by `state`. */
export function fakeFetch(state: FakeState): typeof fetch {
  // Kept on the state, so two fakes over the same state (a test's own client and the browser's) see each other's commits.
  const store = (state as FakeState & { _git?: { blobs: Map<string, string>; trees: Map<string, Record<string, string>>; snapshots: Map<string, Record<string, string>>; messages: Map<string, string> } });
  store._git ??= { blobs: new Map(), trees: new Map(), snapshots: new Map(), messages: new Map() };
  const { blobs, trees, snapshots, messages } = store._git; // sha → content · tree sha → files · commit sha → files

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    state.calls.push(`${method} ${url.pathname}`);

    const auth = new Headers(init?.headers).get('Authorization');
    if (url.host === 'api.github.com' && auth !== `Bearer ${state.token}`) return json(401, { message: 'Bad credentials' });

    const p = url.pathname;
    if (p === '/user') return json(200, state.user);
    if (p === '/user/repos') {
      return json(200, Object.values(state.repos).map((r) => {
        const [owner, name] = r.full_name.split('/');
        return { full_name: r.full_name, name, owner: { login: owner }, private: r.private, default_branch: r.default_branch, html_url: `https://github.com/${r.full_name}` };
      }));
    }

    const m = p.match(/^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/);
    if (!m) return json(404, { message: 'Not Found' });
    const key = `${m[1]}/${m[2]}`;
    const rest = m[3] ?? '';

    if (rest === '/generate' && method === 'POST') {
      const full = `${body.owner}/${body.name}`;
      if (state.repos[full]) return json(422, { message: 'Name already exists on this account' });
      const tpl = state.repos[key];
      state.repos[full] = { full_name: full, default_branch: 'main', private: body.private, files: { ...tpl.files }, commits: [{ sha: sha(), message: 'Initial commit', files: { ...tpl.files } }] };
      return json(201, { full_name: full, name: body.name, owner: { login: body.owner }, private: body.private, default_branch: 'main', html_url: `https://github.com/${full}` });
    }

    const repo = state.repos[key];
    if (!repo) return json(404, { message: 'Not Found' });

    if (rest === '/actions/secrets/public-key') {
      if (state.secretsReadOnly) return json(403, { message: 'Resource not accessible by personal access token' });
      if (!state.secretKey) {
        const kp = nacl.box.keyPair();
        state.secretKey = { publicKey: Buffer.from(kp.publicKey).toString('base64'), secretKey: Buffer.from(kp.secretKey).toString('base64') };
      }
      return json(200, { key_id: 'kid-1', key: state.secretKey.publicKey });
    }
    const secretPut = rest.match(/^\/actions\/secrets\/([A-Za-z0-9_]+)$/);
    if (secretPut && method === 'PUT') {
      if (state.secretsReadOnly) return json(403, { message: 'Resource not accessible by personal access token' });
      if (body?.key_id !== 'kid-1' || typeof body?.encrypted_value !== 'string') return json(422, { message: 'Bad secret' });
      const name = secretPut[1];
      const isNew = !(repo.secrets ?? []).includes(name);
      repo.secrets = [...new Set([...(repo.secrets ?? []), name])];
      repo.sealed = { ...(repo.sealed ?? {}), [name]: body.encrypted_value };
      state.calls.push(`PUT secret ${name}`);
      return new Response(null, { status: isNew ? 201 : 204 });
    }
    if (rest.startsWith('/actions/secrets')) return json(200, { total_count: (repo.secrets ?? []).length, secrets: (repo.secrets ?? []).map((name) => ({ name })) });
    if (rest === '') return json(200, { full_name: key, name: m[2], owner: { login: m[1] }, private: repo.private, default_branch: repo.default_branch, html_url: `https://github.com/${key}` });
    // An empty repo (made on github.com without files): like GitHub, the Git Data API refuses until a first commit
    if (!repo.commits.length && !Object.keys(repo.files).length && rest.startsWith('/git/')) return json(409, { message: 'Git Repository is empty.' });
    // Contents API: one file, one commit (the only way to start an empty repo)
    const contents = rest.match(/^\/contents\/(.+)$/);
    if (contents && method === 'PUT') {
      const file = decodeURIComponent(contents[1]);
      const files = { ...repo.files, [file]: Buffer.from(String(body.content), 'base64').toString('utf8') };
      repo.commits.push({ sha: sha(), message: String(body.message), files });
      repo.files = files;
      return json(201, { content: { path: file } });
    }
    // ---- git data: every commit keeps its own file snapshot; branches point at commits ----
    const snap = (sha: string): Record<string, string> | undefined => snapshots.get(sha) ?? repo.commits.find((c) => c.sha === sha)?.files;
    const branchHead = (b: string): string | undefined => (b === repo.default_branch ? repo.commits[repo.commits.length - 1]?.sha : repo.branches?.[b]);

    if (rest === '/pulls' && method === 'GET') {
      if (Number(url.searchParams.get('page') ?? 1) > 1) return json(200, []);
      return json(200, (state.pulls ?? []).map((pr) => ({ number: pr.number, title: pr.title, html_url: `https://github.com/${key}/pull/${pr.number}`, head: { ref: pr.head, sha: branchHead(pr.head) ?? '' } })));
    }
    const checkGet = rest.match(/^\/commits\/([^/]+)\/check-runs/);
    if (checkGet && method === 'GET') return json(200, { check_runs: state.checks?.[checkGet[1]] ?? [] });
    const refGet = rest.match(/^\/git\/ref\/heads\/(.+)$/);
    if (refGet && method === 'GET') {
      const h = branchHead(refGet[1]);
      return h ? json(200, { object: { sha: h } }) : json(404, { message: 'Not Found' });
    }
    const matching = rest.match(/^\/git\/matching-refs\/heads\/(.*)$/);
    if (matching && method === 'GET') {
      const pre = decodeURIComponent(matching[1]);
      return json(200, Object.keys(repo.branches ?? {}).filter((b) => b.startsWith(pre)).map((b) => ({ ref: `refs/heads/${b}`, object: { sha: repo.branches![b] } })));
    }
    if (rest === '/git/refs' && method === 'POST') {
      const b = String(body.ref).replace('refs/heads/', '');
      if (branchHead(b)) return json(422, { message: 'Reference already exists' });
      if (!snap(String(body.sha))) return json(422, { message: 'Object does not exist' }); // like GitHub: the commit must exist
      repo.branches = { ...(repo.branches ?? {}), [b]: body.sha };
      return json(201, { ref: body.ref, object: { sha: body.sha } });
    }

    const commitGet = rest.match(/^\/git\/commits\/(\w+)$/);
    if (commitGet && method === 'GET') {
      if (!snap(commitGet[1])) return json(404, { message: 'No commit found for SHA' });
      const treeSha = `tree-${commitGet[1]}`;
      trees.set(treeSha, snap(commitGet[1]) ?? {});
      return json(200, { sha: commitGet[1], tree: { sha: treeSha } });
    }

    const treeGet = rest.match(/^\/git\/trees\/(\w+)$/);
    if (treeGet && method === 'GET') {
      const files = snap(treeGet[1]) ?? repo.files;
      const tree = Object.entries(files).map(([path, content]) => {
        const s = `blob-${Buffer.from(path + '\u0000' + content).toString('hex').slice(0, 60)}-${Buffer.from(path).toString('hex')}`;
        blobs.set(s, content);
        return { path, type: 'blob', sha: s, size: content.length };
      });
      return json(200, { tree, truncated: false });
    }

    const blobGet = rest.match(/^\/git\/blobs\/([\w-]+)$/);
    if (blobGet && method === 'GET') return json(200, { content: b64(blobs.get(blobGet[1]) ?? ''), encoding: 'base64' });

    if (rest === '/git/blobs' && method === 'POST') {
      const s = sha();
      blobs.set(s, body.encoding === 'base64' ? Buffer.from(String(body.content), 'base64').toString('utf8') : body.content);
      return json(201, { sha: s });
    }
    if (rest === '/git/trees' && method === 'POST') {
      const files = { ...(trees.get(body.base_tree) ?? {}) };
      for (const e of body.tree) {
        if (e.sha === null) delete files[e.path];
        else files[e.path] = blobs.get(e.sha) ?? '';
      }
      const s = `tree-${sha()}`;
      trees.set(s, files);
      return json(201, { sha: s });
    }
    if (rest === '/git/commits' && method === 'POST') {
      const s = sha();
      snapshots.set(s, trees.get(body.tree) ?? {});
      messages.set(s, body.message);
      return json(201, { sha: s });
    }
    const refPatch = rest.match(/^\/git\/refs\/heads\/(.+)$/);
    if (refPatch && method === 'PATCH') {
      const b = refPatch[1];
      const files = snapshots.get(body.sha);
      if (!files) return json(422, { message: 'Object does not exist' });
      if (b === repo.default_branch) {
        repo.commits.push({ sha: body.sha, message: messages.get(body.sha) ?? '', files });
        repo.files = { ...files };
      } else if (repo.branches?.[b]) repo.branches[b] = body.sha;
      else return json(422, { message: 'Reference does not exist' });
      return json(200, { object: { sha: body.sha } });
    }
    if (rest === '/dispatches' && method === 'POST') {
      state.events = [...(state.events ?? []), body];
      const id = 9000 + (state.runs?.length ?? 0);
      const now = new Date().toISOString();
      state.runs = [...(state.runs ?? []), { id, display_title: 'Playwright tests (after a deployment)', status: 'queued', conclusion: null, html_url: `https://github.com/${key}/actions/runs/${id}`, created_at: now, updated_at: now, head_sha: 'abc1234', reads: 0, event: 'repository_dispatch', actor: { login: 'tester' } }];
      return new Response(null, { status: 204 });
    }
    // ---- GitHub Actions: dispatch creates a run; each status read advances it one stage ----
    const wfDispatch = rest.match(/^\/actions\/workflows\/([^/]+)\/dispatches$/);
    if (wfDispatch && method === 'POST') {
      state.dispatches = [...(state.dispatches ?? []), body];
      const id = 9000 + (state.runs?.length ?? 0);
      const run = { id, display_title: body.inputs?.run_label || 'Playwright tests', status: 'queued', conclusion: null as string | null, html_url: `https://github.com/${key}/actions/runs/${id}`, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), head_sha: 'abc1234', reads: 0 };
      state.runs = [...(state.runs ?? []), run];
      return new Response(null, { status: 204 });
    }
    if (/^\/actions\/workflows\/[^/]+\/runs$/.test(rest) && method === 'GET') {
      return json(200, { workflow_runs: [...(state.runs ?? [])].reverse() });
    }
    const runGet = rest.match(/^\/actions\/runs\/(\d+)(\/jobs|\/artifacts|\/cancel)?$/);
    if (runGet) {
      const run = state.runs?.find((r) => r.id === Number(runGet[1]));
      if (!run) return json(404, { message: 'Not Found' });
      if (runGet[2] === '/cancel') {
        run.status = 'completed';
        run.conclusion = 'cancelled';
        return json(202, {});
      }
      if (runGet[2] === '/jobs') {
        const stage = run.status;
        return json(200, {
          jobs: [
            { name: 'verify', status: stage === 'queued' ? 'queued' : 'completed', conclusion: stage === 'queued' ? null : 'success' },
            { name: 'test', status: stage, conclusion: run.conclusion, steps: [{ name: 'Run tests', status: stage === 'in_progress' ? 'in_progress' : 'completed', conclusion: null, number: 7 }] },
          ],
        });
      }
      if (runGet[2] === '/artifacts') {
        return json(200, { artifacts: run.status === 'completed' && state.artifactZip ? [{ id: 777, name: 'qa-forge-results', size_in_bytes: state.artifactZip.length, expired: false }] : [] });
      }
      run.reads++;
      if (run.status === 'queued') run.status = 'in_progress';
      else if (run.status === 'in_progress' && run.reads >= 3) {
        run.status = 'completed';
        run.conclusion = state.runConclusion ?? 'success';
      }
      return json(200, run);
    }
    if (rest === '/actions/artifacts/777/zip' && state.artifactZip) {
      return new Response(state.artifactZip, { status: 200, headers: { 'Content-Type': 'application/zip' } });
    }
    if (rest === '/issues' && method === 'GET') {
      const want = url.searchParams.get('labels')?.split(',').filter(Boolean) ?? [];
      const st = url.searchParams.get('state') ?? 'open';
      const list = (state.issues ?? []).filter((i) => (st === 'all' || i.state === st) && want.every((l) => i.labels.includes(l)));
      return json(200, list.map((i) => ({ number: i.number, title: i.title, html_url: `https://github.com/${key}/issues/${i.number}`, labels: i.labels.map((name) => ({ name })) })).reverse());
    }
    if (rest === '/issues' && method === 'POST') {
      const it = { number: (state.issues?.length ?? 0) + 1, title: body.title, body: body.body, labels: body.labels ?? [], state: 'open' as const, comments: [] };
      state.issues = [...(state.issues ?? []), it];
      return json(201, { number: it.number, title: it.title, html_url: `https://github.com/${key}/issues/${it.number}` });
    }
    const comment = rest.match(/^\/issues\/(\d+)\/comments$/);
    if (comment && method === 'POST') {
      const it = state.issues?.find((i) => i.number === Number(comment[1]));
      if (!it) return json(404, { message: 'Not Found' });
      it.comments.push(body.body);
      return json(201, { id: it.comments.length });
    }
    if (rest === '/labels' && method === 'POST') {
      if (state.labels?.includes(body.name)) return json(422, { message: 'Validation Failed', errors: [{ code: 'already_exists' }] });
      state.labels = [...(state.labels ?? []), body.name];
      return json(201, { name: body.name });
    }
    if (rest === '/pulls' && method === 'POST') {
      state.pulls = [...(state.pulls ?? []), { ...body, number: (state.pulls?.length ?? 0) + 1 }];
      return json(201, { number: state.pulls.length, html_url: `https://github.com/${key}/pull/${state.pulls.length}` });
    }
    return json(404, { message: `Fake: no route for ${method} ${p}` });
  };
}
