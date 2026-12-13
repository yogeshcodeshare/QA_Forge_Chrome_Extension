import type { GitHubClient } from './github';
import { specToCases, type SpecCase } from './specPlan';
import type { Project, TestCase } from './types';

/**
 * Which of the chosen test cases can run inside this Chrome (plan 1C): read their specs (and test data)
 * from the project repo and turn them back into plan steps. The others need the runner or GitHub.
 */
export async function loadTabCases(gh: GitHubClient, p: Project, cases: TestCase[]): Promise<{ runnable: SpecCase[]; notHere: { id: string; title: string; reason: string }[] }> {
  const head = await gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
  const tree = await gh.getTree(p.owner, p.repo, head);
  const sha = new Map(tree.map((t) => [t.path, t.sha]));
  const read = async (path: string): Promise<string | null> => (sha.has(path) ? gh.getBlobText(p.owner, p.repo, sha.get(path)!) : null);
  const dataRaw = await read('test-data/data.json');
  const data = ((dataRaw ? (JSON.parse(dataRaw) as { ai?: Record<string, Record<string, string>> }) : {}).ai ?? {}) as Record<string, Record<string, string>>;

  const runnable: SpecCase[] = [];
  const notHere: { id: string; title: string; reason: string }[] = [];
  const specs = new Map<string, SpecCase[]>();
  for (const tc of cases) {
    if (tc.login) {
      notHere.push({ id: tc.id, title: tc.title, reason: 'needs the test account (runs with the runner or in GitHub)' });
      continue;
    }
    if (!tc.spec) {
      notHere.push({ id: tc.id, title: tc.title, reason: 'no Playwright test yet' });
      continue;
    }
    if (!specs.has(tc.spec)) {
      const code = await read(tc.spec);
      specs.set(tc.spec, code ? specToCases(code, data) : []);
    }
    const c = specs.get(tc.spec)!.find((x) => x.id === tc.id);
    if (!c) notHere.push({ id: tc.id, title: tc.title, reason: 'hand-written Playwright test (runs with the runner or in GitHub)' });
    else if (c.unsupported) notHere.push({ id: tc.id, title: tc.title, reason: c.unsupported });
    else runnable.push(c);
  }
  return { runnable, notHere };
}
