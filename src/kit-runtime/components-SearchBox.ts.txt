import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { TIMEOUT } from '../constants';
import { BaseComponent } from './BaseComponent';

/**
 * The site's search box (in the header on most sites). Works on any site through its role; a project with an
 * unusual box passes its own locator: `new SearchBox(page, root, page.getByRole('combobox', { name: /keyword/i }))`.
 */
export class SearchBox extends BaseComponent {
  readonly box: Locator;

  constructor(page: Page, root: Locator = page.getByRole('banner'), box?: Locator) {
    super(page, root, 'SearchBox');
    this.box = box ?? root.getByRole('searchbox').or(root.getByRole('combobox')).first();
  }

  /**
   * Types the keyword and submits. A site's search script can load after the box shows, so an early Enter is
   * sometimes ignored: the submit is retried until the page goes somewhere else (results, or straight to a product).
   */
  async submit(keyword: string): Promise<void> {
    this.log.info(`search "${keyword}"`);
    const start = this.page.url();
    await expect(async () => {
      if (this.page.url() !== start) return; // an earlier Enter worked after all: never submit twice
      await this.box.fill(keyword);
      await this.box.press('Enter');
      // 'commit': the address changed; the new page may still be loading (slow product pages)
      await this.page.waitForURL((u) => u.href !== start, { timeout: TIMEOUT.short, waitUntil: 'commit' });
    }).toPass({ timeout: TIMEOUT.long });
  }

  /** Types like a person (key by key) so the suggestion list opens; does not submit. */
  async type(keyword: string): Promise<void> {
    this.log.info(`type "${keyword}"`);
    await this.box.focus(); // focus, not click: a pop-up over the header could catch a click
    await this.box.pressSequentially(keyword, { delay: 80 });
  }
}
