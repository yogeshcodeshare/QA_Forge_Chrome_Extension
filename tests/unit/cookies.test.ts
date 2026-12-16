// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { findCookieButton, ruleFieldError } from '../../src/core/rulesDom';

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'innerText', { get() { return this.textContent; }, configurable: true });
});
const page = (html: string): void => {
  document.body.innerHTML = html;
  for (const el of document.querySelectorAll('*')) (el as HTMLElement).getBoundingClientRect = () => ({ width: 100, height: 20, top: 0, left: 0, right: 100, bottom: 20, x: 0, y: 0, toJSON: () => ({}) });
};

// Phase 2.11
describe('cookie banners', () => {
  it('presses the privacy-friendly choice inside the banner, in any of several languages', () => {
    page('<div id="cookie-notice"><button>Accept all</button><button>Accept Necessary Cookies</button></div>');
    expect(findCookieButton(document)?.textContent).toBe('Accept Necessary Cookies');
    page('<div class="consent-banner"><button>Alle akzeptieren</button><button>Alle ablehnen</button></div>');
    expect(findCookieButton(document)?.textContent).toBe('Alle ablehnen');
  });
  it('never presses OK / Agree outside a cookie banner (e.g. terms on checkout)', () => {
    page('<form class="checkout"><label>Terms</label><button>Agree</button><button>OK</button></form>');
    expect(findCookieButton(document)).toBeNull();
  });
  it("the site profile's own button wins, wherever it is", () => {
    page('<div class="footer-bar"><button>Fine by me</button></div>');
    expect(findCookieButton(document, 'Fine by me')?.textContent).toBe('Fine by me');
  });
});

// Phase 2.3
describe('field error', () => {
  it('an expected message must be shown: an invalid field with an empty message is not enough', () => {
    page('<div class="field"><label for="e">Email</label><input id="e" aria-label="Email" aria-invalid="true"></div>');
    expect(ruleFieldError(document, 'Email').ok).toBe(true);
    expect(ruleFieldError(document, 'Email', 'Enter a valid email').ok).toBe(false);
    page('<div class="field"><label for="e">Email</label><input id="e" aria-label="Email" aria-invalid="true"><div class="mage-error">Enter a valid email address.</div></div>');
    expect(ruleFieldError(document, 'Email', 'Enter a valid email').ok).toBe(true);
  });
});
