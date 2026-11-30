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
  /** New UTF-8 content, or null to delete the file. */
  content: string | null;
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
              sha: (await this.request<{ sha: string }>('POST', `${base}/git/blobs`, { content: c.content, encoding: 'utf-8' })).sha,
            },
      ),
    );
    const newTree = await this.request<{ sha: string }>('POST', `${base}/git/trees`, { base_tree: headCommit.tree.sha, tree });
    const commit = await this.request<{ sha: string }>('POST', `${base}/git/commits`, { message, tree: newTree.sha, parents: [headSha] });
    await this.request('PATCH', `${base}/git/refs/heads/${branch}`, { sha: commit.sha, force: false });
    return commit.sha;
  }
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
