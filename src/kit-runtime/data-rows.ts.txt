/**
 * GAP-16: data-driven tests. Rows come from test-data/<name>.csv or test-data/<name>.json (an array), and the
 * spec makes one test per row, so each row passes or fails on its own:
 *
 *   for (const row of dataRows('search-keywords')) {
 *     test(`TC-SEARCH-GEN-005 Search "${row.keyword}" finds ${row.expected}`, { tag: [...] }, async ({ page }) => { … });
 *   }
 */
import * as fs from 'fs';
import * as path from 'path';
import { DataError } from '../utils/errors';

const DIR = path.resolve(__dirname, '../../test-data');

/** Parses CSV with a header row; quoted fields may hold commas, quotes ("") and line breaks. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endCell = (): void => {
    row.push(cell);
    cell = '';
  };
  const endRow = (): void => {
    endCell();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') endCell();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else cell += c;
  }
  if (cell || row.length) endRow();
  const [head, ...body] = rows.filter((r) => r.some((x) => x.trim() !== ''));
  if (!head) return [];
  const keys = head.map((h) => h.trim());
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

export function dataRows(name: string, dir = DIR): Record<string, string>[] {
  const csv = path.join(dir, `${name}.csv`);
  const json = path.join(dir, `${name}.json`);
  if (fs.existsSync(csv)) return parseCsv(fs.readFileSync(csv, 'utf8'));
  if (fs.existsSync(json)) {
    const v = JSON.parse(fs.readFileSync(json, 'utf8')) as unknown;
    if (!Array.isArray(v)) throw new DataError(`test-data/${name}.json should be an array of rows`);
    return v.map((r) => Object.fromEntries(Object.entries(r as Record<string, unknown>).map(([k, x]) => [k, String(x)])));
  }
  throw new DataError(`No test-data/${name}.csv or .json`);
}
