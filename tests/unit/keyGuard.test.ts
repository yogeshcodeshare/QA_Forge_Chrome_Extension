// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';

// Phase 0.4: on the live site, Enter / Space are checked against what they would really submit or press.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'innerText', { get() { return this.textContent; }, configurable: true });
  // the guard's page script runs in this jsdom page, as Runtime.evaluate would run it in the tab
  (globalThis as unknown as { chrome: object }).chrome = {
    runtime: {},
    debugger: { sendCommand: async (_t: object, _m: string, p: { expression: string }) => ({ result: { value: (0, eval)(p.expression) } }) },
  };
});

const page = (html: string, path = '/'): void => {
  document.body.innerHTML = html;
  history.replaceState(null, '', path);
  (document.querySelector('[data-focus]') as HTMLElement | null)?.focus();
};

describe('production guard: keys', () => {
  it('Enter in a form whose button pays is blocked (any wording, any currency)', async () => {
    const { keyGuard } = await import('../../src/sw/live');
    page('<form><input data-focus name="note"><button type="submit">Pay ₹499</button></form>');
    expect((await keyGuard(1, 'Enter')).verdict).toBe('block');
    page('<form><input data-focus><button>Place order</button></form>');
    expect((await keyGuard(1, 'Enter')).verdict).toBe('block');
  });
  it('Enter in a form with card / CVC fields, or on a checkout page, is blocked', async () => {
    const { keyGuard } = await import('../../src/sw/live');
    page('<form><input data-focus autocomplete="cc-number"><button>Continue</button></form>');
    expect((await keyGuard(1, 'Enter')).verdict).toBe('block');
    page('<form><input data-focus name="zip"><button>Continue</button></form>', '/checkout/shipping');
    expect((await keyGuard(1, 'Enter')).verdict).toBe('block');
  });
  it('Enter that changes real data asks first; a search box is fine', async () => {
    const { keyGuard } = await import('../../src/sw/live');
    page('<form><input data-focus name="addr"><button>Delete address</button></form>', '/account');
    expect((await keyGuard(1, 'Enter')).verdict).toBe('ask');
    page('<form role="search"><input data-focus name="q"><button>Search</button></form>', '/');
    expect((await keyGuard(1, 'Enter')).verdict).toBeNull();
    page('<input data-focus name="q">', '/');
    expect((await keyGuard(1, 'Enter')).verdict).toBeNull();
  });
  it('Space on a focused pay button is blocked; Tab / Escape are never checked', async () => {
    const { keyGuard } = await import('../../src/sw/live');
    page('<button data-focus>Buy now</button>');
    expect((await keyGuard(1, 'Space')).verdict).toBe('block');
    expect((await keyGuard(1, 'Tab')).verdict).toBeNull();
  });
});
