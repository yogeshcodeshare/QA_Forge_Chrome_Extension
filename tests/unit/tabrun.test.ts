// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { checkPlan, generateSpec } from '../../src/ai/plan';
import { findField, findTarget, ruleLandingMatches, ruleVisible } from '../../src/core/rulesDom';
import { specToCases } from '../../src/core/specPlan';

describe('plan 1C: specs back into plan steps (to run them in a Chrome tab group)', () => {
  const { plan } = checkPlan([
    { do: 'open', path: '/saudi-en/', say: 'Open the home page' },
    { do: 'click', text: 'Enter Keyword or Item', say: 'Click the search box' },
    { do: 'fill', field: 'Enter Keyword or Item', value: '{{keyword}}', say: 'Type the keyword' },
    { do: 'press', key: 'Enter', say: 'Press Enter' },
    { do: 'landsOnPath', path: '/saudi-en/', say: 'Nothing is searched' },
    { do: 'landingMatches', linkText: 'Shop now', bannerText: 'Brick Friday', imageFiles: ['BrickFriday.jpg'], say: 'Matches the banner' },
    { do: 'forEachBannerButton', checks: ['landingMatches', 'categoryHasProducts'], say: 'Every banner button' },
    { do: 'visible', text: 'Enter Keyword or Item', say: 'Placeholder visible' },
  ]);

  it('round trip: generated spec → the same plan, known bug and test data included', () => {
    const code = generateSpec({ id: 'TC-HOME-008', title: 'Short search does nothing', page: 'home', feature: 'search', priority: 'p1', suites: ['regression'], section: 'search', scenarioNo: '1.2', plan, testData: { keyword: 'bu' }, knownBug: '1-2 characters open a results page' });
    const [c] = specToCases(code, { 'TC-HOME-008': { keyword: 'bu' } });
    expect(c).toMatchObject({ id: 'TC-HOME-008', title: 'Short search does nothing', knownBug: '1-2 characters open a results page', tags: ['@regression', '@home', '@search', '@p1', '@known-bug'] });
    expect(c.unsupported).toBeUndefined();
    expect(c.plan).toEqual(plan.map((p) => (p.do === 'fill' ? { ...p, value: 'bu' } : p)));
  });

  it('hand-written or edited tests are left to the runner, with the reason', () => {
    expect(specToCases(`test('TC-HOME-001 Loads', async ({ page }) => { await page.goto('/'); });`)).toEqual([]);
    const edited = generateSpec({ id: 'TC-HOME-020', title: 'T', page: 'home', feature: 'x', priority: 'p1', suites: ['regression'], section: 's', scenarioNo: '1.1', plan }).replace('await R.press(page, "Enter");', 'await R.press(page, "Enter");\n      await page.waitForTimeout(500);');
    expect(specToCases(edited)[0].unsupported).toBe('step "Press Enter" has custom code');
  });

  it("reads a known bug written with single quotes (as in the LEGO repo's TC-HOME-008)", () => {
    const code = generateSpec({ id: 'TC-HOME-008', title: 'T', page: 'home', feature: 'search', priority: 'p1', suites: ['regression'], section: 's', scenarioNo: '1.1', plan: plan.slice(0, 1) }).replace('async ({ page }) => {\n', "async ({ page }) => {\n    test.fail(true, 'Known bug: opens a results page');\n");
    expect(specToCases(code)[0].knownBug).toBe('opens a results page');
  });
});

describe('plan 1C: the QA Forge rules inside the page', () => {
  beforeAll(() => {
    document.body.innerHTML = `
      <header><input role="combobox" placeholder="Enter Keyword or Item"><button aria-label="Search">🔍</button></header>
      <main>
        <section class="banner"><img src="/media/BrickFriday_Website_EN.jpg" alt="Desktop banner"><a href="/saudi-en/lego-brick-friday">Shop now</a></section>
        <section class="banner"><img src="/media/Retired_Sets.jpg"><a href="/saudi-en/retiring-soon">Shop now</a></section>
        <ul class="suggest"><li><a href="/p/bumblebee">LEGO® <b>Bum</b>blebee Robot &amp; Vehicle</a></li></ul>
      </main>`;
    // jsdom has no layout: give every element a size so it counts as visible.
    for (const el of document.querySelectorAll('*')) (el as HTMLElement).getBoundingClientRect = () => ({ width: 100, height: 20, top: 0, left: 0, right: 100, bottom: 20, x: 0, y: 0, toJSON: () => ({}) });
    Object.defineProperty(HTMLElement.prototype, 'innerText', { get() { return this.textContent; }, configurable: true });
  });

  it('finds links, buttons and fields by their visible name (and inside a banner)', () => {
    expect(findField(document, 'Enter Keyword or Item')?.getAttribute('role')).toBe('combobox');
    expect(findTarget(document, 'Search')?.tagName).toBe('BUTTON');
    expect(findTarget(document, 'Shop now', 'Brick Friday')?.getAttribute('href')).toBe('/saudi-en/lego-brick-friday');
    expect(findTarget(document, 'Shop now', 'Retired')?.getAttribute('href')).toBe('/saudi-en/retiring-soon');
  });

  it('text split across elements still counts as visible; placeholders too', () => {
    expect(ruleVisible(document, 'LEGO® Bumblebee Robot & Vehicle').ok).toBe(true);
    expect(ruleVisible(document, 'Enter Keyword or Item').ok).toBe(true);
    expect(ruleVisible(document, 'Game Boy').ok).toBe(false);
  });

  it("the tester's banner rule gives the same verdicts as the Playwright version", () => {
    const at = (_path: string, h1: string): Document => {
      const d = document.implementation.createHTMLDocument(h1);
      d.body.innerHTML = `<h1>${h1}</h1>`;
      Object.defineProperty(d.body, 'innerText', { value: h1 });
      return d;
    };
    const ok = ruleLandingMatches(at('/saudi-en/lego-brick-friday', 'BRICK FRIDAY'), { pathname: '/saudi-en/lego-brick-friday', href: '' }, { linkText: 'Shop now', bannerText: 'Shop now', imageFiles: ['BrickFriday_Website_EN.jpg'] });
    expect(ok).toMatchObject({ ok: true, message: 'page page shares "brick, friday" with the banner' });
    const bad = ruleLandingMatches(at('/saudi-en/lego-brick-friday', 'BRICK FRIDAY'), { pathname: '/saudi-en/lego-brick-friday', href: 'https://lego.saudiblocks.com/saudi-en/lego-brick-friday' }, { linkText: 'Shop now', bannerText: 'Shop now LEGO KSA CERTIFIED STORE', imageFiles: ['HB-Super-Summer-Sale_Desktop.jpg'] });
    expect(bad.ok).toBe(false);
    expect(bad.message).toContain("doesn't match the banner");
  });
});
