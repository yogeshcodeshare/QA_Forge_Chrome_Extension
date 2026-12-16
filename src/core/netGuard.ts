/**
 * QA Forge production network guard (Phase 0.5). Same file in the extension (src/core/netGuard.ts) and in every
 * project made from the standard template (src/fixtures/production-guard.ts): keep the two identical.
 *
 * On a PRODUCTION site, a request that would place an order, pay, or move money is stopped before it leaves the
 * browser, even when a test or a click got past every other check (an untagged test, Enter in a form, a site
 * whose buttons have unusual names). Reading pages (GET) is never stopped. Search, sign-in, newsletter, cart and
 * address forms are not stopped either, unless their address says they pay / order.
 *
 * A project can allow an address the guard would stop with `siteProfile.networkAllow` (regular expressions) in
 * qa-forge.project.json, e.g. ["/api/cart/estimate-shipping"].
 */

/** Addresses that pay, order or move money (path and query, any site). */
export const PAY_PATH =
  /(place[-_]?order|submit[-_]?order|create[-_]?order|confirm[-_]?order|complete[-_]?(order|checkout|purchase)|\/orders?\/?($|\?)|\/checkout\/(complete|confirm|submit|place|pay|process)|\/payment(s|[-_]?intents?)?\b|\/pay(\/|$|\?)|\/purchase|\/transactions?\b|\/charges?\b|\/donat|\/subscribe\/?(confirm|pay)|\/transfers?\b|\/wallet\/(pay|topup|top-up))/i;

/** GraphQL / JSON-RPC bodies that pay or order (Magento, Shopify, commercetools, Salesforce, custom). */
export const PAY_BODY =
  /\b(placeOrder|submitOrder|createOrder|completeCheckout|checkoutComplete\w*|setPaymentMethodAndPlaceOrder|createPayment\w*|capturePayment|authori[sz]ePayment|confirmPayment|paymentIntent\w*|createTransaction|chargeCard|cartComplete|orderCreate|draftOrderComplete)\b/;

const SAFE_METHOD = /^(GET|HEAD|OPTIONS)$/i;

/** Addresses worth looking at (the browser only pauses these, so normal browsing stays fast). */
export const WATCH_PATTERNS = ['*order*', '*checkout*', '*payment*', '*/pay*', '*purchase*', '*transaction*', '*charge*', '*donat*', '*subscribe*', '*transfer*', '*wallet*', '*graphql*', '*gql*', '*/api/*'];

/**
 * Why this request must not be sent on production, or null when it may go.
 * `allow` = the project's own exceptions (regular-expression sources).
 */
export function blockedRequest(method: string, url: string, body: string | null | undefined, allow: string[] = []): string | null {
  if (SAFE_METHOD.test(method)) return null;
  let where = url;
  try {
    const u = new URL(url);
    where = u.pathname + u.search;
  } catch {
    /* keep the raw text */
  }
  for (const a of allow) {
    try {
      if (a && a.length <= 300 && new RegExp(a, 'i').test(where)) return null;
    } catch {
      /* a broken exception never opens the guard */
    }
  }
  if (PAY_PATH.test(where)) return `${method.toUpperCase()} ${where.slice(0, 120)} pays, orders or moves money`;
  const text = (body ?? '').slice(0, 20_000);
  const m = PAY_BODY.exec(text);
  if (m) return `${method.toUpperCase()} ${where.slice(0, 80)} sends "${m[0]}" (pays or orders)`;
  return null;
}
