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
  it('allocates the next id per page', () => {
    expect(nextCaseId('home', ['TC-HOME-001', 'TC-HOME-006', 'TC-SEARCH-003'])).toBe('TC-HOME-007');
    expect(nextCaseId('Click & Collect', [])).toBe('TC-CLICKCOLLECT-001');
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
