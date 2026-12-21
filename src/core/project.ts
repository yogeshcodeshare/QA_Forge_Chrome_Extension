import { GitHubError, mapLimit, type GitHubClient, type TreeEntry } from './github';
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

/** GitHub's answer for a repo with no commits yet (made on github.com without a README). */
export const isEmptyRepoError = (e: unknown): boolean => e instanceof GitHubError && e.status === 409 && /empty/i.test(e.message);

/** Files GitHub can put in a brand-new repo ("Add a README", a .gitignore template, a licence). */
const STARTER = /^(README(\.md)?|LICENSE(\.md|\.txt)?|\.gitignore|\.gitattributes)$/i;

/**
 * A new repo QA Forge may fill from the template: empty, or holding only GitHub's starter files. A repo with
 * anything else is the team's own and is never filled (or overwritten).
 */
export async function isStarterRepo(gh: GitHubClient, owner: string, repo: string, branch: string): Promise<boolean> {
  try {
    const tree = await gh.getTree(owner, repo, await gh.getHeadSha(owner, repo, branch));
    return tree.filter((t) => t.type === 'blob').every((t) => STARTER.test(t.path));
  } catch (e) {
    return isEmptyRepoError(e);
  }
}

/**
 * Fill an EMPTY repo (made on github.com, no files) with the standard template: the same files "+ New" gives,
 * without examples/, with this project's qa-forge.project.json. GitHub can only generate NEW repos from a
 * template, so the files are copied: the first one through the contents API (an empty repo has no branch for the
 * Git Data API yet), then all the others in one commit. Text and binary files are copied byte for byte.
 * A repo with only GitHub's starter files gets everything in one commit: the template's README and .gitignore
 * replace the starter ones, a licence is kept.
 */
export async function fillEmptyRepo(
  gh: GitHubClient,
  opts: { owner: string; repo: string; projectName: string; baseUrl: string; homePath: string; template?: { owner: string; repo: string } },
): Promise<{ defaultBranch: string; commitSha: string; files: number }> {
  const T = opts.template ?? TEMPLATE;
  let files: { path: string; content: string; encoding: 'base64' }[];
  try {
    const tpl = await gh.getRepo(T.owner, T.repo);
    const tree = await gh.getTree(T.owner, T.repo, await gh.getHeadSha(T.owner, T.repo, tpl.default_branch));
    const paths = tree.filter((t) => t.type === 'blob' && !t.path.startsWith('examples/') && t.path !== 'qa-forge.project.json');
    files = await mapLimit(paths, 6, async (t) => ({ path: t.path, content: await gh.getBlobBase64(T.owner, T.repo, t.sha), encoding: 'base64' as const }));
  } catch (e) {
    // nothing was written yet: the problem is the template, not the tester's repo
    throw new Error(`Could not read the template ${T.owner}/${T.repo} (${(e as Error).message}). Your repo was not changed.`);
  }
  if (!files.length) throw new Error(`The template ${T.owner}/${T.repo} has no files.`);
  let target = await gh.getRepo(opts.owner, opts.repo);
  const empty = await gh.getHeadSha(opts.owner, opts.repo, target.default_branch).then(() => false, (e: unknown) => {
    if (isEmptyRepoError(e)) return true;
    throw e;
  });
  let first: (typeof files)[number] | undefined;
  if (empty) {
    first = files.find((f) => f.path === 'README.md') ?? files[0];
    await gh.putFile(opts.owner, opts.repo, first.path, first.content, `Start the QA Forge project "${opts.projectName}"`);
    target = await gh.getRepo(opts.owner, opts.repo); // the first file made the default branch
  }
  const manifest = manifestFor(opts.projectName, opts.baseUrl, opts.homePath);
  const commitSha = await gh.commitFiles(
    opts.owner,
    opts.repo,
    target.default_branch,
    [...files.filter((f) => f !== first), { path: 'qa-forge.project.json', content: JSON.stringify(manifest, null, 2) + '\n' }],
    `Set up QA Forge project "${opts.projectName}"\n\nCopied from ${T.owner}/${T.repo} by the QA Forge extension (the repo was empty).`,
  );
  return { defaultBranch: target.default_branch, commitSha, files: files.length + 1 };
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
