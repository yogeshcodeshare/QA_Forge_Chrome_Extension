import type { GitHubClient, TreeEntry } from './github';
import { isCasePath } from './caseId';
import type { ProjectData, ProjectManifest, SuitesFile, TestCase } from './types';

export const TEMPLATE = { owner: 'yogeshcodeshare', repo: 'QA_Forge_Std_Template' } as const;

const isTestCaseFile = (p: string): boolean =>
  isCasePath(p);

/** Light shape check (full JSON-schema validation runs in the repo's CI via `npm run verify`). */
export function asTestCase(raw: unknown, path: string): TestCase | string {
  const o = raw as Partial<TestCase>;
  const missing = (['id', 'title', 'page', 'feature', 'priority', 'suites', 'automation'] as const).filter((k) => o?.[k] === undefined);
  if (missing.length) return `${path}: missing ${missing.join(', ')}`;
  if (!Array.isArray(o.suites)) return `${path}: suites must be an array`;
  return { steps: [], expected: '', ...o, path } as TestCase;
}

/** Read manifest, test cases and suites from a project repo at the branch head. */
export async function loadProjectData(gh: GitHubClient, owner: string, repo: string, branch: string): Promise<ProjectData> {
  const headSha = await gh.getHeadSha(owner, repo, branch);
  const tree = await gh.getTree(owner, repo, headSha);
  const blobs = new Map<string, TreeEntry>(tree.filter((t) => t.type === 'blob').map((t) => [t.path, t]));
  const problems: string[] = [];

  const readJson = async <T>(path: string): Promise<T | null> => {
    const entry = blobs.get(path);
    if (!entry) return null;
    try {
      return JSON.parse(await gh.getBlobText(owner, repo, entry.sha)) as T;
    } catch (e) {
      problems.push(`${path}: ${(e as Error).message}`);
      return null;
    }
  };

  const [manifest, suitesRaw] = await Promise.all([readJson<ProjectManifest>('qa-forge.project.json'), readJson<SuitesFile>('suites.json')]);
  if (!manifest) problems.push('qa-forge.project.json not found: is this repo made from the QA Forge template?');

  const tcPaths = [...blobs.keys()].filter(isTestCaseFile);
  const testCases: TestCase[] = [];
  // Small batches keep us friendly to the API rate limit.
  for (let i = 0; i < tcPaths.length; i += 8) {
    const batch = await Promise.all(tcPaths.slice(i, i + 8).map(async (p) => [p, await readJson<unknown>(p)] as const));
    for (const [p, raw] of batch) {
      if (raw === null) continue;
      const tc = asTestCase(raw, p);
      if (typeof tc === 'string') problems.push(tc);
      else testCases.push(tc);
    }
  }

  return {
    manifest,
    testCases,
    suites: suitesRaw?.suites ? suitesRaw : { suites: {} },
    headSha,
    loadedAt: Date.now(),
    problems,
  };
}

export function manifestFor(name: string, baseUrl: string, homePath: string, templateVersion = '0.1.0'): ProjectManifest {
  return {
    templateVersion,
    project: { name, description: '', baseUrl: baseUrl.replace(/\/+$/, ''), homePath: homePath || '/', locale: 'en-US', pageLoadSlaMs: 5000 },
    pages: [],
    features: [],
    createdBy: 'qa-forge-extension',
  };
}

/** "Acme Shop" → "acme-shop-tests" */
export function repoNameFor(projectName: string): string {
  const slug = projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
  return `${slug}-tests`;
}

/**
 * Create a project repo from the template, then in ONE commit:
 * write qa-forge.project.json and remove examples/ (template reference material).
 * GitHub fills a generated repo asynchronously, so wait until its tree exists.
 */
export async function createProjectRepo(
  gh: GitHubClient,
  opts: { owner: string; name: string; projectName: string; baseUrl: string; homePath: string; private: boolean; template?: { owner: string; repo: string } },
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<{ owner: string; repo: string; defaultBranch: string; commitSha: string }> {
  // G8: a team can use its own copy of the template (owner/name); the public QA Forge template otherwise
  const T = opts.template ?? TEMPLATE;
  const created = await gh.generateFromTemplate(T.owner, T.repo, {
    owner: opts.owner,
    name: opts.name,
    description: `QA Forge tests for ${opts.projectName}`,
    private: opts.private,
  });
  const owner = created.owner.login;
  const repo = created.name;
  const branch = created.default_branch || 'main';

  let tree: TreeEntry[] | null = null;
  for (let attempt = 0; attempt < 15 && !tree; attempt++) {
    try {
      tree = await gh.getTree(owner, repo, await gh.getHeadSha(owner, repo, branch));
    } catch {
      await wait(2000);
    }
  }
  if (!tree) throw new Error('GitHub created the repo but its files did not appear in time. Open the repo and try "Add existing" in a minute.');

  const manifest = manifestFor(opts.projectName, opts.baseUrl, opts.homePath);
  const deletions = tree.filter((t) => t.type === 'blob' && t.path.startsWith('examples/')).map((t) => ({ path: t.path, content: null }));
  const commitSha = await gh.commitFiles(
    owner,
    repo,
    branch,
    [{ path: 'qa-forge.project.json', content: JSON.stringify(manifest, null, 2) + '\n' }, ...deletions],
    `Set up QA Forge project "${opts.projectName}"\n\nCreated from ${T.owner}/${T.repo} by the QA Forge extension.`,
  );
  return { owner, repo, defaultBranch: branch, commitSha };
}
