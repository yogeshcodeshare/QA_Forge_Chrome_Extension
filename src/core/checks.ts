import type { CheckKind } from './steps';

/** Evaluate a recorded check against the live page (used by Live replay). Pure DOM, unit-testable. */
export function evaluateCheck(check: CheckKind, el: Element | null, expected: string | undefined, url: string): { ok: boolean; actual: string } {
  const norm = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
  switch (check) {
    case 'urlContains':
      return { ok: url.includes(expected ?? ''), actual: url };
    case 'visible':
      return { ok: !!el, actual: el ? 'visible' : 'not found' };
    case 'hasText': {
      const t = norm((el as HTMLElement | null)?.innerText ?? el?.textContent);
      return { ok: !!el && t === norm(expected), actual: t };
    }
    case 'containsText': {
      const t = norm((el as HTMLElement | null)?.innerText ?? el?.textContent);
      return { ok: !!el && t.includes(norm(expected)), actual: t };
    }
    case 'hasValue': {
      const v = (el as HTMLInputElement | null)?.value ?? '';
      return { ok: !!el && v === (expected ?? ''), actual: v };
    }
    case 'count':
      return { ok: false, actual: 'count checks are verified by Playwright only' };
  }
}
