import { describe, expect, it } from 'vitest';
import { blockedRequest } from '../../src/core/netGuard';

// Phase 0.5: on production, order / payment requests never leave the browser (any site, any platform)
describe('production network guard', () => {
  const stop: [string, string, string?][] = [
    ['POST', 'https://shop.com/rest/V1/carts/mine/payment-information'],
    ['POST', 'https://shop.com/checkout/complete'],
    ['POST', 'https://shop.com/api/orders'],
    ['POST', 'https://shop.com/api/v2/place-order'],
    ['PUT', 'https://shop.com/cart/submit_order'],
    ['POST', 'https://api.stripe.com/v1/payment_intents'],
    ['POST', 'https://shop.com/pay?x=1'],
    ['POST', 'https://bank.com/api/transfers'],
    ['POST', 'https://shop.com/graphql', '{"query":"mutation { placeOrder(input:{cart_id:\\"x\\"}) { order { number } } }"}'],
    ['POST', 'https://shop.myshopify.com/api/2024-01/graphql.json', '{"query":"mutation checkoutCompleteWithCreditCardV2($id: ID!) {}"}'],
  ];
  for (const [m, u, b] of stop) it(`stops ${m} ${u}${b ? ' (body)' : ''}`, () => expect(blockedRequest(m, u, b)).toMatch(/pays|orders/));

  const go: [string, string, string?][] = [
    ['GET', 'https://shop.com/checkout/complete'],
    ['GET', 'https://shop.com/account/orders'],
    ['POST', 'https://shop.com/search', 'q=lego'],
    ['POST', 'https://shop.com/customer/account/loginPost'],
    ['POST', 'https://shop.com/rest/V1/carts/mine/items'],
    ['POST', 'https://shop.com/newsletter/subscriber/new'],
    ['POST', 'https://shop.com/graphql', '{"query":"query { products(search:\\"car\\") { items { name } } }"}'],
    ['POST', 'https://shop.com/graphql', '{"query":"mutation { addProductsToCart(cartId:\\"x\\") { cart { id } } }"}'],
  ];
  for (const [m, u, b] of go) it(`lets ${m} ${u} through`, () => expect(blockedRequest(m, u, b)).toBeNull());

  it("the project's own exceptions open only what they name; a broken one never opens the guard", () => {
    expect(blockedRequest('POST', 'https://shop.com/api/orders/estimate', null, ['/api/orders/estimate'])).toBeNull();
    expect(blockedRequest('POST', 'https://shop.com/api/orders', null, ['/api/orders/estimate'])).not.toBeNull();
    expect(blockedRequest('POST', 'https://shop.com/api/orders', null, ['(('])).not.toBeNull();
  });
});
