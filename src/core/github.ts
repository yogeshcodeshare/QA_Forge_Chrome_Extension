/**
 * Minimal GitHub REST client for the extension. No SDK: plain fetch, so it
 * runs in the side panel and the service worker, and is easy to mock in tests.
 */

export class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: 'GH_AUTH' | 'GH_NOT_FOUND' | 'GH_CONFLICT' | 'GH_RATE_LIMIT' | 'GH_HTTP' | 'GH_NETWORK',
  ) {
    super(message);
    this.name = 'GitHubError';
  }
}

export type FetchLike = typeof fetch;

/** Phase 2.5: a GitHub call that takes longer than this fails with a clear message instead of spinning forever. */
export const REQUEST_TIMEOUT_MS = 30_000;
/** A branch name in an address: each part encoded, the slashes kept ("qa-forge/heal-1"). */
const branchPath = (b: string): string => b.split('/').map(encodeURIComponent).join('/');
/** Run `fn` over the items, at most `limit` at a time; results in the same order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

export interface GhUser {
  login: string;
  name: string | null;
  avatar_url: string;
}

export interface GhRepo {
  full_name: string;
  name: string;
  owner: { login: string };
  private: boolean;
  default_branch: string;
  is_template?: boolean;
  html_url: string;
  permissions?: { push?: boolean; admin?: boolean };
}

export interface TreeEntry {
  path: string;
  type: 'blob' | 'tree' | 'commit';
  sha: string;
  size?: number;
}

export interface FileChange {
  path: string;
  /** New content (UTF-8 text, or base64 when `encoding` is base64), or null to delete the file. */
  content: string | null;
  encoding?: 'utf-8' | 'base64';
}

const API = 'https://api.github.com';

/** UTF-8 safe base64 decode (GitHub returns file contents in base64 with newlines). */
export function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64.replace(/\n/g, ''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export class GitHubClient {
  constructor(
    private readonly token: string,
    private readonly fetchImpl: FetchLike = (...a) => fetch(...a),
  ) {}

  /**
   * Phase 2.5: every call has a time limit (a stalled network no longer spins forever), and GitHub's "slow down"
   * answers (429, or 403 with Retry-After / rate limit left) are waited out and retried a few times.
   */
  private async request<T>(method: string, path: string, body?: unknown, attempt = 0): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${API}${path}`, {
        signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(REQUEST_TIMEOUT_MS) : undefined,
        method,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${this.token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        // GitHub allows the browser to reuse answers for 60 s: right after a save, "latest commit" came back old and
        // the Library missed the new test cases. Always ask again (an unchanged answer costs nothing: 304, ETag).
        cache: 'no-cache',
      });
    } catch (e) {
      const err = e as Error;
      if (err.name === 'TimeoutError' || err.name === 'AbortError') throw new GitHubError(0, `GitHub did not answer within ${REQUEST_TIMEOUT_MS / 1000} s (${method} ${path.split('?')[0]}). Check the internet connection and try again.`, 'GH_NETWORK');
      throw new GitHubError(0, `Network error: ${err.message}`, 'GH_NETWORK');
    }
    if (res.ok) {
      if (res.status === 204) return undefined as T;
      const text = await res.text(); // some answers (e.g. 201 for a new secret) have no body
      return (text ? JSON.parse(text) : undefined) as T;
    }
    const retryAfter = Number(res.headers.get('retry-after') ?? '');
    const limited = res.status === 429 || (res.status === 403 && (retryAfter > 0 || res.headers.get('x-ratelimit-remaining') === '0'));
    if (limited && attempt < 3) {
      const reset = Number(res.headers.get('x-ratelimit-reset') ?? '') * 1000 - Date.now();
      const wait = retryAfter > 0 ? retryAfter * 1000 : reset > 0 ? reset : 2 ** attempt * 2000;
      if (wait <= 60_000) {
        await new Promise((r) => setTimeout(r, wait));
        return this.request<T>(method, path, body, attempt + 1);
      }
    }

    let msg = res.statusText;
    try {
      msg = ((await res.json()) as { message?: string }).message ?? msg;
    } catch {
      /* keep statusText */
    }
    const code =
      res.status === 401
        ? 'GH_AUTH'
        : res.status === 404
          ? 'GH_NOT_FOUND'
          : res.status === 409 || res.status === 422
            ? 'GH_CONFLICT'
            : res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0'
              ? 'GH_RATE_LIMIT'
              : 'GH_HTTP';
    throw new GitHubError(res.status, `${method} ${path} → ${res.status}: ${msg}`, code);
  }

  getUser(): Promise<GhUser> {
    return this.request('GET', '/user');
  }

  /** Repos this token can use (a fine-grained token with "Only select repositories" returns just those). */
  listMyRepos(): Promise<GhRepo[]> {
    return this.paged<GhRepo>('/user/repos?per_page=100&sort=updated');
  }

  /** Phase 2.5: every page of a list (GitHub gives 100 at most per page), up to `max` pages. */
  private async paged<T>(path: string, max = 10): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; page <= max; page++) {
      const items = await this.request<T[]>('GET', `${path}${path.includes('?') ? '&' : '?'}page=${page}`);
      out.push(...items);
      if (items.length < 100) break;
    }
    return out;
  }

  getRepo(owner: string, repo: string): Promise<GhRepo> {
    return this.request('GET', `/repos/${owner}/${repo}`);
  }

  async getHeadSha(owner: string, repo: string, branch: string): Promise<string> {
    const ref = await this.request<{ object: { sha: string } }>('GET', `/repos/${owner}/${repo}/git/ref/heads/${branchPath(branch)}`);
    return ref.object.sha;
  }

  async getTree(owner: string, repo: string, sha: string): Promise<TreeEntry[]> {
    const t = await this.request<{ tree: TreeEntry[]; truncated: boolean }>('GET', `/repos/${owner}/${repo}/git/trees/${sha}?recursive=1`);
    if (!t.truncated) return t.tree;
    // Phase 2.5: a very large repo: GitHub cut the list short. Read it folder by folder instead of missing files.
    const walk = async (treeSha: string, prefix: string): Promise<TreeEntry[]> => {
      const part = await this.request<{ tree: TreeEntry[] }>('GET', `/repos/${owner}/${repo}/git/trees/${treeSha}`);
      const out: TreeEntry[] = [];
      for (const e of part.tree) {
        const full = { ...e, path: prefix + e.path };
        out.push(full);
        if (e.type === 'tree' && !/^(node_modules|\.git|test-results|playwright-report|blob-report)$/.test(e.path)) out.push(...(await walk(e.sha, `${full.path}/`)));
      }
      return out;
    };
    return walk(sha, '');
  }

  async getBlobText(owner: string, repo: string, sha: string): Promise<string> {
    const b = await this.request<{ content: string; encoding: string }>('GET', `/repos/${owner}/${repo}/git/blobs/${sha}`);
    return b.encoding === 'base64' ? decodeBase64Utf8(b.content) : b.content;
  }

  /** A file's raw bytes (PDFs, images). */
  async getBlobBytes(owner: string, repo: string, sha: string): Promise<Uint8Array> {
    const b = await this.request<{ content: string; encoding: string }>('GET', `/repos/${owner}/${repo}/git/blobs/${sha}`);
    if (b.encoding !== 'base64') return new TextEncoder().encode(b.content);
    const bin = atob(b.content.replace(/\n/g, ''));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  }

  /** A file as GitHub stores it (base64), to copy it to another repo unchanged (text or binary). */
  async getBlobBase64(owner: string, repo: string, sha: string): Promise<string> {
    const b = await this.request<{ content: string; encoding: string }>('GET', `/repos/${owner}/${repo}/git/blobs/${sha}`);
    return b.encoding === 'base64' ? b.content.replace(/\n/g, '') : btoa(unescape(encodeURIComponent(b.content)));
  }

  /**
   * One file through the contents API. The only way to make the first commit of an EMPTY repo: GitHub's Git Data
   * API (blobs, trees, commits) answers 409 "Git Repository is empty" until the repo has one commit.
   */
  async putFile(owner: string, repo: string, path: string, base64: string, message: string): Promise<void> {
    await this.request('PUT', `/repos/${owner}/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`, { message, content: base64 });
  }

  /** Create a new repo from a template repo (POST /repos/{template}/generate). */
  generateFromTemplate(templateOwner: string, templateRepo: string, opts: { owner: string; name: string; description?: string; private: boolean }): Promise<GhRepo> {
    return this.request('POST', `/repos/${templateOwner}/${templateRepo}/generate`, {
      owner: opts.owner,
      name: opts.name,
      description: opts.description ?? '',
      private: opts.private,
      include_all_branches: false,
    });
  }

  // ---- GitHub Actions (M5) ----

  /** G3: a repository event (e.g. "deployed"), the same call a site team's deploy pipeline makes. */
  async sendRepositoryEvent(owner: string, repo: string, eventType: string, payload: Record<string, string> = {}): Promise<void> {
    await this.request('POST', `/repos/${owner}/${repo}/dispatches`, { event_type: eventType, client_payload: payload });
  }

  async dispatchWorkflow(owner: string, repo: string, workflow: string, ref: string, inputs: Record<string, string>): Promise<void> {
    await this.request('POST', `/repos/${owner}/${repo}/actions/workflows/${workflow}/dispatches`, { ref, inputs });
  }

  async listWorkflowRuns(owner: string, repo: string, workflow: string, createdAfterIso: string): Promise<GhRun[]> {
    const r = await this.request<{ workflow_runs: GhRun[] }>(
      'GET',
      `/repos/${owner}/${repo}/actions/workflows/${workflow}/runs?event=workflow_dispatch&per_page=20&created=${encodeURIComponent(`>=${createdAfterIso}`)}`,
    );
    return r.workflow_runs;
  }

  /** G1: the latest runs of a workflow, whatever started them. */
  async listRecentRuns(owner: string, repo: string, workflow: string, perPage = 20): Promise<GhRun[]> {
    return (await this.request<{ workflow_runs: GhRun[] }>('GET', `/repos/${owner}/${repo}/actions/workflows/${workflow}/runs?per_page=${perPage}`)).workflow_runs;
  }

  getRun(owner: string, repo: string, runId: number): Promise<GhRun> {
    return this.request('GET', `/repos/${owner}/${repo}/actions/runs/${runId}`);
  }

  async getRunJobs(owner: string, repo: string, runId: number): Promise<GhJob[]> {
    return (await this.request<{ jobs: GhJob[] }>('GET', `/repos/${owner}/${repo}/actions/runs/${runId}/jobs`)).jobs;
  }

  async listRunArtifacts(owner: string, repo: string, runId: number): Promise<GhArtifact[]> {
    return (await this.request<{ artifacts: GhArtifact[] }>('GET', `/repos/${owner}/${repo}/actions/runs/${runId}/artifacts`)).artifacts;
  }

  async cancelRun(owner: string, repo: string, runId: number): Promise<void> {
    await this.request('POST', `/repos/${owner}/${repo}/actions/runs/${runId}/cancel`);
  }

  /** Artifact zip bytes. GitHub answers with a redirect to blob storage; fetch drops the token on that hop. */
  async downloadArtifact(owner: string, repo: string, artifactId: number): Promise<Uint8Array> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${API}/repos/${owner}/${repo}/actions/artifacts/${artifactId}/zip`, {
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${this.token}`, 'X-GitHub-Api-Version': '2022-11-28' },
        redirect: 'follow',
      });
    } catch (e) {
      throw new GitHubError(0, `Network error downloading results: ${(e as Error).message}`, 'GH_NETWORK');
    }
    if (!res.ok) throw new GitHubError(res.status, `Download results → ${res.status}`, res.status === 410 ? 'GH_NOT_FOUND' : 'GH_HTTP');
    return new Uint8Array(await res.arrayBuffer());
  }

  listIssues(owner: string, repo: string, q: { labels?: string; state?: 'open' | 'closed' | 'all' }): Promise<GhIssue[]> {
    const qs = new URLSearchParams({ per_page: '100', state: q.state ?? 'open', ...(q.labels ? { labels: q.labels } : {}) });
    return this.paged<GhIssue>(`/repos/${owner}/${repo}/issues?${qs}`, 5);
  }

  createIssue(owner: string, repo: string, opts: { title: string; body: string; labels?: string[] }): Promise<GhIssue> {
    return this.request('POST', `/repos/${owner}/${repo}/issues`, opts);
  }

  createIssueComment(owner: string, repo: string, issue: number, body: string): Promise<unknown> {
    return this.request('POST', `/repos/${owner}/${repo}/issues/${issue}/comments`, { body });
  }

  /** Create a label if the repository doesn't have it yet. */
  /** G7: names of the repo's Actions secrets (values are never readable). null = not allowed to look. */
  /**
   * Save an Actions secret. The value is sealed with the repo's public key here, so it goes to GitHub encrypted
   * and nobody (QA Forge included) can read it back. Needs the token's "Secrets: Read and write" permission.
   */
  async putSecret(owner: string, repo: string, name: string, value: string): Promise<void> {
    const { key_id, key } = await this.request<{ key_id: string; key: string }>('GET', `/repos/${owner}/${repo}/actions/secrets/public-key`);
    const { sealForGitHub } = await import('./sealedBox');
    await this.request('PUT', `/repos/${owner}/${repo}/actions/secrets/${encodeURIComponent(name)}`, { encrypted_value: sealForGitHub(key, value), key_id });
  }

  async listSecretNames(owner: string, repo: string): Promise<string[] | null> {
    try {
      const r = await this.request<{ secrets: { name: string }[] }>('GET', `/repos/${owner}/${repo}/actions/secrets?per_page=100`);
      return r.secrets.map((s) => s.name);
    } catch {
      return null;
    }
  }

  async ensureLabel(owner: string, repo: string, name: string, color: string, description: string): Promise<void> {
    try {
      await this.request('POST', `/repos/${owner}/${repo}/labels`, { name, color, description });
    } catch (e) {
      if (!(e instanceof GitHubError && e.status === 422)) throw e; // 422 = already exists
    }
  }

  /** Does this commit exist in the repository (e.g. a tester's local commit that was never pushed)? */
  async hasCommit(owner: string, repo: string, sha: string): Promise<boolean> {
    if (!/^[0-9a-f]{7,40}$/i.test(sha)) return false;
    try {
      await this.request('GET', `/repos/${owner}/${repo}/git/commits/${sha}`);
      return true;
    } catch (e) {
      if (e instanceof GitHubError && (e.status === 404 || e.status === 422)) return false;
      throw e;
    }
  }

  /** Phase 2.6: names of the branches that start with `prefix` ("qa-forge/"): saves waiting in a pull request. */
  async branchNames(owner: string, repo: string, prefix: string): Promise<string[]> {
    try {
      const refs = await this.request<{ ref: string }[]>('GET', `/repos/${owner}/${repo}/git/matching-refs/heads/${branchPath(prefix)}`);
      return refs.map((r) => r.ref.replace(/^refs\/heads\//, ''));
    } catch {
      return []; // older token / no access: the ids in the repo are still used
    }
  }

  async createBranch(owner: string, repo: string, branch: string, fromSha: string): Promise<void> {
    await this.request('POST', `/repos/${owner}/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: fromSha });
  }

  /** Open pull requests whose branch starts with `prefix` (QA Forge's own saves: "qa-forge/"). */
  async listOpenPulls(owner: string, repo: string, prefix = 'qa-forge/'): Promise<GhOpenPull[]> {
    const all = await this.paged<GhOpenPull>(`/repos/${owner}/${repo}/pulls?state=open&per_page=100`, 3);
    return all.filter((p) => p.head.ref.startsWith(prefix));
  }

  /** The checks (GitHub Actions jobs) that ran on a commit. */
  async checkRuns(owner: string, repo: string, sha: string): Promise<GhCheckRun[]> {
    const r = await this.request<{ check_runs: GhCheckRun[] }>('GET', `/repos/${owner}/${repo}/commits/${sha}/check-runs?per_page=50`);
    return r.check_runs;
  }

  createPull(owner: string, repo: string, opts: { title: string; head: string; base: string; body: string }): Promise<GhPull> {
    return this.request('POST', `/repos/${owner}/${repo}/pulls`, opts);
  }

  /**
   * Commit several file changes (adds, updates, deletes) as ONE commit using the Git Data API.
   * Returns the new commit sha.
   */
  async commitFiles(owner: string, repo: string, branch: string, changes: FileChange[], message: string): Promise<string> {
    const base = `/repos/${owner}/${repo}`;
    const headSha = await this.getHeadSha(owner, repo, branch);
    const headCommit = await this.request<{ tree: { sha: string } }>('GET', `${base}/git/commits/${headSha}`);

    // Phase 2.5: 6 uploads at a time (a big save no longer trips GitHub's abuse limit)
    const tree = await mapLimit(changes, 6, async (c) =>
        c.content === null
          ? { path: c.path, mode: '100644', type: 'blob', sha: null }
          : {
              path: c.path,
              mode: '100644',
              type: 'blob',
              sha: (await this.request<{ sha: string }>('POST', `${base}/git/blobs`, { content: c.content, encoding: c.encoding ?? 'utf-8' })).sha,
            },
    );
    const newTree = await this.request<{ sha: string }>('POST', `${base}/git/trees`, { base_tree: headCommit.tree.sha, tree });
    const commit = await this.request<{ sha: string }>('POST', `${base}/git/commits`, { message, tree: newTree.sha, parents: [headSha] });
    await this.request('PATCH', `${base}/git/refs/heads/${branchPath(branch)}`, { sha: commit.sha, force: false });
    return commit.sha;
  }
}

export interface GhRun {
  id: number;
  display_title: string;
  status: 'queued' | 'in_progress' | 'completed' | 'waiting' | 'requested' | 'pending';
  conclusion: 'success' | 'failure' | 'cancelled' | 'timed_out' | 'skipped' | 'neutral' | 'action_required' | null;
  html_url: string;
  created_at: string;
  run_started_at?: string;
  updated_at: string;
  head_sha: string;
  /** G1: what started it (schedule, pull_request, push, workflow_dispatch). */
  event?: string;
  head_branch?: string;
  actor?: { login: string };
}

export interface GhJob {
  name: string;
  status: string;
  conclusion: string | null;
  steps?: { name: string; status: string; conclusion: string | null; number: number }[];
}

export interface GhArtifact {
  id: number;
  name: string;
  size_in_bytes: number;
  expired: boolean;
}

export interface GhIssue {
  number: number;
  title: string;
  html_url: string;
  labels?: { name: string }[];
}

export interface GhPull {
  number: number;
  html_url: string;
}

export interface GhOpenPull extends GhPull {
  title: string;
  head: { ref: string; sha: string };
}

export interface GhCheckRun {
  name: string;
  status: 'queued' | 'in_progress' | 'completed' | string;
  conclusion: 'success' | 'failure' | 'cancelled' | 'skipped' | 'neutral' | 'timed_out' | 'action_required' | null | string;
  html_url: string;
}

/** Parse "owner/repo", a github.com URL, or a .git URL. */
export function parseRepoRef(input: string): { owner: string; repo: string } | null {
  const s = input.trim().replace(/\.git$/, '').replace(/\/+$/, '');
  const m = s.match(/^(?:https?:\/\/github\.com\/)?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/);
  return m ? { owner: m[1], repo: m[2] } : null;
}
