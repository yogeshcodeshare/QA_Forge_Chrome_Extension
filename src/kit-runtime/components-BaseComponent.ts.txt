import type { Locator, Page } from '@playwright/test';
import { Logger } from '../utils/logger';

/**
 * GAP-7: a part of the site that shows on many pages (header, search box, mini-cart, cookie banner).
 * Written once as a component and used by every page object that shows it. Locators are found inside `root`,
 * so the same words elsewhere on the page are never picked by mistake.
 */
export abstract class BaseComponent {
  protected readonly log: Logger;

  protected constructor(
    protected readonly page: Page,
    readonly root: Locator,
    scope: string,
  ) {
    this.log = new Logger(scope);
  }

  /** Whether the component is on the page now (no waiting). */
  async isShown(): Promise<boolean> {
    return this.root.isVisible().catch(() => false);
  }
}
