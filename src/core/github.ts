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

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${API}${path}`, {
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
      throw new GitHubError(0, `Network error: ${(e as Error).message}`, 'GH_NETWORK');
    }
    if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;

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
    return this.request('GET', '/user/repos?per_page=100&sort=updated');
  }

  getRepo(owner: string, repo: string): Promise<GhRepo> {
    return this.request('GET', `/repos/${owner}/${repo}`);
  }

  async getHeadSha(owner: string, repo: string, branch: string): Promise<string> {
    const ref = await this.request<{ object: { sha: string } }>('GET', `/repos/${owner}/${repo}/git/ref/heads/${branch}`);
    return ref.object.sha;
  }

  async getTree(owner: string, repo: string, sha: string): Promise<TreeEntry[]> {
    const t = await this.request<{ tree: TreeEntry[]; truncated: boolean }>('GET', `/repos/${owner}/${repo}/git/trees/${sha}?recursive=1`);
    return t.tree;
  }

  async getBlobText(owner: string, repo: string, sha: string): Promise<string> {
    const b = await this.request<{ content: string; encoding: string }>('GET', `/repos/${owner}/${repo}/git/blobs/${sha}`);
    return b.encoding === 'base64' ? decodeBase64Utf8(b.content) : b.content;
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
    return this.request('GET', `/repos/${owner}/${repo}/issues?${qs}`);
  }

  createIssue(owner: string, repo: string, opts: { title: string; body: string; labels?: string[] }): Promise<GhIssue> {
    return this.request('POST', `/repos/${owner}/${repo}/issues`, opts);
  }

  createIssueComment(owner: string, repo: string, issue: number, body: string): Promise<unknown> {
    return this.request('POST', `/repos/${owner}/${repo}/issues/${issue}/comments`, { body });
  }

  /** Create a label if the repository doesn't have it yet. */
  /** G7: names of the repo's Actions secrets (values are never readable). null = not allowed to look. */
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

  async createBranch(owner: string, repo: string, branch: string, fromSha: string): Promise<void> {
    await this.request('POST', `/repos/${owner}/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: fromSha });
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

    const tree = await Promise.all(
      changes.map(async (c) =>
        c.content === null
          ? { path: c.path, mode: '100644', type: 'blob', sha: null }
          : {
              path: c.path,
              mode: '100644',
              type: 'blob',
              sha: (await this.request<{ sha: string }>('POST', `${base}/git/blobs`, { content: c.content, encoding: c.encoding ?? 'utf-8' })).sha,
            },
      ),
    );
    const newTree = await this.request<{ sha: string }>('POST', `${base}/git/trees`, { base_tree: headCommit.tree.sha, tree });
    const commit = await this.request<{ sha: string }>('POST', `${base}/git/commits`, { message, tree: newTree.sha, parents: [headSha] });
    await this.request('PATCH', `${base}/git/refs/heads/${branch}`, { sha: commit.sha, force: false });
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

/** Parse "owner/repo", a github.com URL, or a .git URL. */
export function parseRepoRef(input: string): { owner: string; repo: string } | null {
  const s = input.trim().replace(/\.git$/, '').replace(/\/+$/, '');
  const m = s.match(/^(?:https?:\/\/github\.com\/)?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/);
  return m ? { owner: m[1], repo: m[2] } : null;
}
