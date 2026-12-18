import { describe, expect, it } from 'vitest';
import { generate, locatorWithBackups } from '../../src/core/codegen';
import type { Draft, Locator } from '../../src/core/steps';
import { draftToTestCase } from '../../src/core/testcase';
import { legoMeta } from './codegen.test';

const BASE = 'https://shop.example';
const main: Locator = { kind: 'role', role: 'button', name: 'Add to cart', unique: true };
const byTestId: Locator = { kind: 'testid', testId: 'add-to-cart', unique: true };
const byCss: Locator = { kind: 'css', css: '#product-addtocart-button', unique: true };
const loose: Locator = { kind: 'text', text: 'Add', unique: false };

describe('recorded backup locators in generated tests — GAP-13', () => {
  it('a unique main locator gets up to two unique backups, best first, via .or()', () => {
    // Arrange
    const fallbacks = [loose, byTestId, byCss];
    // Act
    const expr = locatorWithBackups(main, fallbacks);
    // Assert
    expect(expr).toBe(`getByRole('button', { name: 'Add to cart', exact: true }).or(page.locator('[data-testid="add-to-cart"], [data-test="add-to-cart"], [data-qa="add-to-cart"]')).or(page.locator('#product-addtocart-button')).first()`);
  });

  it('no backups when none is unique, and never on a main locator that needs a position', () => {
    expect(locatorWithBackups(main, [loose])).toBe(`getByRole('button', { name: 'Add to cart', exact: true })`);
    const many: Locator = { kind: 'role', role: 'link', name: 'Shop now', unique: false, nth: 2 };
    expect(locatorWithBackups(many, [byCss])).not.toContain('.or(');
  });

  it('the generated locator file keeps one line per entry and re-recording the same element reuses its key', () => {
    // Arrange
    const draft: Draft = {
      id: 'd', projectId: 'p', page: 'pdp', feature: 'cart', title: '', status: 'review', startUrl: `${BASE}/`, createdAt: 0, updatedAt: 0,
      steps: [
        { id: 'a', idx: 1, type: 'navigate', url: `${BASE}/p/1`, ts: 1 },
        { id: 'b', idx: 2, type: 'click', url: `${BASE}/p/1`, ts: 2, locator: main, fallbacks: [byTestId, byCss] },
        { id: 'c', idx: 3, type: 'assert', check: 'visible', url: `${BASE}/p/1`, ts: 3, locator: main, fallbacks: [byTestId] },
      ],
    };
    // Act
    const files = generate(draft, draftToTestCase(draft, { ...legoMeta, page: 'pdp', feature: 'cart' }, 'TC-PDP-CART-001'), BASE).files;
    const loc = files.find((f) => f.kind === 'locators')!.content;
    // Assert
    const lines = loc.split('\n').filter((l) => l.includes('=> page.'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('.or(page.locator(');
  });
});
