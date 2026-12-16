/**
 * Phase 3.7: retire or edit a test case from the Library, in ONE commit, so testers never edit GitHub by hand.
 *  - Retire: the case file goes; its spec too when the spec holds only this test (a shared spec is left, with a
 *    note); the id leaves suites.json, the AI test data and the project file.
 *  - Edit: the case's fields change; in a spec of its own the test title and tags follow.
 */
import type { FileChange, GitHubClient } from './github';
import { str } from './codegen';
import type { Priority, Project, SuiteTag, TestCase } from './types';

export type CaseEdit = Partial<Pick<TestCase, 'title' | 'steps' | 'expected' | 'priority' | 'suites' | 'preconditions' | 'notes'>>;
export interface CaseChange {
  changes: FileChange[];
  /** Things the tester should know (a shared spec left alone, steps not regenerated…). */
  notes: string[];
  message: string;
}

const SUITE_TAGS = ['sanity', 'smoke', 'regression'];

/** Ids of the tests in a spec file (from their titles). */
export function testIdsIn(spec: string): Set<string> {
  const ids = new Set<string>();
  for (const m of spec.matchAll(/\btest(?:\.\w+)?\(\s*["'`](TC-[A-Z0-9]+(?:-[A-Z0-9]+)*-\d{3})\b/g)) ids.add(m[1]);
  return ids;
}
/** The spec holds only this test: it can be deleted / its title and tags changed safely. */
export const ownsSpec = (spec: string, id: string): boolean => {
  const ids = testIdsIn(spec);
  return ids.size === 1 && ids.has(id);
};

/** suites.json without this id in any suite's grep (a suite that was only this id is removed). */
export function suitesWithout(text: string, id: string): string | null {
  const j = JSON.parse(text) as { suites?: Record<string, { grep?: string }> };
  let changed = false;
  for (const [name, s] of Object.entries(j.suites ?? {})) {
    if (!s.grep) continue;
    const parts = s.grep.split('|');
    const kept = parts.filter((p) => p.trim() !== id);
    if (kept.length === parts.length) continue;
    changed = true;
    if (kept.length) s.grep = kept.join('|');
    else delete j.suites![name];
  }
  return changed ? `${JSON.stringify(j, null, 2)}\n` : null;
}

/** Remove every array entry equal to the id (e.g. "excluded" in the project file). */
function dropId(v: unknown, id: string): { v: unknown; changed: boolean } {
  if (Array.isArray(v)) {
    let changed = false;
    const out = v.filter((x) => (x === id ? ((changed = true), false) : true)).map((x) => {
      const r = dropId(x, id);
      changed ||= r.changed;
      return r.v;
    });
    return { v: out, changed };
  }
  if (v && typeof v === 'object') {
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      const r = dropId(x, id);
      changed ||= r.changed;
      out[k] = r.v;
    }
    return { v: out, changed };
  }
  return { v, changed: false };
}

async function reader(gh: GitHubClient, p: Project): Promise<(path: string) => Promise<string | undefined>> {
  const head = await gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
  const tree = await gh.getTree(p.owner, p.repo, head);
  const blobs = new Map(tree.filter((t) => t.type === 'blob').map((t) => [t.path, t.sha]));
  return async (path) => {
    const sha = blobs.get(path);
    return sha ? gh.getBlobText(p.owner, p.repo, sha) : undefined;
  };
}

export async function retireChanges(gh: GitHubClient, p: Project, tc: Pick<TestCase, 'id' | 'title' | 'spec'> & { path: string }): Promise<CaseChange> {
  const read = await reader(gh, p);
  const changes: FileChange[] = [{ path: tc.path, content: null }];
  const notes: string[] = [];
  if (tc.spec) {
    const spec = await read(tc.spec);
    if (spec && ownsSpec(spec, tc.id)) changes.push({ path: tc.spec, content: null });
    else if (spec) notes.push(`${tc.spec} has other tests too, so it was left as it is: remove the "${tc.id}" test from it by hand (or ask the healer).`);
  }
  const suites = await read('suites.json');
  const s2 = suites ? suitesWithout(suites, tc.id) : null;
  if (s2) changes.push({ path: 'suites.json', content: s2 });
  for (const path of ['test-data/data.json', 'qa-forge.project.json']) {
    const text = await read(path);
    if (!text) continue;
    try {
      const j = JSON.parse(text) as Record<string, unknown>;
      let changed = false;
      if (path === 'test-data/data.json' && j.ai && typeof j.ai === 'object' && tc.id in (j.ai as object)) {
        delete (j.ai as Record<string, unknown>)[tc.id];
        changed = true;
      }
      const r = dropId(j, tc.id);
      if (changed || r.changed) changes.push({ path, content: `${JSON.stringify(r.v, null, 2)}\n` });
    } catch {
      /* not JSON: leave it */
    }
  }
  return { changes, notes, message: `Retire ${tc.id} ${tc.title}\n\nRetired in QA Forge (Library). The plan files keep it for history.\nFiles: ${changes.map((c) => c.path).join(', ')}` };
}

/** The spec with this test's title and tags changed (only in a spec of its own). */
export function specEdited(spec: string, id: string, before: Pick<TestCase, 'title' | 'priority' | 'suites'>, after: Pick<TestCase, 'title' | 'priority' | 'suites'>): string {
  let out = spec;
  if (after.title !== before.title) {
    // recorded specs quote with ' (codegen str), AI-planned ones with " (JSON): keep the spec's own style
    for (const [q, quote] of [[str(`${id} ${before.title}`), str], [JSON.stringify(`${id} ${before.title}`), JSON.stringify]] as const) {
      if (out.includes(q)) {
        out = out.replace(q, quote(`${id} ${after.title}`));
        break;
      }
    }
  }
  if (after.priority !== before.priority || after.suites.join() !== before.suites.join()) {
    out = out.replace(/\{\s*tag:\s*\[([^\]]*)\]\s*\}/, (_m, inner: string) => {
      const tags = [...inner.matchAll(/["'](@[^"']+)["']/g)].map((m) => m[1]);
      const rest = tags.filter((t) => !SUITE_TAGS.includes(t.slice(1)) && !/^@p[0-3]$/.test(t));
      const next = [...after.suites.map((s) => `@${s}`), ...rest, `@${after.priority}`];
      const quote = inner.includes('"') ? JSON.stringify : str;
      return `{ tag: [${[...new Set(next)].map((t) => quote(t)).join(', ')}] }`;
    });
  }
  return out;
}

export async function editChanges(gh: GitHubClient, p: Project, tc: TestCase & { path: string }, edit: CaseEdit): Promise<CaseChange> {
  const read = await reader(gh, p);
  const raw = await read(tc.path);
  if (!raw) throw new Error(`${tc.path} is not in the repository any more (refresh the Library).`);
  const cur = JSON.parse(raw) as TestCase;
  const clean: CaseEdit = {
    ...edit,
    ...(edit.title !== undefined ? { title: edit.title.trim() } : {}),
    ...(edit.steps ? { steps: edit.steps.map((s) => s.trim()).filter(Boolean) } : {}),
  };
  if (clean.title !== undefined && !clean.title) throw new Error('The title cannot be empty.');
  if (clean.steps && !clean.steps.length) throw new Error('A test case needs at least one step.');
  const next: TestCase = { ...cur, ...clean };
  const changes: FileChange[] = [{ path: tc.path, content: `${JSON.stringify(next, null, 2)}\n` }];
  const notes: string[] = [];
  if (cur.spec) {
    const spec = await read(cur.spec);
    if (spec && ownsSpec(spec, cur.id)) {
      const s2 = specEdited(spec, cur.id, cur as Required<Pick<TestCase, 'title' | 'priority' | 'suites'>>, next);
      if (s2 !== spec) changes.push({ path: cur.spec, content: s2 });
    } else if (spec && (next.title !== cur.title || next.priority !== cur.priority || next.suites.join() !== cur.suites.join())) {
      notes.push(`${cur.spec} has other tests too: change the "${cur.id}" test's title / tags there by hand if needed.`);
    }
    if (clean.steps && clean.steps.join('\n') !== cur.steps.join('\n')) notes.push('The steps of the Playwright test were not changed: automate it again (🤖) if the test should follow the new steps.');
  }
  return { changes, notes, message: `Edit ${cur.id} ${next.title}\n\nEdited in QA Forge (Library).\nFiles: ${changes.map((c) => c.path).join(', ')}` };
}

export const PRIORITIES: Priority[] = ['p0', 'p1', 'p2'];
export const SUITES: SuiteTag[] = ['sanity', 'smoke', 'regression'];
