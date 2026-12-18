/**
 * The QA Forge project kit: files every project repo needs, added to projects made before they existed.
 * Only missing files are added (a file the team has is never overwritten), plus the `doc:automation` npm script.
 * Copies of the template's files live in src/kit-runtime (a unit test keeps them equal to the template).
 */
import type { FileChange, GitHubClient } from './github';
import type { Project } from './types';
import RULES_MD from '../kit-runtime/RULES.md?raw';
import DOC_SCRIPT from '../kit-runtime/automation-doc.ts.txt?raw';
import CORE_SCRIPT from '../kit-runtime/core.ts.txt?raw';
import AAA_SCRIPT from '../kit-runtime/aaa.ts.txt?raw';
import DOC_WORKFLOW from '../kit-runtime/automation-doc.yml?raw';

export const KIT_FILES: { path: string; content: string }[] = [
  { path: 'docs/automation/RULES.md', content: RULES_MD },
  { path: 'scripts/qa-forge/automation-doc.ts', content: DOC_SCRIPT },
  { path: 'scripts/qa-forge/core.ts', content: CORE_SCRIPT },
  { path: 'scripts/qa-forge/aaa.ts', content: AAA_SCRIPT },
  { path: '.github/workflows/automation-doc.yml', content: DOC_WORKFLOW },
];
/** Bump when KIT_FILES gains a file, so existing projects are checked again. */
export const KIT_VERSION = 2;
export const DOC_SCRIPT_NAME = 'doc:automation';
export const DOC_WORKFLOW_FILE = 'automation-doc.yml';
/** npm scripts the kit adds when missing. */
export const KIT_SCRIPTS: Record<string, string> = { aaa: 'tsx scripts/qa-forge/aaa.ts', [DOC_SCRIPT_NAME]: 'tsx scripts/qa-forge/automation-doc.ts' };

/** Kit files missing from a repo with these file paths. */
export function missingKitFiles(paths: Iterable<string>): string[] {
  const have = new Set(paths);
  return KIT_FILES.map((f) => f.path).filter((p) => !have.has(p));
}

/** package.json with the kit's missing npm scripts added (text edit, so the file's layout is kept), or null when not needed. */
export function withDocScript(pkg: string): string | null {
  let json: { scripts?: Record<string, string> };
  try {
    json = JSON.parse(pkg) as typeof json;
  } catch {
    return null; // a broken package.json is the team's to fix; never rewrite it
  }
  const add = Object.entries(KIT_SCRIPTS).filter(([k]) => !json.scripts?.[k]);
  if (!add.length) return null;
  const m = pkg.match(/"scripts"\s*:\s*\{(\r?\n?)([ \t]*)/);
  if (!m || m.index === undefined) return null;
  const nl = m[1] || '';
  const indent = m[2] || '';
  const at = m.index + m[0].length;
  const empty = !json.scripts || !Object.keys(json.scripts).length;
  const lines = add.map(([k, v]) => `"${k}": "${v}"`).join(`,${nl || ' '}${indent}`);
  return pkg.slice(0, at) + lines + (empty ? '' : `,${nl || ' '}${indent}`) + pkg.slice(at);
}

/** All changes that bring a repo up to the kit; [] when it already has everything. */
export function kitChanges(paths: Iterable<string>, packageJson: string | null): FileChange[] {
  const missing = new Set(missingKitFiles(paths));
  const out: FileChange[] = KIT_FILES.filter((f) => missing.has(f.path)).map((f) => ({ path: f.path, content: f.content }));
  const pkg = packageJson === null ? null : withDocScript(packageJson);
  if (pkg) out.push({ path: 'package.json', content: pkg });
  return out;
}

/** The project's Web Automation Document PDF in the repo, if it has been built. */
export function docPdfPath(paths: Iterable<string>): string | undefined {
  return [...paths].find((p) => /^docs\/automation\/[^/]+-Web-Automation-Document\.pdf$/.test(p));
}

/**
 * Adds the missing kit files to the project's default branch in one commit. Only new files and one npm script,
 * nothing of the team's is changed. Returns the commit sha, or undefined when nothing was missing.
 */
export async function addKit(gh: GitHubClient, p: Project): Promise<{ sha: string; files: string[] } | undefined> {
  const head = await gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
  const tree = await gh.getTree(p.owner, p.repo, head);
  const blobs = tree.filter((t) => t.type === 'blob');
  const pkgEntry = blobs.find((t) => t.path === 'package.json');
  const pkg = pkgEntry ? await gh.getBlobText(p.owner, p.repo, pkgEntry.sha) : null;
  const changes = kitChanges(blobs.map((b) => b.path), pkg);
  if (!changes.length) return undefined;
  const sha = await gh.commitFiles(
    p.owner,
    p.repo,
    p.defaultBranch,
    changes,
    `Add the QA Forge Web Automation Document\n\nRules: docs/automation/RULES.md. Built with \`npm run ${DOC_SCRIPT_NAME}\` and rebuilt by GitHub after every change (${DOC_WORKFLOW_FILE}).\nAdded by QA Forge: only missing files${pkg && changes.some((c) => c.path === 'package.json') ? ' and the npm script' : ''}; nothing of yours was changed.`,
  );
  return { sha, files: changes.map((c) => c.path) };
}

/** The document PDF as bytes, for the Download button. */
export async function fetchDocPdf(gh: GitHubClient, p: Project): Promise<{ name: string; bytes: Uint8Array } | undefined> {
  const head = await gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
  const tree = await gh.getTree(p.owner, p.repo, head);
  const path = docPdfPath(tree.filter((t) => t.type === 'blob').map((t) => t.path));
  const entry = path ? tree.find((t) => t.path === path) : undefined;
  if (!path || !entry) return undefined;
  return { name: path.split('/').pop() as string, bytes: await gh.getBlobBytes(p.owner, p.repo, entry.sha) };
}
