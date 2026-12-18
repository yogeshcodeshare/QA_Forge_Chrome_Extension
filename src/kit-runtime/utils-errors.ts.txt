/**
 * GAP-18: the kinds of failure a test can meet, so reports (and QA Forge's triage) can tell
 * "the site changed" from "this PC / CI is not set up" from "the test data is wrong".
 * Throw these from page objects and helpers instead of a plain Error.
 */
export type FailureKind = 'setup' | 'site-changed' | 'data' | 'production-guard';

export class QaForgeError extends Error {
  constructor(
    readonly kind: FailureKind,
    message: string,
    /** what the tester can do about it */
    readonly hint?: string,
  ) {
    super(hint ? `${message} → ${hint}` : message);
    this.name = new.target.name;
  }
}

/** A setting, account or test value is missing on this PC or in CI secrets. */
export class SetupError extends QaForgeError {
  constructor(message: string, hint = 'Set it in .env (on your PC) or in the GitHub secrets.') {
    super('setup', message, hint);
  }
}

/** An element or block the test relies on is gone or renamed: usually fixed in the page object. */
export class SiteChangedError extends QaForgeError {
  constructor(message: string, hint = 'Check the page: if it was redesigned, update the locator in the page object (or run the healer).') {
    super('site-changed', message, hint);
  }
}

/** The test data does not fit (missing key, wrong format). */
export class DataError extends QaForgeError {
  constructor(message: string, hint = 'Fix the value in test-data/.') {
    super('data', message, hint);
  }
}

/** The test tried to pay, order or change real data on production, and was stopped. */
export class ProductionGuardError extends QaForgeError {
  constructor(message: string) {
    super('production-guard', message, 'Tag the test @payment / @destructive, or run it on a test environment.');
  }
}

/** The kind of a caught error, for reports (plain errors count as site changes or test bugs). */
export const kindOf = (e: unknown): FailureKind | 'other' => (e instanceof QaForgeError ? e.kind : 'other');
