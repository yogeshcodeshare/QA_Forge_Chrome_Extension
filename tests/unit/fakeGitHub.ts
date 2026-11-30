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
}

export interface FakeState {
  user: { login: string; name: string; avatar_url: string };
  token: string;
  repos: Record<string, FakeRepo>;
  calls: string[];
}

const b64 = (s: string): string => Buffer.from(s, 'utf8').toString('base64');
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
        files: { 'qa-forge.project.json': '{"project":{"name":"My Project","baseUrl":"https://example.com"}}', 'examples/lego-ksa/README.md': '# ex', 'examples/lego-ksa/data.json': '{}', 'suites.json': '{"suites":{"smoke":{"grep":"@smoke"}}}' },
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
  const blobs = new Map<string, string>(); // sha → content
  const trees = new Map<string, Record<string, string>>(); // tree sha → files
  const commitObjs = new Map<string, { tree: string; files: Record<string, string> }>();

  const head = (r: FakeRepo): string => {
    const last = r.commits[r.commits.length - 1];
    if (!last) throw new Error('empty');
    return last.sha;
  };

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    state.calls.push(`${method} ${url.pathname}`);

    const auth = new Headers(init?.headers).get('Authorization');
    if (url.host === 'api.github.com' && auth !== `Bearer ${state.token}`) return json(401, { message: 'Bad credentials' });

    const p = url.pathname;
    if (p === '/user') return json(200, state.user);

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

    if (rest === '') return json(200, { full_name: key, name: m[2], owner: { login: m[1] }, private: repo.private, default_branch: repo.default_branch, html_url: `https://github.com/${key}` });
    if (rest === `/git/ref/heads/${repo.default_branch}`) return json(200, { object: { sha: head(repo) } });

    const commitGet = rest.match(/^\/git\/commits\/(\w+)$/);
    if (commitGet && method === 'GET') {
      const treeSha = `tree-${commitGet[1]}`;
      trees.set(treeSha, repo.files);
      return json(200, { sha: commitGet[1], tree: { sha: treeSha } });
    }

    const treeGet = rest.match(/^\/git\/trees\/(\w+)$/);
    if (treeGet && method === 'GET') {
      const tree = Object.entries(repo.files).map(([path, content]) => {
        const s = `blob-${Buffer.from(path).toString('hex')}`;
        blobs.set(s, content);
        return { path, type: 'blob', sha: s, size: content.length };
      });
      return json(200, { tree, truncated: false });
    }

    const blobGet = rest.match(/^\/git\/blobs\/([\w-]+)$/);
    if (blobGet && method === 'GET') return json(200, { content: b64(blobs.get(blobGet[1]) ?? ''), encoding: 'base64' });

    if (rest === '/git/blobs' && method === 'POST') {
      const s = sha();
      blobs.set(s, body.content);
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
      commitObjs.set(s, { tree: body.tree, files: trees.get(body.tree) ?? {} });
      repo.commits.push({ sha: s, message: body.message, files: trees.get(body.tree) ?? {} });
      repo.commits.pop(); // not on the branch until the ref moves
      (repo as FakeRepo & { pending?: Record<string, { message: string; files: Record<string, string> }> }).pending = {
        ...((repo as FakeRepo & { pending?: Record<string, { message: string; files: Record<string, string> }> }).pending ?? {}),
        [s]: { message: body.message, files: trees.get(body.tree) ?? {} },
      };
      return json(201, { sha: s });
    }
    const refPatch = rest.match(/^\/git\/refs\/heads\/(\w+)$/);
    if (refPatch && method === 'PATCH') {
      const pending = (repo as FakeRepo & { pending?: Record<string, { message: string; files: Record<string, string> }> }).pending?.[body.sha];
      if (!pending) return json(422, { message: 'Object does not exist' });
      repo.commits.push({ sha: body.sha, message: pending.message, files: pending.files });
      repo.files = { ...pending.files };
      return json(200, { object: { sha: body.sha } });
    }
    return json(404, { message: `Fake: no route for ${method} ${p}` });
  };
}
