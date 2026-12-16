import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import readXlsxFile from 'read-excel-file/node';
import { buildImport, coverage, guessMapping, importChanges, mapPriority, parseCsv, splitSteps, type Cell } from '../../src/core/checklist';

const csv = fs.readFileSync(path.join(__dirname, '../fixtures/checklist.csv'), 'utf8');

describe('G4: checklist import', () => {
  it('reads CSV: quotes, "" escapes, new lines inside quotes; ; and tab separated too', () => {
    const rows = parseCsv(csv);
    expect(rows[1]).toEqual(['Sr No', 'Module', 'Test Scenario', 'Test Steps', 'Expected Result', 'Priority', 'Remarks']);
    expect(rows[2][3]).toBe('1. Open lego.saudiblocks.com\n2. Wait for the page');
    expect(rows[5][2]).toBe('Search by product name, with quotes "Game Boy"');
    expect(parseCsv('a;b\r\n1;"x;y"\r\n')).toEqual([['a', 'b'], ['1', 'x;y']]);
    expect(parseCsv('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('finds the title row below a sheet title and guesses the columns', () => {
    const m = guessMapping(parseCsv(csv), 'Home');
    expect(m.headerRow).toBe(2);
    expect(m.columns).toEqual({ sourceId: 'Sr No', title: 'Test Scenario', steps: 'Test Steps', expected: 'Expected Result', priority: 'Priority', page: 'Module', notes: 'Remarks' });
  });

  it('maps priorities and splits steps', () => {
    expect(['High', 'Critical', 'Blocker', 'P0', '1', 'Must'].map(mapPriority)).toEqual(['p0', 'p0', 'p0', 'p0', 'p0', 'p0']);
    expect(['Medium', 'Major', 'p1', '2', 'Normal'].map(mapPriority)).toEqual(['p1', 'p1', 'p1', 'p1', 'p1']);
    expect(['Low', 'Minor', 'P2', '3'].map(mapPriority)).toEqual(['p2', 'p2', 'p2', 'p2']);
    expect(mapPriority('whenever')).toBeNull();
    expect(splitSteps('1. Add a product 2. Apply coupon TEST10')).toEqual(['Add a product', 'Apply coupon TEST10']);
    expect(splitSteps('- Open\n- Click\n\n')).toEqual(['Open', 'Click']);
  });

  it('rows → cases: multi-row cases, manual checks, duplicates, existing cases, problems', () => {
    const rows = parseCsv(csv);
    const p = buildImport(rows, guessMapping(rows), [{ id: 'TC-HOME-001', title: 'Home page loads', sourceId: undefined }]);
    expect(p.existing).toEqual([{ row: expect.objectContaining({ sourceId: 'LEGO-001' }), id: 'TC-HOME-001' }]);
    expect(p.fresh.map((r) => [r.sourceId, r.page, r.priority, r.automation])).toEqual([
      ['LEGO-002', 'home-page', 'p1', 'planned'],
      ['LEGO-003', 'search', 'p0', 'planned'],
      ['LEGO-004', 'search', 'p2', 'planned'],
      ['LEGO-005', 'checkout', 'p0', 'manual'],
      ['LEGO-006', 'checkout', 'p0', 'planned'],
    ]);
    const menu = p.fresh[0];
    expect(menu.rows).toEqual([4, 5]);
    expect(menu.steps).toEqual(['Hover Shop in the header', 'Click Sets by theme']);
    expect(menu.expected).toBe('Mega menu with categories\nTheme page opens');
    expect(p.fresh[3].manualWhy).toBe('mentions "otp"');
    expect(p.fresh[3].notes).toBe('Needs a real phone');
    expect(p.fresh[1].suites).toEqual(['sanity', 'regression']);
    expect(p.fresh[2].suites).toEqual(['regression']);
    expect(p.problems).toEqual([{ rows: [11], reason: 'Same id "LEGO-003" as a row above: skipped.' }]);
  });

  it('re-importing the saved cases adds nothing; files follow the test-case standard', () => {
    const rows = parseCsv(csv);
    const m = guessMapping(rows);
    const first = buildImport(rows, m, []);
    const { changes, ids } = importChanges(first, m, ['TC-SEARCH-004'], 'checklist.csv', new Date('2026-12-13T10:00:00Z'));
    expect(ids).toEqual(['TC-HOMEPAGE-GEN-001', 'TC-HOMEPAGE-GEN-002', 'TC-SEARCH-GEN-001', 'TC-SEARCH-GEN-002', 'TC-CHECKOUT-GEN-001', 'TC-CHECKOUT-GEN-002']);
    const otp = JSON.parse(changes[4].content as string);
    expect(changes[4].path).toBe('testcases/checkout/TC-CHECKOUT-GEN-001.json');
    expect(otp).toMatchObject({ id: 'TC-CHECKOUT-GEN-001', automation: 'manual', source: 'checklist-import', sourceId: 'LEGO-005', priority: 'p0', suites: ['sanity', 'regression'], steps: ['Enter mobile number', 'Enter the OTP'] });
    expect(otp.notes).toBe('Imported from checklist.csv (row 9) on 2026-12-13. Manual: mentions "otp". Needs a real phone');
    expect(changes.at(-1)!.path).toBe('testcases/import-mapping.json');
    const saved = changes.filter((c) => c.path.endsWith('.json') && c.path.includes('TC-')).map((c) => JSON.parse(c.content as string));
    const again = buildImport(rows, m, saved);
    expect(again.fresh).toEqual([]);
    expect(again.existing).toHaveLength(6);
    expect(again.problems).toEqual(first.problems); // the duplicate row is still reported, not listed twice
  });

  it('reads the same checklist from Excel (.xlsx, any sheet)', async () => {
    const sheets = await readXlsxFile(fs.readFileSync(path.join(__dirname, '../fixtures/checklist.xlsx')));
    expect(sheets.map((s) => s.sheet)).toEqual(['Info', 'Checklist']);
    const rows = sheets[1].data as Cell[][];
    const p = buildImport(rows, guessMapping(rows), []);
    expect(p.fresh.map((r) => r.sourceId)).toEqual(['LEGO-001', 'LEGO-002', 'LEGO-003', 'LEGO-004', 'LEGO-005', 'LEGO-006']);
  });

  it('a sheet without a page column: section rows set the page; no title column is a problem', () => {
    const rows: Cell[][] = [['Title', 'Expected'], ['Home page', null], ['Logo shows', 'Logo visible'], ['Cart', null], ['Add to cart', 'Count +1']];
    const p = buildImport(rows, guessMapping(rows, 'misc'), []);
    expect(p.fresh.map((r) => [r.page, r.title])).toEqual([['home-page', 'Logo shows'], ['cart', 'Add to cart']]);
    expect(buildImport(rows, { headerRow: 1, columns: {}, defaultPage: 'x' }, []).problems[0].reason).toMatch(/Pick the column/);
  });

  it('coverage: automated / manual / planned, per page', () => {
    expect(coverage([{ page: 'home', automation: 'automated' }, { page: 'home', automation: 'planned' }, { page: 'cart', automation: 'manual' }])).toEqual({
      total: 3, automated: 1, manual: 1, planned: 1, byPage: [{ page: 'home', total: 2, automated: 1 }, { page: 'cart', total: 1, automated: 0 }],
    });
  });
});

describe('G4: automate an imported case with the planner', () => {
  it('turns the case into a planner topic the runner accepts', async () => {
    const { caseTopic, topicProblem } = await import('../../src/core/plans');
    const t = caseTopic({ id: 'TC-SEARCH-005', title: 'Search by product name, with quotes "Game Boy"', steps: ['Type Game Boy & press Enter?', 'Check results'] });
    expect(t).toBe('TC-SEARCH-005 Search by product name with quotes Game Boy : Type Game Boy press Enter . Check results');
    expect(topicProblem(t)).toBeNull();
    expect(caseTopic({ id: 'TC-X-001', title: 'x'.repeat(300), steps: [] }).length).toBeLessThanOrEqual(160);
  });
});

describe('G4: coverage in the PDF report', () => {
  it('one line for the facts box', async () => {
    const { coverageText } = await import('../../src/core/report');
    expect(coverageText([{ page: 'a', automation: 'automated' }, { page: 'a', automation: 'planned' }, { page: 'b', automation: 'planned' }, { page: 'b', automation: 'manual' }])).toBe('1 of 4 test cases automated (25%) · 2 planned · 1 manual');
  });
});
