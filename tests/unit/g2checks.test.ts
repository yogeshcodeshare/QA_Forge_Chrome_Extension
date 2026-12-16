// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ruleLandingMatches, ruleSectionNoDuplicates, ruleVisible, wordsRe } from '../../src/core/rulesDom';
import { checkPlan, generateSpec } from '../../src/ai/plan';

describe('G2: checks that cannot pass by mistake', () => {
  it('visible = whole words, any language; exact on request', () => {
    expect(wordsRe('Sale').test('Wholesale prices')).toBe(false);
    expect(wordsRe('Sale').test('Summer sale!')).toBe(true);
    expect(wordsRe('عرض').test('أفضل عرض اليوم')).toBe(true);
    document.body.innerHTML = '<main>\n<p>Wholesale prices</p>\n<h2>Sale ends soon</h2>\n</main>';
    // jsdom has no layout: innerText is undefined there, textContent is used
    expect(ruleVisible(document, 'Sale').ok).toBe(true);
    expect(ruleVisible(document, 'sale price').ok).toBe(false);
    expect(ruleVisible(document, '').ok).toBe(false);
  });
  it('an empty block does not prove "no duplicates"', () => {
    document.body.innerHTML = '<section><h2>Recently Viewed</h2><div></div></section>';
    expect(ruleSectionNoDuplicates(document, 'Recently Viewed')).toMatchObject({ ok: false });
  });
  it('banner landing: the site name in the page title is not a match', () => {
    document.body.innerHTML = '<h1>Contact us</h1>';
    document.title = 'Contact us | Brickworld Store';
    const r = ruleLandingMatches(document, { pathname: '/contact', href: 'https://www.brickworld.com/contact' }, { linkText: 'Shop now', bannerText: 'Brickworld Summer Collection' });
    expect(r.ok).toBe(false);
    document.body.innerHTML = '<h1>Summer collection</h1>';
    expect(ruleLandingMatches(document, { pathname: '/summer', href: 'https://www.brickworld.com/summer' }, { linkText: 'Shop now', bannerText: 'Brickworld Summer Collection' }).ok).toBe(true);
  });
  it('visible exact goes into the plan and the code', () => {
    const { plan } = checkPlan([{ do: 'open', path: '/' }, { do: 'visible', text: 'Sale', exact: true, say: 'x' }]);
    expect(plan[1]).toMatchObject({ do: 'visible', exact: true });
    const spec = generateSpec({ id: 'TC-HOME-001', title: 't', page: 'home', feature: 'f', priority: 'p1', suites: ['sanity'], section: 's', scenarioNo: '1.1', plan });
    expect(spec).toContain(`await R.visible(page, "Sale", { exact: true });`);
  });
});
