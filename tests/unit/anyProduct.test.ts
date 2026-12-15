// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { checkPlan, generateSpec, hasCheck } from '../../src/ai/plan';
import { pickProduct, ruleSectionNoDuplicates, ruleSectionShows, sectionItems } from '../../src/core/rulesDom';

describe('any-product plan steps', () => {
  it('validates openAnyProduct / reopenProduct / section checks and generates rule calls', () => {
    const { plan, problems } = checkPlan([
      { do: 'open', path: '/en/', say: 'Open home' },
      { do: 'openAnyProduct', say: 'Open any product' },
      { do: 'openAnyProduct', within: 'Recommended For You', say: 'Open one from recommendations' },
      { do: 'reopenProduct', n: '1', say: 'Open the first again' },
      { do: 'sectionShowsOpened', section: 'Recently Viewed', say: 'RV lists them' },
      { do: 'sectionNoDuplicates', section: 'Recently Viewed', say: 'no duplicates' },
      { do: 'sectionShowsOpened', say: 'missing section' },
    ]);
    expect(problems).toEqual(['step 7 (sectionShowsOpened): missing "section"']);
    const code = generateSpec({ id: 'TC-X-001', title: 't', page: 'pdp', feature: 'rv', priority: 'p1', suites: ['regression'], section: 'rv', scenarioNo: '1.1', plan });
    expect(code).toContain('await R.openAnyProduct(page);');
    expect(code).toContain('await R.openAnyProduct(page, "Recommended For You");');
    expect(code).toContain('await R.reopenProduct(page, 1);');
    expect(code).toContain('await R.sectionShowsOpened(page, "Recently Viewed");');
    expect(code).toContain('await R.sectionNoDuplicates(page, "Recently Viewed");');
  });

  it('a plan with only actions has no check, and is reported', () => {
    const { plan, problems } = checkPlan([
      { do: 'open', path: '/', say: 'Open' },
      { do: 'openAnyProduct', say: 'Open any product' },
    ]);
    expect(hasCheck(plan)).toBe(false);
    expect(problems.join()).toMatch(/no check step/);
    expect(hasCheck([...plan, { do: 'pageKind', kind: 'product', say: 'is a product' }])).toBe(true);
  });
});

describe('any-product page rules (In this Chrome)', () => {
  const page = (): Document => {
    document.body.innerHTML = `
      <main><div class="grid">
        <div class="product-item"><a class="product-item-link" href="javascript:void(0)">Broken</a><a href="https://shop.test/broken">img</a></div>
        <div class="product-item"><a class="product-item-link" href="https://shop.test/a">Alpha Set®</a></div>
        <div class="product-item"><a class="product-item-link" href="https://shop.test/b">Beta Set</a></div>
      </div>
      <div class="block"><div class="block-title"><strong>Recently Viewed</strong></div>
        <div class="product-item"><a class="product-item-link" href="https://shop.test/a">Alpha Set</a></div>
        <div class="product-item"><a class="product-item-link" href="https://shop.test/b">Beta Set</a></div>
        <div class="product-item"><a class="product-item-link" href="https://shop.test/b">Beta Set</a></div>
      </div></main>`;
    return document;
  };
  it('picks a product not opened yet, with a real link', () => {
    const d = page();
    expect(pickProduct(d, undefined, [])).toEqual({ name: 'Broken', href: 'https://shop.test/broken' });
    expect(pickProduct(d, undefined, ['Broken', 'alpha set'])).toEqual({ name: 'Beta Set', href: 'https://shop.test/b' });
    expect(pickProduct(d, 'Recommended For You', [])).toEqual({ error: 'no block with the heading "Recommended For You" on the page' });
  });
  it('checks the block with a heading', () => {
    const d = page();
    expect(sectionItems(d, 'recently viewed')).toEqual(['Alpha Set', 'Beta Set', 'Beta Set']);
    expect(ruleSectionShows(d, 'Recently Viewed', ['Alpha Set®', 'Beta Set']).ok).toBe(true);
    expect(ruleSectionShows(d, 'Recently Viewed', ['Gamma']).message).toMatch(/should list Gamma/);
    expect(ruleSectionShows(d, 'Wishlist', ['Alpha']).message).toBe('the page should have a "Wishlist" block');
    expect(ruleSectionNoDuplicates(d, 'Recently Viewed').message).toMatch(/more than once: beta set/);
  });
});
