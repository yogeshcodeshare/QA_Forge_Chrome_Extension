import { describe, expect, it } from 'vitest';
import { isProductionUrl, riskOf, stepGuard, suggestRisk, tagSpec, untaggedRisky } from '../../src/core/risk';
import { planRun } from '../../src/core/runs';
import type { TestCase } from '../../src/core/types';

const tc = (o: Partial<TestCase>): TestCase => ({ id: 'TC-X-001', title: 't', page: 'checkout', feature: 'f', priority: 'p1', suites: ['regression'], automation: 'automated', steps: [], expected: '', ...o });

describe('G1: what a test does to a live site', () => {
  it('suggests payment / destructive from any site wording, not just shops', () => {
    expect(suggestRisk({ title: 'Guest checkout', steps: ['Fill card number', 'Click "Place order"'] })?.risk).toBe('payment');
    expect(suggestRisk({ steps: ['Click "Transfer money"'] })?.risk).toBe('payment');
    expect(suggestRisk({ steps: ['Click "Book now"'] })?.risk).toBe('payment');
    expect(suggestRisk({ steps: ['Click "إتمام الطلب"'] })?.risk).toBe('payment');
    expect(suggestRisk({ steps: ['Open the profile', 'Update my address', 'Click "Save"'] })?.risk).toBe('destructive');
    expect(suggestRisk({ steps: ['Write a review', 'Click "Submit"'] })?.risk).toBe('destructive');
    expect(suggestRisk({ steps: ['Fill the contact form', 'Submit the form'] })?.risk).toBe('destructive');
    expect(suggestRisk({ title: 'Create an account', steps: ['Click "Register"'] })?.risk).toBe('destructive');
  });
  it('does not flag look-only or cart tests', () => {
    expect(suggestRisk({ title: 'Banner buttons open the right page', steps: ['Click "Shop now"'], expected: 'Lands on the category page' })).toBeNull();
    expect(suggestRisk({ steps: ['Click "Add to Cart"', 'Open the mini cart'], expected: 'The product is in the cart' })).toBeNull();
    expect(suggestRisk({ title: 'Checkout button is visible on the cart page', steps: ['Open the cart'] })).toBeNull();
  });
  it('the tester can mark a case safe', () => {
    expect(riskOf(tc({ steps: ['Click "Place order"'] }))).toBe('payment');
    expect(riskOf(tc({ steps: ['Click "Place order"'], risk: 'none' }))).toBeNull();
  });
  it('production runs leave risky cases out by tag AND by id (specs saved before G1)', () => {
    const cases = [tc({ id: 'TC-CHECKOUT-001', steps: ['Click "Place order"'] }), tc({ id: 'TC-HOME-001', page: 'home', steps: ['Click "Shop now"'] })];
    const plan = planRun(cases, { suites: { regression: { grep: '@regression' } } }, 'regression', 'https://shop.example.com', false, true);
    expect(plan.excluded.map((t) => t.id)).toEqual(['TC-CHECKOUT-001']);
    expect(plan.grepInvert).toBe('@destructive|@payment|\\bTC-CHECKOUT-001\\b');
    expect(new RegExp(plan.grepInvert).test('TC-CHECKOUT-001 Guest checkout')).toBe(true);
    expect(planRun(cases, { suites: { regression: { grep: '@regression' } } }, 'regression', 'https://qa.shop.example.com', false, false).grepInvert).toBe('');
  });
  it('adds the tag to an older spec', () => {
    expect(tagSpec(`test('TC-1 a', { tag: ['@p1'] }, async ({ page }) => {`, 'payment')).toBe(`test('TC-1 a', { tag: ['@payment', '@p1'] }, async ({ page }) => {`);
    expect(tagSpec(`test('TC-1 a', async ({ page }) => {`, 'destructive')).toBe(`test('TC-1 a', { tag: ['@destructive'] }, async ({ page }) => {`);
    const once = tagSpec(`test('x', { tag: ['@p1'] }, async () => {`, 'payment');
    expect(tagSpec(once, 'payment')).toBe(once);
    // Phase 0.6: every test in the file, not only the first; one already tagged is left alone
    const two = `test('TC-1 a', { tag: ['@p1'] }, async ({ page }) => {});\ntest('TC-2 b', async ({ page }) => { await R.step(page, "x"); });\ntest('TC-3 c', { tag: ['@payment'] }, async () => {});`;
    expect(tagSpec(two, 'payment')).toBe(`test('TC-1 a', { tag: ['@payment', '@p1'] }, async ({ page }) => {});\ntest('TC-2 b', { tag: ['@payment'] }, async ({ page }) => { await R.step(page, "x"); });\ntest('TC-3 c', { tag: ['@payment'] }, async () => {});`);
    expect(tagSpec(tagSpec(two, 'payment'), 'payment')).toBe(tagSpec(two, 'payment'));
    expect(untaggedRisky([tc({ steps: ['Click "Pay now"'] }), tc({ steps: ['Click "Pay now"'], risk: 'none' })]).length).toBe(1);
  });
  it('live steps on production: pay/order never pressed, data changes asked', () => {
    expect(stepGuard('Click button "Place order"')).toBe('block');
    expect(stepGuard('Click button "Pay now"')).toBe('block');
    expect(stepGuard('Click button "Proceed to checkout"')).toBeNull(); // only opens the checkout page
    expect(stepGuard('Click button "Delete address"')).toBe('ask');
    expect(stepGuard('Click link "Shop now"')).toBeNull();
    expect(isProductionUrl('https://lego.example.com/x', [])).toBe(true);
    expect(isProductionUrl('https://uat.example.com/x', [])).toBe(false);
    expect(isProductionUrl('https://shop-test.internal/x', [{ baseUrl: 'https://shop-test.internal', production: true }])).toBe(true);
  });
});

describe('G1: older projects accept the new fields', () => {
  it('adds missing properties to the schema, keeps the project\'s own', async () => {
    const { schemaUpdate } = await import('../../src/core/schemaSync');
    const old = JSON.stringify({ type: 'object', additionalProperties: false, properties: { id: { type: 'string' }, mine: { type: 'string' } } });
    const next = JSON.parse(schemaUpdate(old)!);
    expect(next.properties.risk.enum).toEqual(['payment', 'destructive', 'none']);
    expect(next.properties.mine).toEqual({ type: 'string' });
    expect(schemaUpdate(JSON.stringify(next))).toBeNull();
    expect(schemaUpdate(null)).toBeNull();
  });
});
