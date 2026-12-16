/**
 * One-time rename of old ids (TC-HOME-007) to TC-<PAGE>-<FEATURE>-<NNN> (TC-HOME-SEARCH-001), in ONE commit:
 * the case files move, their specs are renamed, and every mention of the old id (test titles, plans,
 * test data, the project file, other cases) is replaced. Each case keeps its old id in "legacyId".
 */
import type { FileChange, GitHubClient } from './github';
import { ID_RE } from './caseId';
import { nextCaseId } from './testcase';
import type { Project, TestCase } from './types';
import { SCHEMA_PATH, schemaUpdate } from './schemaSync';

const OLD = /^TC-[A-Z0-9]+-\d{3}$/;
export const isOldId = (id: string): boolean => OLD.test(id);

/** old id → new id, numbered per page + feature in the order of the old numbers. */
export function renamePlan(cases: Pick<TestCase, 'id' | 'page' | 'feature'>[]): Map<string, string> {
  const map = new Map<string, string>();
  const taken = cases.filter((c) => !isOldId(c.id)).map((c) => c.id);
  for (const c of [...cases].filter((x) => isOldId(x.id)).sort((a, b) => a.id.localeCompare(b.id))) {
    const id = nextCaseId(c.page, taken, c.feature);
    taken.push(id);
    map.set(c.id, id);
  }
  return map;
}

/** Replace every whole old id in a text (both upper-case ids and lower-case spec file names). */
export function replaceIds(text: string, map: Map<string, string>): string {
  if (!map.size) return text;
  const re = new RegExp(`\\b(${[...map.keys()].join('|')})\\b`, 'gi');
  return text.replace(re, (m) => {
    const n = map.get(m.toUpperCase())!;
    return m === m.toLowerCase() ? n.toLowerCase() : n;
  });
}

const TEXT = /\.(json|ts|md|ya?ml|txt|csv)$/i;

export async function renameChanges(gh: GitHubClient, p: Project): Promise<{ changes: FileChange[]; map: Map<string, string> }> {
  const head = await gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
  const tree = (await gh.getTree(p.owner, p.repo, head)).filter((t) => t.type === 'blob');
  const read = (sha: string): Promise<string> => gh.getBlobText(p.owner, p.repo, sha);
  const casesT = tree.filter((t) => /^testcases\/.+\.json$/.test(t.path) && !t.path.endsWith('.schema.json'));
  const cases: (TestCase & { path: string })[] = [];
  for (const t of casesT) {
    try {
      const c = JSON.parse(await read(t.sha)) as TestCase;
      if (c.id && ID_RE.test(c.id)) cases.push({ ...c, path: t.path });
    } catch {
      /* not a case */
    }
  }
  const map = renamePlan(cases);
  const changes: FileChange[] = [];
  if (!map.size) return { changes, map };
  const moved = new Set<string>();
  // Phase 2.7: never overwrite a file that is already there (a new name that is taken stops the rename)
  const exists = new Set(tree.map((t) => t.path));
  const target = (oldPath: string, newPath: string): void => {
    if (newPath !== oldPath && exists.has(newPath)) throw new Error(`Rename stopped: ${newPath} already exists in the repository. Nothing was changed.`);
  };
  for (const c of cases) {
    const nid = map.get(c.id);
    if (!nid) continue;
    const { path, ...tc } = c;
    const spec = tc.spec ? replaceIds(tc.spec, map) : undefined;
    const next: TestCase = { ...(JSON.parse(replaceIds(JSON.stringify(tc), map)) as TestCase), id: nid, legacyId: c.id, ...(spec ? { spec } : {}) };
    const np = path.replace(/[^/]+\.json$/, `${nid}.json`);
    target(path, np);
    changes.push({ path: path, content: null }, { path: np, content: `${JSON.stringify(next, null, 2)}\n` });
    moved.add(path);
    if (tc.spec && spec && spec !== tc.spec) {
      const s = tree.find((t) => t.path === tc.spec);
      if (s) {
        target(tc.spec, spec);
        changes.push({ path: tc.spec, content: null }, { path: spec, content: replaceIds(await read(s.sha), map) });
        moved.add(tc.spec);
      }
    }
  }
  // every other text file that mentions an old id: plans, test data, the project file, other cases, specs
  for (const t of tree) {
    if (moved.has(t.path) || !TEXT.test(t.path) || /^(node_modules|\.git|test-results|playwright-report)\//.test(t.path)) continue;
    // Phase 2.7: suites.json too (the run lists name tests by id)
    if (!/^(tests|specs|test-data|testcases|docs|recordings)\/|^qa-forge\.project\.json$|^suites\.json$/.test(t.path)) continue;
    const text = await read(t.sha);
    const out = replaceIds(text, map);
    if (out !== text) changes.push({ path: t.path, content: out });
  }
  const schema = tree.find((t) => t.path === SCHEMA_PATH);
  const upd = schema ? schemaUpdate(await read(schema.sha)) : null;
  if (upd) changes.push({ path: SCHEMA_PATH, content: upd });
  return { changes, map };
}
