/**
 * G4: import a checklist (Excel / CSV) as test cases.
 *
 *   rows (from parseCsv or read-excel-file) → guessMapping (once; saved in testcases/import-mapping.json)
 *   → buildImport (new / already there / problems) → importChanges (testcases/<page>/TC-….json, one commit or PR)
 *
 * Imported cases are "planned" (or "manual" when a person must judge: OTP, CAPTCHA, payment, visual checks).
 * Re-importing the same sheet doesn't duplicate: a row matches an existing case by its original id or its title.
 */
import type { FileChange } from './github';
import { nextCaseId } from './testcase';
import type { Priority, SuiteTag, TestCase } from './types';

export type Cell = string | number | boolean | Date | null | undefined;
export type Sheet = { name: string; rows: Cell[][] };

export const FIELDS = ['sourceId', 'title', 'steps', 'expected', 'priority', 'page', 'feature', 'suites', 'preconditions', 'automation', 'notes'] as const;
export type Field = (typeof FIELDS)[number];

export const FIELD_LABEL: Record<Field, string> = {
  sourceId: 'Your id',
  title: 'Title',
  steps: 'Steps',
  expected: 'Expected result',
  priority: 'Priority',
  page: 'Page / module',
  feature: 'Feature',
  suites: 'Suite',
  preconditions: 'Preconditions',
  automation: 'Manual / automated',
  notes: 'Notes',
};

export interface Mapping {
  sheet?: string;
  /** 1-based row with the column titles. */
  headerRow: number;
  /** field → column title in the sheet. */
  columns: Partial<Record<Field, string>>;
  /** When the sheet has no page column (or a cell is empty). */
  defaultPage: string;
}

/** Column titles people use in checklists (TestRail, Zephyr, Excel templates…), lower-case. */
const SYNONYMS: Record<Field, string[]> = {
  sourceId: ['id', 'test id', 'test case id', 'tc id', 'case id', 'tc no', 'tc #', 'sr no', 's no', 'sl no', 'no', '#', 'key', 'ref'],
  title: ['title', 'test case', 'test case title', 'test case name', 'scenario', 'test scenario', 'summary', 'name', 'check', 'checkpoint', 'description', 'test case description', 'test description'],
  steps: ['steps', 'test steps', 'step', 'steps to reproduce', 'procedure', 'actions', 'action'],
  expected: ['expected', 'expected result', 'expected results', 'expected outcome', 'expected behaviour', 'expected behavior'],
  priority: ['priority', 'severity', 'importance', 'criticality'],
  page: ['page', 'module', 'screen', 'area', 'section', 'component'],
  feature: ['feature', 'functionality', 'sub module', 'submodule', 'category', 'type'],
  suites: ['suite', 'suites', 'test type', 'testing type', 'cycle', 'run in'],
  preconditions: ['precondition', 'preconditions', 'pre-condition', 'pre-conditions', 'prerequisite', 'prerequisites', 'setup'],
  automation: ['automation', 'automated', 'manual/automated', 'execution type', 'automatable', 'automation status'],
  notes: ['notes', 'note', 'comments', 'comment', 'remarks', 'remark'],
};

const norm = (s: string): string => s.toLowerCase().replace(/[_*:]+/g, ' ').replace(/\s+/g, ' ').trim();
export const cellText = (c: Cell): string => (c === null || c === undefined ? '' : c instanceof Date ? c.toISOString().slice(0, 10) : String(c)).replace(/\r\n?/g, '\n').trim();
/** Page names become ids (TC-<PAGE>-001): letters only, like the template's schema wants. */
const pageSlug = (s: string): string => slug(s).replace(/[0-9]+/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '');
export const slug = (s: string): string => s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^(\d)/, 'f$1').slice(0, 40);

/** RFC 4180 CSV (quotes, "" escapes, new lines inside quotes); ; or tab separated sheets too. */
export function parseCsv(text: string): Cell[][] {
  const src = text.replace(/^﻿/, '');
  const first = src.split('\n', 1)[0];
  const sep = [',', ';', '\t'].reduce((best, s) => (first.split(s).length > first.split(best).length ? s : best), ',');
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** The first row (of the first 10) that looks like column titles: the one matching the most known titles. */
export function findHeaderRow(rows: Cell[][]): number {
  let best = 0;
  let bestScore = -1;
  rows.slice(0, 10).forEach((r, i) => {
    const score = r.filter((c) => Object.values(SYNONYMS).some((syn) => syn.includes(norm(cellText(c))))).length;
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best + 1;
}

export function headersOf(rows: Cell[][], headerRow: number): string[] {
  return (rows[headerRow - 1] ?? []).map(cellText);
}

/** First guess of which column is which (the tester can change it). */
export function guessMapping(rows: Cell[][], defaultPage = 'general', sheet?: string): Mapping {
  const headerRow = findHeaderRow(rows);
  const headers = headersOf(rows, headerRow);
  const columns: Partial<Record<Field, string>> = {};
  const used = new Set<string>();
  // Exact synonyms first (in field order, earlier synonyms win), then "contains" matches.
  for (const pass of ['exact', 'contains'] as const) {
    for (const f of FIELDS) {
      if (columns[f]) continue;
      for (const syn of SYNONYMS[f]) {
        const h = headers.find((x) => x && !used.has(x) && (pass === 'exact' ? norm(x) === syn : syn.length > 3 && norm(x).includes(syn)));
        if (h) {
          columns[f] = h;
          used.add(h);
          break;
        }
      }
    }
  }
  return { ...(sheet ? { sheet } : {}), headerRow, columns, defaultPage: pageSlug(defaultPage) || 'general' };
}

export function mapPriority(v: string): Priority | null {
  const s = norm(v);
  if (!s) return null;
  if (/^(p0|0|1|p1 ?critical|critical|blocker|highest|very high|high|urgent|must|s1|sev ?1)$/.test(s) || /\b(critical|blocker|high)\b/.test(s)) return 'p0';
  if (/^(p1|2|medium|normal|major|should|s2|sev ?2|moderate)$/.test(s) || /\b(medium|major|normal)\b/.test(s)) return 'p1';
  if (/^(p2|3|4|5|low|lowest|minor|trivial|could|nice to have|s3|s4|sev ?3)$/.test(s) || /\b(low|minor|trivial)\b/.test(s)) return 'p2';
  return null;
}

export function mapSuites(v: string, priority: Priority): SuiteTag[] {
  const s = norm(v);
  const found = (['sanity', 'smoke', 'regression'] as SuiteTag[]).filter((x) => s.includes(x));
  if (found.length) return found.includes('regression') ? found : [...found, 'regression'];
  return priority === 'p0' ? ['sanity', 'regression'] : ['regression'];
}

/** Checks a person has to do (or that need values only a person can give). */
export const MANUAL = /\b(otp|one[- ]time (password|code)|captcha|recaptcha|payment|pay with|card details|credit card|debit card|upi|bank|email inbox|sms|look and feel|visually|aesthetic|manual(ly)?)\b/i;

export function splitSteps(v: string): string[] {
  const lines = v
    .split(/\n|(?:^|\s)(?=\d{1,2}[.)]\s)/)
    .map((x) => x.replace(/^\s*(step\s*)?\d{1,2}\s*[.):-]\s*/i, '').replace(/^[-•*]\s*/, '').trim())
    .filter(Boolean);
  return lines;
}

export interface ImportRow {
  /** 1-based row(s) in the sheet. */
  rows: number[];
  sourceId?: string;
  title: string;
  steps: string[];
  expected: string;
  priority: Priority;
  page: string;
  feature: string;
  suites: SuiteTag[];
  preconditions: string[];
  automation: 'planned' | 'manual';
  notes?: string;
  /** Why it's manual (shown in the preview). */
  manualWhy?: string;
}

export interface ImportPreview {
  fresh: ImportRow[];
  /** Already in the repo (same original id or title): not imported again. */
  existing: { row: ImportRow; id: string }[];
  problems: { rows: number[]; reason: string }[];
}

const idKey = (s: string): string => s.toLowerCase().replace(/\s+/g, '');
const titleKey = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Rows → cases. A row with no title and no id continues the case above (one case over several rows:
 * extra steps / expected lines). Empty rows are skipped; rows without a title are reported.
 */
export function buildImport(rows: Cell[][], m: Mapping, existing: Pick<TestCase, 'id' | 'title' | 'sourceId'>[]): ImportPreview {
  const headers = headersOf(rows, m.headerRow);
  const col = (f: Field): number => (m.columns[f] ? headers.indexOf(m.columns[f]!) : -1);
  const idx = Object.fromEntries(FIELDS.map((f) => [f, col(f)])) as Record<Field, number>;
  const get = (r: Cell[], f: Field): string => (idx[f] >= 0 ? cellText(r[idx[f]]) : '');
  const problems: ImportPreview['problems'] = [];
  const all: ImportRow[] = [];
  let lastPage = '';
  let lastFeature = '';
  if (idx.title < 0) return { fresh: [], existing: [], problems: [{ rows: [m.headerRow], reason: 'Pick the column with the test case titles.' }] };

  for (let i = m.headerRow; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const n = i + 1;
    if (!r.some((c) => cellText(c))) continue;
    const title = get(r, 'title').replace(/\s+/g, ' ');
    const sourceId = get(r, 'sourceId');
    const prev = all.at(-1);
    // A section row ("Home page" alone on its row) sets the page for the rows below, when there's no page column.
    const filled = r.map(cellText).filter(Boolean);
    if (filled.length === 1 && idx.page < 0 && !sourceId && (idx.expected >= 0 || idx.steps >= 0) && filled[0].length <= 60) {
      lastPage = pageSlug(filled[0]) || lastPage;
      lastFeature = '';
      continue;
    }
    if (!title && !sourceId) {
      if (prev && (get(r, 'steps') || get(r, 'expected'))) {
        prev.rows.push(n);
        prev.steps.push(...splitSteps(get(r, 'steps')));
        const e = get(r, 'expected');
        if (e) prev.expected = prev.expected ? `${prev.expected}\n${e}` : e;
        continue;
      }
      problems.push({ rows: [n], reason: 'No title: skipped.' });
      continue;
    }
    if (!title) {
      problems.push({ rows: [n], reason: `"${sourceId}" has no title: skipped.` });
      continue;
    }
    const pageCell = get(r, 'page');
    if (pageCell) lastPage = pageSlug(pageCell) || lastPage;
    const featureCell = get(r, 'feature');
    if (featureCell) lastFeature = slug(featureCell);
    const priorityCell = get(r, 'priority');
    const priority = mapPriority(priorityCell) ?? 'p1';
    if (priorityCell && !mapPriority(priorityCell)) problems.push({ rows: [n], reason: `Priority "${priorityCell}" not understood: used p1.` });
    const page = lastPage || m.defaultPage;
    const steps = splitSteps(get(r, 'steps'));
    const auto = norm(get(r, 'automation'));
    const text = `${title} ${steps.join(' ')} ${get(r, 'expected')}`;
    const manualHit = MANUAL.exec(text)?.[0];
    const manual = /^(manual|no|n|not automatable|manual only)$/.test(auto) || (!/^(automated|auto|yes|y|automatable)$/.test(auto) && !!manualHit);
    const notes = get(r, 'notes');
    all.push({
      rows: [n],
      ...(sourceId ? { sourceId } : {}),
      title,
      steps,
      expected: get(r, 'expected'),
      priority,
      page,
      feature: (featureCell ? slug(featureCell) : lastFeature) || page,
      suites: mapSuites(get(r, 'suites'), priority),
      preconditions: get(r, 'preconditions').split('\n').map((x) => x.trim()).filter(Boolean),
      automation: manual ? 'manual' : 'planned',
      ...(notes ? { notes } : {}),
      ...(manual ? { manualWhy: manualHit ? `mentions "${manualHit.toLowerCase()}"` : 'marked manual in the sheet' } : {}),
    });
  }

  const byId = new Map(existing.filter((e) => e.sourceId).map((e) => [idKey(e.sourceId!), e.id]));
  const byTitle = new Map(existing.map((e) => [titleKey(e.title), e.id]));
  const fresh: ImportRow[] = [];
  const dup: ImportPreview['existing'] = [];
  const seen = new Set<string>();
  for (const row of all) {
    const k = row.sourceId ? `id:${idKey(row.sourceId)}` : `t:${titleKey(row.title)}`;
    if (seen.has(k)) {
      problems.push({ rows: row.rows, reason: `Same ${row.sourceId ? `id "${row.sourceId}"` : `title "${row.title}"`} as a row above: skipped.` });
      continue;
    }
    seen.add(k);
    const hit = (row.sourceId && byId.get(idKey(row.sourceId))) || byTitle.get(titleKey(row.title));
    if (hit) {
      dup.push({ row, id: hit });
      continue;
    }
    if (!row.steps.length) row.steps = [row.title];
    if (!row.expected) {
      row.expected = 'To be confirmed by the tester.';
      problems.push({ rows: row.rows, reason: 'No expected result: saved as "To be confirmed by the tester".' });
    }
    fresh.push(row);
  }
  return { fresh, existing: dup, problems };
}

export const MAPPING_PATH = 'testcases/import-mapping.json';

/** The files to commit: one test case each + the mapping (for the next import). */
export function importChanges(p: ImportPreview, m: Mapping, existingIds: string[], fileName: string, today = new Date()): { changes: FileChange[]; ids: string[] } {
  const ids: string[] = [];
  const changes: FileChange[] = [];
  for (const r of p.fresh) {
    const id = nextCaseId(r.page, [...existingIds, ...ids], r.feature);
    ids.push(id);
    const tc: TestCase = {
      id,
      title: r.title,
      page: r.page,
      feature: r.feature,
      priority: r.priority,
      suites: r.suites,
      automation: r.automation,
      ...(r.preconditions.length ? { preconditions: r.preconditions } : {}),
      steps: r.steps,
      expected: r.expected,
      source: 'checklist-import',
      ...(r.sourceId ? { sourceId: r.sourceId } : {}),
      notes: [`Imported from ${fileName} (row ${r.rows.join(', ')}) on ${today.toISOString().slice(0, 10)}.`, r.manualWhy ? `Manual: ${r.manualWhy}.` : 'Automation planned.', r.notes].filter(Boolean).join(' '),
    };
    changes.push({ path: `testcases/${r.page}/${id}.json`, content: JSON.stringify(tc, null, 2) + '\n' });
  }
  changes.push({ path: MAPPING_PATH, content: JSON.stringify({ ...m, file: fileName, savedAt: today.toISOString() }, null, 2) + '\n' });
  return { changes, ids };
}

/** Coverage on Home and in the report: automated / manual / planned. */
export function coverage(cases: Pick<TestCase, 'automation' | 'page'>[]): { total: number; automated: number; manual: number; planned: number; byPage: { page: string; total: number; automated: number }[] } {
  const by = new Map<string, { total: number; automated: number }>();
  for (const c of cases) {
    const b = by.get(c.page) ?? { total: 0, automated: 0 };
    b.total++;
    if (c.automation === 'automated') b.automated++;
    by.set(c.page, b);
  }
  return {
    total: cases.length,
    automated: cases.filter((c) => c.automation === 'automated').length,
    manual: cases.filter((c) => c.automation === 'manual').length,
    planned: cases.filter((c) => c.automation === 'planned').length,
    byPage: [...by].map(([page, v]) => ({ page, ...v })).sort((a, b) => b.total - a.total),
  };
}
