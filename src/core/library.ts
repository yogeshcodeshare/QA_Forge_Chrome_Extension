import type { Priority, SuitesFile, TestCase } from './types';

/** Tags a test case carries in its Playwright test (template convention). */
export function tagsOf(tc: TestCase): string[] {
  return [...tc.suites.map((s) => `@${s}`), `@${tc.page}`, `@${tc.feature}`, `@${tc.priority}`, ...(tc.login ? ['@auth'] : [])];
}

/**
 * Does a case belong to a suite? Suites are Playwright `--grep` regexes matched
 * against "title + tags", the same string Playwright matches against.
 * Manual cases never run, but they are still "in" a suite for planning.
 */
export function matchesGrep(tc: TestCase, grep: string): boolean {
  let re: RegExp;
  try {
    re = new RegExp(grep);
  } catch {
    return false;
  }
  return re.test(`${tc.id} ${tc.title} ${tagsOf(tc).join(' ')}`);
}

export function casesInSuite(cases: TestCase[], suites: SuitesFile, name: string): TestCase[] {
  const def = suites.suites[name];
  return def ? cases.filter((tc) => matchesGrep(tc, def.grep)) : [];
}

export type GroupBy = 'page' | 'feature' | 'suite';

export interface Group {
  key: string;
  cases: TestCase[];
}

const byId = (a: TestCase, b: TestCase): number => a.id.localeCompare(b.id, undefined, { numeric: true });

export function groupCases(cases: TestCase[], by: GroupBy, suites?: SuitesFile): Group[] {
  const map = new Map<string, TestCase[]>();
  const add = (key: string, tc: TestCase): void => {
    const list = map.get(key) ?? [];
    list.push(tc);
    map.set(key, list);
  };

  if (by === 'suite') {
    const names = suites ? Object.keys(suites.suites) : [];
    for (const name of names) for (const tc of casesInSuite(cases, suites!, name)) add(name, tc);
    for (const tc of cases) if (!names.some((n) => matchesGrep(tc, suites!.suites[n].grep))) add('(no suite)', tc);
  } else {
    for (const tc of cases) add(by === 'page' ? tc.page : tc.feature, tc);
  }

  return [...map.entries()]
    .map(([key, list]) => ({ key, cases: list.sort(byId) }))
    .sort((a, b) => (a.key === '(no suite)' ? 1 : b.key === '(no suite)' ? -1 : a.key.localeCompare(b.key)));
}

export interface Filter {
  text?: string;
  priorities?: Priority[];
  automation?: 'all' | 'automated' | 'manual';
}

export function filterCases(cases: TestCase[], f: Filter): TestCase[] {
  const q = f.text?.trim().toLowerCase();
  return cases.filter((tc) => {
    if (f.priorities?.length && !f.priorities.includes(tc.priority)) return false;
    if (f.automation === 'automated' && tc.automation !== 'automated') return false;
    if (f.automation === 'manual' && tc.automation === 'automated') return false;
    if (q) {
      const hay = `${tc.id} ${tc.title} ${tc.page} ${tc.feature} ${tc.expected}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export interface Stats {
  total: number;
  automated: number;
  manual: number;
  /** G4: imported / proposed, not automated yet. */
  planned: number;
  suites: number;
  byPage: { page: string; count: number }[];
}

export function stats(cases: TestCase[], suites: SuitesFile): Stats {
  const pages = new Map<string, number>();
  for (const tc of cases) pages.set(tc.page, (pages.get(tc.page) ?? 0) + 1);
  return {
    total: cases.length,
    automated: cases.filter((c) => c.automation === 'automated').length,
    manual: cases.filter((c) => c.automation === 'manual').length,
    planned: cases.filter((c) => c.automation === 'planned').length,
    suites: Object.keys(suites.suites).length,
    byPage: [...pages.entries()].map(([page, count]) => ({ page, count })).sort((a, b) => b.count - a.count),
  };
}

export interface GroupSummary {
  key: string;
  total: number;
  automated: number;
  manual: number;
  /** "p0 3 · p1 2" */
  priorities: string;
}

/** What a name card shows: how many cases, how many run by themselves, priorities. */
export function summarize(g: Group): GroupSummary {
  const automated = g.cases.filter((c) => c.automation === 'automated').length;
  const prio = new Map<string, number>();
  for (const c of g.cases) prio.set(c.priority, (prio.get(c.priority) ?? 0) + 1);
  return {
    key: g.key,
    total: g.cases.length,
    automated,
    manual: g.cases.length - automated,
    priorities: [...prio.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([p, n]) => `${p} ${n}`).join(' · '),
  };
}

export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
