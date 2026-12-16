import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { ascii, buildStepDocPdf } from '../../src/core/pdf';
import type { Draft, Step } from '../../src/core/steps';
import { draftToTestCase, nextCaseId, suggestMeta } from '../../src/core/testcase';
import schema from '../fixtures/testcase.schema.json';

const role = (r: string, name: string) => ({ kind: 'role' as const, role: r, name, unique: true });
const step = (p: Partial<Step>, i: number): Step => ({ id: `s${i}`, idx: i, type: 'click', url: 'https://lego.test/saudi-en/', ts: i, ...p });

const draft: Draft = {
  id: 'd1',
  projectId: 'tester/Lego_QA_Forge',
  page: 'home',
  feature: 'banner',
  title: '',
  status: 'review',
  startUrl: 'https://lego.test/saudi-en/',
  steps: [
    step({ type: 'navigate' }, 1),
    step({ type: 'click', locator: role('button', 'Accept Necessary Cookies') }, 2),
    step({ type: 'click', locator: role('link', 'Shop now'), note: 'hero banner should open the offers page' }, 3),
    step({ type: 'assert', check: 'visible', locator: role('heading', 'Brick Friday') }, 4),
  ],
  createdAt: 0,
  updatedAt: 0,
};

describe('test case from a recording', () => {
  it('allocates TC-<PAGE>-<FEATURE>-<NNN>, numbered per page + feature; old ids do not take numbers', () => {
    expect(nextCaseId('home', ['TC-HOME-001', 'TC-HOME-006', 'TC-HOME-SEARCH-002', 'TC-SEARCH-003'], 'search')).toBe('TC-HOME-SEARCH-003');
    expect(nextCaseId('home', ['TC-HOME-SEARCH-002'], 'banner')).toBe('TC-HOME-BANNER-001');
    expect(nextCaseId('Click & Collect', [])).toBe('TC-CLICKCOLLECT-GEN-001');
    expect(nextCaseId('search', [], 'search')).toBe('TC-SEARCH-GEN-001');
    expect(nextCaseId('pdp', [], 'NA')).toBe('TC-PDP-GEN-001');
    expect(nextCaseId('home', [], 'add-to-cart-from-a-very-long-name')).toBe('TC-HOME-ADDTOCARTFRO-001');
  });

  it('suggests title and expected from actions and checks', () => {
    expect(suggestMeta(draft)).toEqual({ title: 'Banner on the home page', expected: 'heading "Brick Friday" is visible' });
    // Landing pages read as expectations too.
    const withLanding = { ...draft, steps: [...draft.steps, step({ type: 'landed', url: 'https://lego.test/saudi-en/adults-gifts', value: 'ADULTS GIFTS', pageKind: 'category' }, 5)] };
    expect(suggestMeta(withLanding).expected).toBe('lands on category page "ADULTS GIFTS"; heading "Brick Friday" is visible');
  });

  it('produces JSON that passes the template schema', () => {
    const tc = draftToTestCase(draft, { title: 'Hero banner opens offers page', page: 'home', feature: 'banner', priority: 'p1', suites: ['sanity', 'regression'], expected: 'Offers page opens', preconditions: [] }, 'TC-HOME-007');
    expect(tc.steps).toEqual([
      'Open /saudi-en/',
      'Click button "Accept Necessary Cookies"',
      'Click link "Shop now" (hero banner should open the offers page)',
      'Check: heading "Brick Friday" is visible',
    ]);
    expect(tc.automation).toBe('automated');
    const validate = new Ajv({ allErrors: true }).compile(schema);
    // spec is required for automated cases in the repo; M4 adds it when it writes the Playwright test.
    expect(validate({ ...tc, spec: 'tests/home/home.spec.ts' }), JSON.stringify(validate.errors)).toBe(true);
  });

  it('marks recordings with manual steps as manual', () => {
    const d = { ...draft, steps: [...draft.steps, step({ type: 'manual', instruction: 'Enter the OTP' }, 5)] };
    const tc = draftToTestCase(d, { title: 'x y z', page: 'checkout', feature: 'otp', priority: 'p0', suites: ['sanity'], expected: 'ok', preconditions: [] }, 'TC-CHECKOUT-002');
    expect(tc.automation).toBe('manual');
    expect(tc.steps).toContain('Manual: Enter the OTP');
  });
});

describe('PDF step document', () => {
  // 1×1 white JPEG
  const jpeg =
    'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

  it('builds a multi-step PDF with images and page numbers', () => {
    const d = { ...draft, steps: draft.steps.map((s) => ({ ...s, screenshotId: `shot${s.idx}` })) };
    const shots = Object.fromEntries(d.steps.map((s) => [s.screenshotId!, jpeg]));
    const pdf = buildStepDocPdf({ draft: d, title: 'Hero banner', projectName: 'LEGO KSA', shots });
    const out = pdf.output();
    expect(out.startsWith('%PDF-')).toBe(true);
    expect(out).toContain('Hero banner');
    expect(out).toContain('Click link \\"Shop now\\"'.replace(/\\/g, '')); // text is in the content stream
    expect(pdf.getNumberOfPages()).toBeGreaterThanOrEqual(1);
  });

  it('keeps text drawable by the built-in Latin font', () => {
    expect(ascii('Click “Shop now” — العربية…')).toBe('Click "Shop now" - ???????...');
  });
});

describe('one-test-case fields (title, scenario, description, priority, steps, test data, expected)', () => {
  const recorded: Draft = {
    ...draft,
    steps: [
      step({ type: 'navigate' }, 1),
      step({ type: 'fill', locator: role('combobox', 'Enter Keyword or Item'), value: 'Game Boy' }, 2),
      step({ type: 'fill', locator: role('textbox', 'Password'), masked: true, value: '' }, 3),
      step({ type: 'press', locator: role('combobox', 'Enter Keyword or Item'), value: 'Enter' }, 4),
      step({ type: 'landed', url: 'https://lego.test/saudi-en/search/Game%20Boy', value: "Search results for: 'Game Boy'", pageKind: 'search results' }, 5),
    ],
    transcript: [{ atMs: 1000, text: 'Searching by full product name should list that product.', stepIdx: 2 }],
  };

  it('pre-fills every field from the recording', async () => {
    const { defaultMeta } = await import('../../src/core/testcase');
    const m = defaultMeta(recorded);
    expect(m.title).toBe('Banner on the home page');
    expect(m.scenario).toMatch(/^Verify that the user lands on search results page/);
    expect(m.description).toBe('Searching by full product name should list that product.');
    expect(m.priority).toBe('p1');
    expect(m.steps[1]).toBe('Type "Game Boy" into combobox "Enter Keyword or Item"');
    expect(m.testData).toEqual({ enterKeywordOrItem: 'Game Boy' }); // never the password
  });

  it('writes the fields into a schema-valid test case', async () => {
    const { defaultMeta } = await import('../../src/core/testcase');
    const m = { ...defaultMeta(recorded), steps: ['Open the home page', 'Search "Retro Camera"', ''], testData: { enterKeywordOrItem: 'Retro Camera' } };
    const tc = draftToTestCase(recorded, m, 'TC-SEARCH-004');
    expect(tc).toMatchObject({ scenario: expect.any(String), description: expect.any(String), steps: ['Open the home page', 'Search "Retro Camera"'], testData: { enterKeywordOrItem: 'Retro Camera' } });
    const validate = new Ajv({ allErrors: true }).compile(schema);
    expect(validate({ ...tc, spec: 'tests/search/tc-search-004.spec.ts' }), JSON.stringify(validate.errors)).toBe(true);
  });

  it('uses edited test data in the generated test', async () => {
    const { defaultMeta } = await import('../../src/core/testcase');
    const { generate } = await import('../../src/core/codegen');
    const m = { ...defaultMeta(recorded), testData: { enterKeywordOrItem: 'Retro Camera' } };
    const out = generate(recorded, draftToTestCase(recorded, m, 'TC-SEARCH-004'), 'https://lego.test');
    const data = JSON.parse(out.files.find((f) => f.kind === 'data')!.content);
    expect(data.recorded['TC-SEARCH-004']).toEqual({ enterKeywordOrItem: 'Retro Camera' });
    expect(out.files.find((f) => f.kind === 'spec')!.content).toContain('.fill(d.enterKeywordOrItem)');
  });
});
