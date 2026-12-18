/**
 * GAP-17: a few combined actions sites need again and again. Playwright already waits and acts on its own
 * (no Selenium-style element utility is needed); these only join several steps that belong together.
 * Use them from page objects.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { TIMEOUT } from '../constants';
import { SiteChangedError } from './errors';

/** Type into a search/autocomplete field, then click the suggestion with this text. */
export async function pickSuggestion(page: Page, field: Locator, typed: string, suggestion: string | RegExp): Promise<void> {
  await field.fill(typed);
  const option = page.getByRole('option', { name: suggestion }).or(page.getByRole('link', { name: suggestion })).first();
  await expect(option, `suggestion "${suggestion}" should show after typing "${typed}"`).toBeVisible({ timeout: TIMEOUT.medium });
  await option.click();
}

/** Open a drop-down that is not a <select> (a button that shows a list) and choose an option. */
export async function chooseOption(page: Page, trigger: Locator, option: string | RegExp): Promise<void> {
  await trigger.click();
  const item = page.getByRole('option', { name: option }).or(page.getByRole('menuitem', { name: option })).or(page.getByRole('listitem').filter({ hasText: option })).first();
  await expect(item, `option "${option}" should be in the list`).toBeVisible({ timeout: TIMEOUT.short });
  await item.click();
}

/**
 * A price as a number: "SAR 1,299.00" → 1299, "1.299,00 €" → 1299, "₹ 2,49,999" → 249999.
 * The last "." or "," followed by exactly two digits is the decimal mark.
 */
export function priceToNumber(text: string): number {
  const digits = text.replace(/[^\d.,]/g, '');
  const m = digits.match(/^(.*)[.,](\d{2})$/);
  const whole = (m ? m[1] : digits).replace(/[.,]/g, '');
  const n = Number(m ? `${whole}.${m[2]}` : whole);
  if (!digits || Number.isNaN(n)) throw new SiteChangedError(`"${text}" is not a price`);
  return n;
}

/** Scroll until a block that loads late (recommendations, reviews) is on screen. */
export async function revealSection(page: Page, heading: string | RegExp): Promise<Locator> {
  const h = page.getByRole('heading', { name: heading }).first();
  await expect(async () => {
    if (await h.isVisible()) return;
    await page.mouse.wheel(0, 900);
    await expect(h).toBeVisible({ timeout: 1_000 });
  }, `the "${heading}" block should load`).toPass({ timeout: TIMEOUT.long, intervals: [250, 500, 1_000] });
  await h.scrollIntoViewIfNeeded();
  return h;
}
