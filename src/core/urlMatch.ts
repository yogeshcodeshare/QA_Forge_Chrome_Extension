/**
 * Comparing the page a step landed on with the page a replay or test is on, for any site.
 * Some path parts change on every visit: a sign-in page's "/referer/<the previous page, encoded>", session or
 * order tokens, UUIDs, long hex ids. Those parts match any value; every other part must be the same.
 */

/** A path part that changes from visit to visit (encoded URL, token, UUID, long hex), not a readable name. */
export function isChangingPart(part: string): boolean {
  if (part.length < 16 || !/^[A-Za-z0-9_\-+=%.~,]+$/.test(part)) return false;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(part)) return true; // UUID
  if (/^[0-9a-f]+$/i.test(part) && /\d/.test(part)) return true; // long hex id
  // base64 / random tokens mix upper case, lower case and digits; readable slugs ("lego-city-60337") don't
  return /[A-Z]/.test(part) && /[a-z]/.test(part) && /\d/.test(part) && (part.match(/-/g) ?? []).length < 2;
}

const parts = (path: string): string[] => path.replace(/\/+$/, '').split('/');

/** True when the page path `actual` is the recorded page `expected` (changing parts may differ, trailing / ignored). */
export function samePage(expected: string, actual: string): boolean {
  const a = parts(expected);
  const b = parts(actual);
  return a.length === b.length && a.every((p, i) => p === b[i] || (isChangingPart(p) && isChangingPart(b[i])));
}

/** A RegExp source for generated Playwright tests: the recorded path, changing parts as [^/]+, ending there. */
export function pagePattern(path: string, escape: (s: string) => string): string {
  return parts(path).map((p) => (isChangingPart(p) ? '[^/?#]+' : escape(p))).join('/') + '/?(\\?|#|$)';
}
