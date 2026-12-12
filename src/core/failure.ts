import { browserLabel } from './browsers';
import type { CaseResult } from './runs';

/**
 * Plan 1D (and the first part of G6): every failure gets a category, a reason in plain words and what to do
 * next, from the error text (Playwright errors, runner errors, QA Forge rule messages). Not AI: the same
 * failure always gets the same explanation.
 */
export type FailureCategory = 'setup' | 'fixed' | 'missing' | 'different' | 'navigation' | 'network' | 'other';

export interface FailureExplained {
  category: FailureCategory;
  /** Short label for the report ("Setup problem on this PC"). */
  label: string;
  /** What went wrong, in one sentence. */
  reason: string;
  /** What to do next. */
  next: string;
}

const LABELS: Record<FailureCategory, string> = {
  setup: 'Setup problem on this PC',
  fixed: 'Known bug looks fixed',
  missing: 'Element not found: page changed or test needs an update',
  different: 'The site shows something different from what is expected',
  navigation: 'Landed on a different page',
  network: 'Site or network problem',
  other: 'Failed',
};

export const SETUP = /Executable doesn't exist|requires ffmpeg|playwright install|browserType\.launch|Failed to launch|side-by-side configuration|spawn (UNKNOWN|EACCES|EPERM)/i;

const last = (re: RegExp, s: string): string | undefined => [...s.matchAll(re)].at(-1)?.[1];

/**
 * "getByRole('link', { name: /Game Boy/i })" → "Game Boy"; "named \"X\"" → "X". In a chained locator
 * (a card that has an "Add to cart" button → its "Game Boy" link) the last name is the element looked for.
 */
function what(e: string): string | undefined {
  const loc = /Locator: (.+)/.exec(e)?.[1] ?? e.split(/Call log:/)[0];
  return (
    last(/name:\s*\/(.+?)\/i?\s*\}/g, loc) ??
    last(/name:\s*'([^']+)'/g, loc) ??
    /named "([^"]+)"/.exec(e)?.[1] ??
    /getByText\('([^']+)'\)/.exec(e)?.[1] ??
    /"([^"]+)" should be visible/.exec(e)?.[1] ??
    /"([^"]+)" not found/.exec(e)?.[1]
  );
}

/** The useful part of a Playwright error: no colour codes, no call log. */
export function shortError(e: string): string {
  return e.replace(/\u001b\[[0-9;]*m/g, '').split(/\n\s*Call log:/)[0].replace(/\n{2,}/g, '\n').trim();
}

export function explainFailure(c: Pick<CaseResult, 'error' | 'knownBug' | 'status'> & { project?: string }): FailureExplained {
  const e = (c.error ?? '').replace(/\u001b\[[0-9;]*m/g, '');
  const mk = (category: FailureCategory, reason: string, next: string): FailureExplained => ({ category, label: LABELS[category], reason, next });

  if (c.knownBug && c.status === 'failed') return mk('fixed', `The known bug "${c.knownBug}" did not happen: the test passed.`, 'Check the site by hand; if it is really fixed, remove test.fail() from the spec (or ask the healer).');
  // G11: Safari / Firefox are Playwright's own builds; some PCs (company policy, unsigned programs) don't let them start.
  if (SETUP.test(e) && /webkit|safari|firefox/i.test(c.project ?? '')) return mk('setup', `${browserLabel(c.project ?? '')} could not start on this PC, so no test step ran.`, 'Run this browser on GitHub Actions instead (it works there), or ask IT whether Playwright\'s browsers may run on this PC.');
  if (SETUP.test(e)) return mk('setup', 'Playwright could not start its browser or video recorder, so no test step ran.', 'Run → On this PC: tick "Use my installed Google Chrome" and press "Install browser tools", then Run again.');
  if (/net::ERR|ERR_NAME_NOT_RESOLVED|ECONNREFUSED|navigation timeout|Navigation failed|page\.goto: Timeout/i.test(e)) return mk('network', 'The website did not load (network error or the site was down).', 'Open the site in Chrome; if it loads, run again.');

  const should = /should land on ([^\s,]+), but the page is ([^\s]+)/.exec(e) ?? /Expected pattern: \/(.+?)\/[\s\S]*Received string:\s*"([^"]+)"/.exec(e);
  if (/toHaveURL|should land on/.test(e)) return mk('navigation', should ? `Expected to land on ${should[1]}, but the page was ${should[2]}.` : 'The page address is not the expected one.', 'Check the link or button on the site; if the new page is right, update the test.');

  const heading = /page heading should contain "([^"]+)" \(it is "([^"]*)"\)/.exec(e);
  if (heading) return mk('different', `The page heading should contain "${heading[1]}", but it is "${heading[2] || 'empty'}".`, 'If the site is wrong, report it (bug); if the expectation changed, update the test.');
  if (/doesn't match the banner/.test(e)) return mk('different', e.split('\n')[0].replace(/^Step \d+ "[^"]*" failed:\s*/, ''), 'Report it to the site team (wrong banner link), or update the banner if the campaign changed.');
  const exp = /Expected(?: string| substring| pattern| value)?: (.+)\n\s*Received(?: string| value)?: (.+)/.exec(e);
  if (exp) return mk('different', `Expected ${exp[1].trim()}, but the page shows ${exp[2].trim()}.`, 'If the site is wrong, report it (bug); if the expectation changed, update the test.');

  if (/element\(s\) not found|not found on the page|no link or button named|no field named|waiting for locator|Timeout \d+ms exceeded|should be visible|not visible/i.test(e)) {
    const w = what(e);
    return mk('missing', w ? `"${w}" was not found on the page.` : 'An element the test needs was not found on the page.', 'Open the step screenshot: if the page changed, press "Heal with Playwright healer"; if the element should be there, it is a site bug.');
  }
  return mk('other', e.split('\n')[0].slice(0, 200) || 'The test failed.', 'Open the steps and the screenshot below to see where it stopped.');
}
