import type { Locator, Page } from '@playwright/test';
import { BaseComponent } from './BaseComponent';
import { SearchBox } from './SearchBox';

/** The header shown on every page: logo, search, sign-in, cart. Generic names; override any in a project. */
export class SiteHeader extends BaseComponent {
  readonly logo: Locator;
  readonly search: SearchBox;
  readonly signInLink: Locator;
  readonly cartLink: Locator;

  constructor(page: Page, opts: { searchBox?: Locator; root?: Locator } = {}) {
    const root = opts.root ?? page.getByRole('banner');
    super(page, root, 'SiteHeader');
    this.logo = root.getByRole('link').first();
    this.search = new SearchBox(page, root, opts.searchBox);
    this.signInLink = root.getByRole('link', { name: /sign in|log ?in|my account|تسجيل الدخول/i }).first();
    this.cartLink = root.getByRole('link', { name: /cart|basket|bag|سلة/i }).first();
  }
}
