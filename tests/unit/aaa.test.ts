import { describe, expect, it } from 'vitest';
import { aaaSections, hasAaa } from '../../src/core/aaa';
import { generate } from '../../src/core/codegen';
import { generateSpec, type PlanStep } from '../../src/ai/plan';
import { draftToTestCase } from '../../src/core/testcase';
import { legoMeta, legoSearchDraft } from './codegen.test';

const order = (spec: string): string[] => [...spec.matchAll(/\/\/ (Arrange|Act|Assert)\b/g)].map((m) => m[1]);

describe('AAA (Arrange / Act / Assert) in every generated test — GAP-12', () => {
  it('splits steps: leading setup = Arrange, actions = Act, trailing checks = Assert', () => {
    const r = aaaSections(['setup', 'setup', 'action', 'action', 'check', 'check']);
    expect(r.map((x) => x.section)).toEqual(['Arrange', 'Arrange', 'Act', 'Act', 'Assert', 'Assert']);
    expect(r.some((x) => x.guard)).toBe(false);
  });
  it('a check in the middle of the flow stays in Act as a guard check (no going back and forth)', () => {
    const r = aaaSections(['setup', 'action', 'check', 'action', 'check']);
    expect(r.map((x) => x.section)).toEqual(['Arrange', 'Act', 'Act', 'Act', 'Assert']);
    expect(r[2].guard).toBe(true);
  });
  it('a test that only opens a page: opening it is the Act', () => {
    expect(aaaSections(['setup', 'check']).map((x) => x.section)).toEqual(['Act', 'Assert']);
  });
  it('a navigation after the first action is an action', () => {
    expect(aaaSections(['setup', 'action', 'setup', 'check']).map((x) => x.section)).toEqual(['Arrange', 'Act', 'Act', 'Assert']);
  });

  it('recorded tests have Arrange → Act → Assert, once each, in that order', () => {
    const tc = draftToTestCase(legoSearchDraft, legoMeta, 'TC-SEARCH-090');
    const spec = generate(legoSearchDraft, tc, 'https://lego.saudiblocks.com').files.find((f) => f.kind === 'spec')!.content;
    expect(order(spec)).toEqual(['Arrange', 'Act', 'Assert']);
    expect(hasAaa(spec)).toBe(true);
    // opening the page and closing the cookie banner are the arrangement
    expect(spec.indexOf('Accept Necessary Cookies'.replace(/ /g, ''))).toBeLessThan(0); // locator key, not text, sanity
    expect(spec.slice(spec.indexOf('// Arrange'), spec.indexOf('// Act'))).toMatch(/goto[\s\S]*click/);
  });

  it('AI-planned tests have Arrange → Act → Assert too', () => {
    const plan: PlanStep[] = [
      { do: 'open', path: '/', say: 'Open the home page' },
      { do: 'fill', field: 'Search', value: 'camera', say: 'Type camera' },
      { do: 'press', key: 'Enter', say: 'Press Enter' },
      { do: 'pageKind', kind: 'search', say: 'A search page shows' },
    ] as PlanStep[];
    const spec = generateSpec({ id: 'TC-HOME-SEARCH-090', title: 't', page: 'home', feature: 'search', priority: 'p1', suites: ['regression'], section: 's', scenarioNo: '1.1', plan });
    expect(order(spec)).toEqual(['Arrange', 'Act', 'Assert']);
  });

  it('hasAaa spots specs without the three sections', () => {
    expect(hasAaa("test('x', async () => {\n  // Arrange\n  // Act\n  // Assert\n});")).toBe(true);
    expect(hasAaa("test('x', async () => { await page.goto('/'); });")).toBe(false);
    expect(hasAaa("test('x', async () => {\n  // Assert\n  // Act\n  // Arrange\n});")).toBe(false);
  });
});

describe('long flows get more time', () => {
  it('a plan that opens 3+ pages is marked test.slow()', () => {
    // Arrange
    const plan = [
      { do: 'open', path: '/', say: 'Open home' },
      { do: 'openAnyProduct', say: 'Open a product' },
      { do: 'openAnyProduct', say: 'Open another' },
      { do: 'sectionShowsOpened', section: 'Recently Viewed', say: 'Check' },
    ] as PlanStep[];
    // Act
    const spec = generateSpec({ id: 'TC-PDP-RV-090', title: 't', page: 'pdp', feature: 'rv', priority: 'p1', suites: ['regression'], section: 's', scenarioNo: '1.1', plan });
    // Assert
    expect(spec).toContain('test.slow();');
  });
});
