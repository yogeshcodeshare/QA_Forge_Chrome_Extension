/**
 * GAP-9: shared numbers and wording in one place, so a test never hard-codes a timeout or repeats a message.
 * Site texts (button names, messages the site shows) belong in test-data/ or the site profile, not here.
 */
export const TIMEOUT = {
  /** an element that is already on the page */
  short: 5_000,
  /** a page part that loads after the page (search suggestions, mini-cart) */
  medium: 15_000,
  /** a slow block or a whole new page on a slow site */
  long: 30_000,
} as const;

/** Assertion messages: say what was expected, so a failure reads as a sentence in the report. */
export const MSG = {
  visible: (what: string): string => `${what} should be visible`,
  opens: (what: string): string => `${what} should open`,
  contains: (where: string, text: string): string => `${where} should contain "${text}"`,
  count: (what: string, n: number): string => `${what} should show ${n}`,
  noErrors: (where: string): string => `${where} should show no error`,
} as const;

/** Tags with a meaning for runs (see suites.json and the production guard). */
export const TAG = {
  auth: '@auth',
  payment: '@payment',
  destructive: '@destructive',
  knownBug: '@known-bug',
} as const;
