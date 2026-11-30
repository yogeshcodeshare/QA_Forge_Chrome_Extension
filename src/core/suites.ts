import type { GitHubClient } from './github';
import type { Project, SuitesFile } from './types';

/** Suite names become CLI arguments and workflow inputs: keep them simple. */
export function validSuiteName(name: string): string | null {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) return 'Use lowercase letters, numbers and dashes (e.g. release-sanity).';
  return null;
}

/**
 * Grep for an explicit selection of cases. Playwright matches --grep against the test's
 * title path + tags, and every QA Forge test title starts with its id.
 */
export function grepForIds(ids: string[]): string {
  const sorted = [...new Set(ids)].sort();
  return `\\b(${sorted.join('|')})\\b`;
}

/** Add or replace a suite in suites.json (one commit). Reads the file fresh so other suites are kept. */
export async function saveSuite(gh: GitHubClient, p: Project, name: string, def: { description: string; grep: string }): Promise<string> {
  const err = validSuiteName(name);
  if (err) throw new Error(err);
  const head = await gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
  const tree = await gh.getTree(p.owner, p.repo, head);
  const entry = tree.find((t) => t.path === 'suites.json');
  let file: SuitesFile & { $comment?: string } = { suites: {} };
  if (entry) {
    try {
      file = JSON.parse(await gh.getBlobText(p.owner, p.repo, entry.sha));
    } catch {
      throw new Error('suites.json in the repo is not valid JSON. Fix it on GitHub first.');
    }
  }
  const existed = !!file.suites?.[name];
  const next = { ...file, suites: { ...(file.suites ?? {}), [name]: def } };
  return gh.commitFiles(
    p.owner,
    p.repo,
    p.defaultBranch,
    [{ path: 'suites.json', content: JSON.stringify(next, null, 2) + '\n' }],
    `${existed ? 'Update' : 'Add'} suite "${name}"\n\n${def.description}\ngrep: ${def.grep}`,
  );
}
