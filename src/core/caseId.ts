/**
 * Test case ids. New: TC-<PAGE>-<FEATURE>-<NNN> (TC-HOME-SEARCH-003). Old: TC-<PAGE>-<NNN> (TC-HOME-007),
 * still accepted everywhere; a renamed case keeps its old id in "legacyId".
 */
export const ID_SRC = 'TC-[A-Z0-9]+(?:-[A-Z0-9]+)?-\\d{3}';
export const ID_RE = new RegExp(`^${ID_SRC}$`);
/** The id at the start of a test title ("TC-HOME-SEARCH-003 Search works" → "TC-HOME-SEARCH-003"). */
export const idOf = (title: string): string => new RegExp(`^(${ID_SRC})\\b`).exec(title)?.[1] ?? '';
/** Every id inside a text. */
export const idsIn = (text: string): string[] => text.match(new RegExp(`\\b${ID_SRC}\\b`, 'g')) ?? [];
/** The title without its id. */
export const withoutId = (title: string): string => title.replace(new RegExp(`^${ID_SRC}\\s*`), '');
/** A test-case file path: testcases/<page>/<id>.json */
export const isCasePath = (p: string): boolean => new RegExp(`^testcases/.+/${ID_SRC}\\.json$`).test(p);
