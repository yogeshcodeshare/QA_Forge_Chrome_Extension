import type { BannerCheck, PageKind, PlanStep } from '../ai/plan';
import { ID_SRC } from './caseId';

/**
 * Read a QA Forge-generated spec back into its plan steps, so the extension can run it itself in a
 * Chrome tab group (plan 1C). Generated specs have a fixed shape:
 *
 *   test("TC-HOME-009 Title", { tag: [...] }, async ({ page }) => {
 *     test.fail(true, "Known bug: …");            (optional)
 *     // 1. Open the home page
 *     await visualStep(page, "Open the home page", async () => {
 *       await R.open(page, "/");
 *     });
 *
 * Anything else in a test (hand-written code, edited specs) makes that test "needs the runner".
 */

export interface SpecCase {
  id: string;
  title: string;
  tags: string[];
  plan: PlanStep[];
  knownBug?: string;
  /** Why the extension can't run this test itself (then it runs with the runner or in GitHub). */
  unsupported?: string;
}

const KINDS = ['product', 'category', 'search', 'home', 'page'];

/** Arguments after `page, ` as JSON values: strings, arrays, and object literals with bare keys. */
function parseArgs(src: string): unknown[] | null {
  const json = src.replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":');
  try {
    return JSON.parse(`[${json}]`) as unknown[];
  } catch {
    return null;
  }
}

function toStep(say: string, line: string, data: Record<string, string>): PlanStep | string {
  const t = line.trim().replace(/;$/, '');
  if (/^await page\.goBack\(/.test(t)) return { do: 'back', say };
  const m = /^await R\.(\w+)\(page(?:,\s*([\s\S]*))?\)$/.exec(t);
  if (!m) return `unknown line: ${t.slice(0, 80)}`;
  const fn = m[1];
  let raw = m[2] ?? '';
  // fill(page, "Field", d.key): test data from test-data/data.json (ai.<TC id>)
  const dataRef = /,\s*d\.(\w+)\s*$/.exec(raw);
  if (dataRef) raw = raw.replace(/,\s*d\.\w+\s*$/, `, ${JSON.stringify(data[dataRef[1]] ?? '')}`);
  const a = parseArgs(raw);
  if (!a) return `can't read the arguments of R.${fn}`;
  const s = (i: number): string => String(a[i] ?? '');
  switch (fn) {
    case 'open':
      return { do: 'open', say, path: s(0) };
    case 'click':
      return { do: 'click', say, text: s(0), ...(a[1] ? { within: s(1) } : {}) };
    case 'fill':
      return { do: 'fill', say, field: s(0), value: s(1) };
    case 'press':
      return { do: 'press', say, key: s(0) };
    case 'visible':
      return { do: 'visible', say, text: s(0) };
    case 'landsOnPath':
      return { do: 'landsOnPath', say, path: s(0) };
    case 'expectPageKind':
      return KINDS.includes(s(0)) ? { do: 'pageKind', say, kind: s(0) as PageKind } : `unknown page kind ${s(0)}`;
    case 'headingContains':
      return { do: 'headingContains', say, text: s(0) };
    case 'categoryHasProducts':
      return { do: 'categoryHasProducts', say };
    case 'categoryContainsProduct':
      return { do: 'categoryContainsProduct', say, name: s(0) };
    case 'productTitleMatches':
      return { do: 'productTitleMatches', say, text: s(0) };
    case 'productBuyable':
      return { do: 'productBuyable', say };
    case 'landingMatches': {
      const o = (a[0] ?? {}) as { linkText?: string; bannerText?: string; imageFiles?: string[] };
      return { do: 'landingMatches', say, linkText: o.linkText ?? '', bannerText: o.bannerText ?? '', ...(o.imageFiles?.length ? { imageFiles: o.imageFiles } : {}) };
    }
    case 'imagesHaveAlt':
    case 'imagesLoad':
    case 'linksNotBroken':
      return { do: fn, say };
    case 'eachBannerButton':
      return { do: 'forEachBannerButton', say, checks: ((a[0] as string[] | undefined) ?? ['landingMatches']) as BannerCheck[] };
    // G4 general steps
    case 'select':
      return { do: 'select', say, field: s(0), option: s(1) };
    case 'check':
      return { do: 'check', say, field: s(0), on: a[1] !== false };
    case 'hover':
      return { do: 'hover', say, text: s(0) };
    case 'urlContains':
    case 'titleContains':
    case 'waitGone':
      return { do: fn, say, text: s(0) };
    case 'textIn':
      return { do: 'textIn', say, region: s(0), text: s(1) };
    case 'countAtLeast':
      return { do: 'countAtLeast', say, text: s(0), n: Number(a[1]) || 1 };
    case 'fieldError':
      return { do: 'fieldError', say, field: s(0), ...(a[1] ? { text: s(1) } : {}) };
    case 'tableHas':
      return { do: 'tableHas', say, cells: (a[0] as string[]) ?? [] };
    case 'clickInFrame':
    case 'fillInFrame':
    case 'download':
      return `R.${fn} (frames and downloads) runs with the runner on this PC or in GitHub`;
    default:
      return `R.${fn} is not supported in the browser yet`;
  }
}

export function specToCases(code: string, data: Record<string, Record<string, string>> = {}): SpecCase[] {
  const out: SpecCase[] = [];
  const src = code.replace(/\r\n/g, '\n');
  const re = /test\(\s*"((?:[^"\\]|\\.)*)"\s*,\s*\{\s*tag:\s*\[([^\]]*)\]\s*\}\s*,\s*async\s*\(\{\s*page(\s*:\s*start)?\s*\}\)\s*=>\s*\{/g;
  let m: RegExpExecArray | null;
  const starts: { full: string; tags: string[]; at: number; head: number }[] = [];
  while ((m = re.exec(src))) {
    starts.push({ full: JSON.parse(`"${m[1]}"`) as string, tags: [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]), at: re.lastIndex, head: m.index });
  }
  starts.forEach((st, k) => {
    const body = src.slice(st.at, k + 1 < starts.length ? starts[k + 1].head : src.length);
    const idm = new RegExp(`^(${ID_SRC})\\s+(.*)$`).exec(st.full);
    const c: SpecCase = { id: idm?.[1] ?? st.full, title: idm?.[2] ?? st.full, tags: st.tags, plan: [] };
    const kb = /test\.fail\(true,\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')\)/.exec(body);
    if (kb) c.knownBug = (kb[1] !== undefined ? (JSON.parse(`"${kb[1]}"`) as string) : kb[2]).replace(/^Known bug:\s*/, '');
    const steps = [...body.matchAll(/await visualStep\(page,\s*"((?:[^"\\]|\\.)*)",\s*async \(\) => \{\n([\s\S]*?)\n\s*\}\);/g)];
    if (/page = await R\.clickNewTab/.test(body)) c.unsupported = 'opens a new tab: runs with the runner on this PC or in GitHub';
    else if (!steps.length) c.unsupported = 'not a QA Forge-generated test (no plan steps)';
    for (const s of c.unsupported ? [] : steps) {
      const say = JSON.parse(`"${s[1]}"`) as string;
      const lines = s[2].split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//'));
      if (lines.length !== 1) {
        c.unsupported = `step "${say}" has custom code`;
        break;
      }
      const step = toStep(say, lines[0], data[c.id] ?? {});
      if (typeof step === 'string') {
        c.unsupported = step;
        break;
      }
      c.plan.push(step);
    }
    out.push(c);
  });
  return out;
}
