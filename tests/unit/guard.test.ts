import { describe, expect, it } from 'vitest';
import { isProductionUrl, stepGuard } from '../../src/core/risk';
import { environmentOf } from '../../src/core/runs';

// Phase 0.2 / 0.3: the production guard, tested with the exact texts the callers build
describe('production guard: the final pay / order click', () => {
  const block = ['Pay', 'Pay now', 'Pay ₹499', 'Pay $29.99', 'Pay SAR 199', 'Pay 1,299.00', 'Confirm & Pay', 'Confirm and pay', 'Pay with card', 'Place order', 'Place your order', 'Order now', 'Buy now', 'Complete checkout', 'Complete purchase', 'Proceed to payment', 'Make payment', 'Subscribe now', 'Authorize payment', 'Buy with 1-Click', 'Pagar ahora', 'Finalizar compra', 'Jetzt kaufen', 'Bestellen', 'Passer la commande', 'ادفع الآن', 'تأكيد الطلب', 'भुगतान करें', 'Review and place order'];
  for (const name of block) {
    it(`blocks "${name}" however it is written`, () => {
      for (const t of [name, `Click "${name}"`, `Click button "${name}"`, `Click link "${name}"`]) expect(stepGuard(t), t).toBe('block');
    });
  }
  const fine = ['Proceed to checkout', 'Add to cart', 'Payment method', 'Payment options', 'View order history', 'Go to checkout', 'Sign in', 'PayPal info', 'Order summary', 'Repay later info'];
  for (const name of fine) {
    it(`lets "${name}" through`, () => {
      expect(stepGuard(`Click button "${name}"`)).not.toBe('block');
    });
  }
});

describe('production detection (any site, any country)', () => {
  const prod = ['https://shop.qa/', 'https://www.shop.qa/', 'https://dev.to/', 'https://demo-shop.com/', 'https://test-prep.com/', 'https://my-dev-store.myshopify.com/', 'https://www.example.com.sa/', 'https://www.lego.com/', 'https://qa.com/', 'https://shop.com.qa/'];
  for (const u of prod) it(`${u} is production`, () => {
    expect(environmentOf(u)).toBe('production');
    expect(isProductionUrl(u, [])).toBe(true);
  });
  const test = ['https://qa.shop.com/', 'https://staging.example.com.sa/', 'https://uat-shop.example.com/', 'https://shop-staging.example.com/', 'https://dev.shop.qa/', 'http://localhost:3000/', 'http://127.0.0.1:8080/', 'https://shop.test/', 'https://preprod.shop.com/'];
  for (const u of test) it(`${u} is a test environment`, () => {
    expect(environmentOf(u)).toBe('test');
    expect(isProductionUrl(u, [])).toBe(false);
  });
  it("the project's own list always wins", () => {
    expect(isProductionUrl('https://qa.shop.com/x', [{ baseUrl: 'https://qa.shop.com', production: true }])).toBe(true);
  });
});
