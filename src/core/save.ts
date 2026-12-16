import { generate, type Generated } from './codegen';
import { isCasePath } from './caseId';
import { schemaUpdate, SCHEMA_PATH } from './schemaSync';
import { GitHubError, type GitHubClient } from './github';
import type { Draft } from './steps';
import { draftToTestCase, nextCaseId, type CaseInput } from './testcase';
import type { Project, ProjectManifest } from './types';
import { environmentsOf } from './environments';

export interface Prepared extends Generated {
  id: string;
  headSha: string;
}

const isCase = isCasePath;

/**
 * Read the repo as it is NOW and generate the files for this recording:
 * next free id, current locator file and data.json, so the preview equals what gets committed.
 */
export async function prepareSave(gh: GitHubClient, project: Project, draft: Draft, meta: CaseInput, branch = project.defaultBranch, ownBranch?: string): Promise<Prepared> {
  const headSha = await gh.getHeadSha(project.owner, project.repo, branch);
  const tree = await gh.getTree(project.owner, project.repo, headSha);
  const blobs = new Map(tree.filter((t) => t.type === 'blob').map((t) => [t.path, t.sha]));
  const ids = [...blobs.keys()].filter(isCase).map((p) => p.split('/').pop()!.replace('.json', ''));
  // Phase 2.6: ids taken by saves still waiting in a pull request count too (two testers no longer get the same id)
  for (const b of await gh.branchNames(project.owner, project.repo, 'qa-forge/')) {
    if (b === ownBranch) continue; // this save's own branch (a retry)
    const m = /^qa-forge\/(tc-[a-z0-9]+(?:-[a-z0-9]+)*?-\d{3,})(?:-|$)/i.exec(b);
    if (m) ids.push(m[1].toUpperCase());
  }
  const probe = draftToTestCase(draft, meta, 'TC-X-000');
  const id = nextCaseId(probe.page, ids, probe.feature);
  const tc = draftToTestCase(draft, meta, id);
  const read = async (p: string): Promise<string | undefined> => {
    const sha = blobs.get(p);
    return sha ? gh.getBlobText(project.owner, project.repo, sha) : undefined;
  };
  const [locators, data, manifestText] = await Promise.all([read(`src/pages/locators/${tc.page}.locators.ts`), read('test-data/data.json'), read('qa-forge.project.json')]);
  let manifest: ProjectManifest | null = null;
  try {
    manifest = manifestText ? (JSON.parse(manifestText) as ProjectManifest) : null;
  } catch {
    /* invalid file: production only */
  }
  const sites = [project.baseUrl, ...environmentsOf(manifest, project.baseUrl).map((e) => e.baseUrl)];
  const out = generate(draft, tc, sites, { locators, data, paths: new Set(blobs.keys()) });
  // an older project's schema may not know the newer fields (risk, …): add them so verify passes
  const schema = schemaUpdate(await read(SCHEMA_PATH));
  return { ...out, files: schema ? [...out.files, { path: SCHEMA_PATH, content: schema, kind: 'schema' as const, isNew: false }] : out.files, id, headSha };
}

export interface SaveResult {
  id: string;
  mode: 'commit' | 'pr';
  commitSha: string;
  prUrl?: string;
  files: string[];
}

/**
 * Commit the generated files in ONE commit, to the default branch or to a new branch + pull request.
 * If someone pushed meanwhile (ref moved), regenerate against the new head and retry once.
 */
export async function saveToGitHub(gh: GitHubClient, project: Project, draft: Draft, meta: CaseInput, mode: 'commit' | 'pr'): Promise<SaveResult> {
  let madeBranch: string | undefined; // Phase 2.6: a retry reuses the branch it already made (no stray branches)
  for (let attempt = 0; ; attempt++) {
    const prep = await prepareSave(gh, project, draft, meta, project.defaultBranch, madeBranch);
    const title = `${prep.id} ${meta.title.trim()}`;
    const message = `Add ${title}\n\nRecorded with QA Forge (page: ${meta.page}, feature: ${meta.feature}).\nFiles: ${prep.files.map((f) => f.path).join(', ')}`;
    const changes = prep.files.map((f) => ({ path: f.path, content: f.content }));
    try {
      if (mode === 'commit') {
        const commitSha = await gh.commitFiles(project.owner, project.repo, project.defaultBranch, changes, message);
        return { id: prep.id, mode, commitSha, files: changes.map((c) => c.path) };
      }
      const branch = madeBranch ?? `qa-forge/${prep.id.toLowerCase()}-${Date.now().toString(36)}`;
      if (!madeBranch) {
        await gh.createBranch(project.owner, project.repo, branch, prep.headSha);
        madeBranch = branch;
      }
      const commitSha = await gh.commitFiles(project.owner, project.repo, branch, changes, message);
      const pr = await gh.createPull(project.owner, project.repo, {
        title,
        head: branch,
        base: project.defaultBranch,
        body: [
          `Recorded with **QA Forge**.`,
          ``,
          `| | |`,
          `|---|---|`,
          `| Page | \`${meta.page}\` |`,
          `| Feature | \`${meta.feature}\` |`,
          `| Priority | \`${meta.priority}\` |`,
          `| Suites | ${meta.suites.map((s) => `\`${s}\``).join(', ')} |`,
          ``,
          `**Expected:** ${meta.expected}`,
          ``,
          ...(prep.warnings.length ? [`**Review:**`, ...prep.warnings.map((w) => `- ${w}`), ``] : []),
          `Files:`,
          ...changes.map((c) => `- \`${c.path}\``),
        ].join('\n'),
      });
      return { id: prep.id, mode, commitSha, prUrl: pr.html_url, files: changes.map((c) => c.path) };
    } catch (e) {
      if (attempt === 0 && e instanceof GitHubError && (e.code === 'GH_CONFLICT' || e.code === 'GH_NETWORK') && !(mode === 'pr' && /pull request already exists/i.test(e.message))) continue;
      if (e instanceof GitHubError && e.code === 'GH_CONFLICT')
        throw new GitHubError(e.status, `Someone else changed the repository while this was saving, twice in a row. Nothing was lost: press Save again. (${e.message})`, e.code);
      throw e;
    }
  }
}
