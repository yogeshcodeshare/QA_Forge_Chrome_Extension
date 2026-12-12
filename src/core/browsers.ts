/**
 * G11 (Phase 2): the browsers a run can use. The keys are the Playwright project names in the template's
 * playwright.config.ts (QA_BROWSERS) and the workflow's `browsers` input.
 */
export const BROWSERS = [
  { key: 'chromium', label: 'Desktop Chrome', short: 'Chrome', engine: 'chromium' },
  { key: 'mobile-chrome', label: 'Mobile Chrome (Pixel 7)', short: 'Mobile Chrome', engine: 'chromium' },
  { key: 'webkit', label: 'Desktop Safari', short: 'Safari', engine: 'webkit' },
  { key: 'mobile-safari', label: 'Mobile Safari (iPhone 14)', short: 'iPhone', engine: 'webkit' },
  { key: 'firefox', label: 'Firefox', short: 'Firefox', engine: 'firefox' },
] as const;

export type BrowserKey = (typeof BROWSERS)[number]['key'];

const KEYS = new Set<string>(BROWSERS.map((b) => b.key));

/** Known browser keys from a list (unknown ones dropped, no repeats, in the standard order). */
export function cleanBrowsers(list: unknown): BrowserKey[] {
  const given = new Set(Array.isArray(list) ? list.map((b) => String(b).trim()) : []);
  return BROWSERS.map((b) => b.key).filter((k) => given.has(k) && KEYS.has(k));
}

/** What the workflow / runner gets: '' = the project's default (Desktop Chrome, + Mobile Chrome for @mobile). */
export function browsersParam(list: BrowserKey[]): string {
  const c = cleanBrowsers(list);
  return c.length === 1 && c[0] === 'chromium' ? '' : c.join(',');
}

export function browserLabel(key: string): string {
  return BROWSERS.find((b) => b.key === key)?.label ?? key;
}

export function browsersLabel(list: string[] | undefined): string {
  const c = cleanBrowsers(list ?? []);
  return c.length ? c.map(browserLabel).join(', ') : 'Desktop Chrome';
}

/** Playwright downloads needed for these browsers. */
export function enginesFor(list: string[]): string[] {
  const c = cleanBrowsers(list);
  return [...new Set((c.length ? c : ['chromium']).map((k) => BROWSERS.find((b) => b.key === k)!.engine))];
}
