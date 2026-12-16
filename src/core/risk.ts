/**
 * G1 Production guard. A test case's risk:
 *  - "payment": it pays, orders or books for real (checkout, place order, card, wallet top-up…). Never runs on production.
 *  - "destructive": it creates or changes real data (account, address, review, form sent, delete…). Runs on production
 *    only when the tester ticks "also run tests that change real data".
 * The rules below suggest it from the case's words and plan steps (any site, several languages), the AI suggests it in
 * its proposal, and the tester confirms it on the review screen. It is written as a tag (@payment / @destructive)
 * into the spec, so every run (panel, this PC, nightly, after a deployment) can leave it out.
 */
import { environmentOf } from './runs';
import type { TestCase } from './types';
import { schemaUpdate, SCHEMA_PATH } from './schemaSync';

export type Risk = 'payment' | 'destructive';
export const RISKS: Risk[] = ['payment', 'destructive'];

export const RISK_LABEL: Record<Risk | 'none', string> = {
  none: 'Safe on production',
  payment: 'Pays / orders (never on production)',
  destructive: 'Changes real data',
};

// Words, in English plus common Arabic / French / Spanish / German / Hindi transliterations used on shops.
const PAYMENT = [
  /\bcheck ?out\b/i, /\bplace (the |an |my )?order\b/i, /\bconfirm (the |my )?(order|purchase|booking|payment)\b/i, /\bcomplete (the |my )?(order|purchase|booking|payment)\b/i,
  /\bsubmit (the |my )?(order|payment)\b/i, /\bpay(ment| now|s|ing)?\b/i, /\bbuy now\b/i, /\bpurchase\b/i, /\bcredit card\b/i, /\bdebit card\b/i, /\bcard (number|details)\b/i,
  /\bcvv\b|\bcvc\b/i, /\bapple pay\b|\bgoogle pay\b|\bpaypal\b|\bstripe\b|\bklarna\b|\btabby\b|\btamara\b|\bmada\b/i, /\bcash on delivery\b|\bcod\b/i,
  /\btop[- ]?up\b/i, /\bbook (now|the|a)\b/i, /\bbooking confirm/i, /\btransfer (money|funds)\b/i, /\bsend money\b/i, /\bdonat(e|ion)\b/i, /\bsubscription (plan|purchase)\b/i,
  /الدفع|إتمام الطلب|اطلب الآن|شراء/, /\bpasser (la )?commande\b|\bpayer\b/i, /\brealizar pedido\b|\bpagar\b/i, /\bzahlungspflichtig\b|\bjetzt kaufen\b|\bbezahlen\b/i,
];
const DESTRUCTIVE = [
  /\bdelete\b|\bremove (my |the )?(account|address|card|profile|user)\b/i, /\bcancel (the |my )?(order|booking|subscription)\b/i, /\bdeactivate\b|\bclose (my |the )?account\b/i,
  /\b(create|register|open) (an? |my |new )?account\b/i, /\bsign ?up\b|\bregister\b|\bregistration\b/i,
  /\b(save|update|change|edit) (my |the )?(profile|address|password|email|phone|details|account|settings|preferences)\b/i, /\badd (a |new )?(address|card|payment method)\b/i,
  /\b(write|post|submit|leave) (a |the )?(review|comment|rating|feedback)\b/i, /\bsubmit (the )?(form|application|request|enquiry|inquiry|ticket|claim)\b/i, /\bsend (the )?(message|enquiry|inquiry|form)\b/i,
  /\bsubscribe\b|\bnewsletter sign/i, /\bupload\b/i, /\breset (my |the )?password\b/i, /\bunsubscribe\b/i, /\bapply (for|now)\b/i,
  /حذف|تسجيل حساب|إنشاء حساب/, /\bsupprimer\b|\bcréer un compte\b/i, /\beliminar\b|\bcrear cuenta\b/i, /\blöschen\b|\bkonto erstellen\b/i,
];
// Look-only wording that mentions risky words without doing them ("the checkout button is visible").
const ONLY_LOOKS = /\b(is|are) (visible|shown|displayed|present)\b|\bshows?\b.*\b(button|link)\b|\bnavigat(es|e) to\b.*\b(page)\b/i;

export interface RiskInput {
  title?: string;
  steps?: string[];
  expected?: string;
  /** Plan steps as text (e.g. "click button Place order", "fill Card number"). */
  actions?: string[];
}

/** The suggested risk with the words that triggered it, or null when nothing risky is done. */
export function suggestRisk(c: RiskInput): { risk: Risk; why: string } | null {
  // What the test DOES: the actions/steps. The title and expected result help, unless they only look at something.
  const doing = [...(c.actions ?? []), ...(c.steps ?? [])];
  const said = [c.title ?? '', c.expected ?? ''].filter((t) => t && !ONLY_LOOKS.test(t));
  const texts = [...doing, ...said];
  for (const [risk, list] of [['payment', PAYMENT], ['destructive', DESTRUCTIVE]] as const) {
    for (const t of texts) {
      if (ONLY_LOOKS.test(t) && !doing.includes(t)) continue;
      const hit = list.map((re) => re.exec(t)).find(Boolean);
      // "Add to cart" / "view cart" / "open the checkout page only" are not payments
      if (hit && !(risk === 'payment' && /\b(add(ed)? to (cart|bag|basket)|view (cart|bag)|mini ?cart)\b/i.test(t) && !/place|confirm|complete|pay now|card/i.test(t))) {
        return { risk, why: `"${hit[0].trim()}" in "${t.slice(0, 80)}"` };
      }
    }
  }
  return null;
}

/** The risk of a saved case: what the tester / AI set, else what the rules see. */
export const riskOf = (tc: Pick<TestCase, 'risk' | 'title' | 'steps' | 'expected'>): Risk | null =>
  tc.risk === 'none' ? null : tc.risk ?? suggestRisk({ title: tc.title, steps: tc.steps, expected: tc.expected })?.risk ?? null;

export const riskTag = (r: Risk | null | undefined): string[] => (r ? [`@${r}`] : []);

/**
 * Add the risk tag to EVERY test in a spec (Phase 0.6: a file with two tests used to get it on the first only, and a
 * file that mentioned the tag anywhere was skipped). Tests that already have it are left as they are.
 */
export function tagSpec(src: string, risk: Risk): string {
  const tag = `'@${risk}'`;
  const has = (list: string): boolean => list.includes(tag) || list.includes(`"@${risk}"`);
  // test('…', { tag: [ … ] }, async …  → add to the list
  let out = src.replace(/(\btest(?:\.\w+)?\(\s*(['"`])(?:(?!\2).)*\2\s*,\s*\{[^{}]*?\btag:\s*\[)([^\]]*)\]/g, (m, a, _q, list: string) => (has(list) ? m : `${a}${tag}, ${list}]`));
  // test('…', async ({ page }) => …  → add a tag list
  out = out.replace(/(\btest(?:\.only)?\(\s*(['"`])(?:(?!\2).)*\2\s*,)(\s*async\b)/g, (_m, a, _q, b) => `${a} { tag: [${tag}] },${b}`);
  return out;
}

/** Cases whose risk the rules see but that were saved without one (before G1). */
export const untaggedRisky = (cases: TestCase[]): (TestCase & { suggested: Risk; why: string })[] =>
  cases.flatMap((tc) => {
    if (tc.risk) return [];
    const s = suggestRisk({ title: tc.title, steps: tc.steps, expected: tc.expected });
    return s ? [{ ...tc, suggested: s.risk, why: s.why }] : [];
  });

/**
 * One commit: each case JSON gets its risk (riskBy tester: the tester pressed the button after seeing the list) and
 * its spec gets the tag, so nightly / after-deployment runs on GitHub also leave it out.
 */
export async function applyRiskTags(
  gh: { getHeadSha(o: string, r: string, b: string): Promise<string>; getTree(o: string, r: string, s: string): Promise<{ path: string; sha: string }[]>; getBlobText(o: string, r: string, s: string): Promise<string>; commitFiles(o: string, r: string, b: string, c: { path: string; content: string }[], m: string): Promise<string> },
  p: { owner: string; repo: string; defaultBranch: string },
  picks: { tc: TestCase; risk: Risk | 'none' }[],
): Promise<{ files: number; sha: string }> {
  const head = await gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
  const tree = await gh.getTree(p.owner, p.repo, head);
  const sha = new Map(tree.map((t) => [t.path, t.sha]));
  const changes: { path: string; content: string }[] = [];
  const schemaSha = sha.get(SCHEMA_PATH);
  const schema = schemaUpdate(schemaSha ? await gh.getBlobText(p.owner, p.repo, schemaSha) : null);
  if (schema) changes.push({ path: SCHEMA_PATH, content: schema });
  for (const { tc, risk } of picks) {
    const jsonPath = tc.path ?? `testcases/${tc.page}/${tc.id}.json`;
    if (sha.has(jsonPath)) {
      const raw = JSON.parse(await gh.getBlobText(p.owner, p.repo, sha.get(jsonPath)!)) as TestCase;
      changes.push({ path: jsonPath, content: `${JSON.stringify({ ...raw, risk, riskBy: 'tester' }, null, 2)}\n` });
    }
    if (risk !== 'none' && tc.spec && sha.has(tc.spec)) {
      const src = await gh.getBlobText(p.owner, p.repo, sha.get(tc.spec)!);
      const next = tagSpec(src, risk);
      if (next !== src) changes.push({ path: tc.spec, content: next });
    }
  }
  if (!changes.length) return { files: 0, sha: head };
  const commit = await gh.commitFiles(p.owner, p.repo, p.defaultBranch, changes, `QA Forge: production guard tags for ${picks.map((x) => x.tc.id).join(', ')}`);
  return { files: changes.length, sha: commit };
}

// The final click that pays, orders or sends money (not "go to checkout", which only opens a page).
// Phase 0.2: matched on the button's own name, so quotes around it ('Click button "Pay"') don't matter.
const CUR = '(₹|\\$|€|£|¥|﷼|ر\\.س|rs\\.?|inr|usd|eur|gbp|sar|aed|qar|kwd|bhd|omr|egp)';
const FINAL_PAY = new RegExp(
  [
    '\\b(place|confirm|complete|submit|finish|review and place) (the |my |your )?(order|purchase|payment|booking|checkout)\\b',
    '^\\s*(confirm (and|&) )?pay(\\s*now|\\s*securely|\\s+with\\b.*|\\s*)$', // "Pay", "Pay now", "Confirm & Pay", "Pay with card"
    `\\bpay\\s*${CUR}?\\s*[\\d.,]+`, // "Pay ₹499", "Pay 29.99"
    `\\bpay\\s+${CUR}`, // "Pay SAR 199"
    '\\b(make|proceed to|continue to) payment\\b',
    '\\b(order|buy|book|subscribe|donate|checkout) now\\b',
    '\\bcomplete (checkout|purchase|payment)\\b',
    '\\b(authori[sz]e|confirm) (payment|transaction|transfer)\\b',
    '\\bbuy with 1-click\\b',
    '\\b(send money|transfer now|top[- ]?up now|donate)\\b',
    // Arabic, French, German, Spanish, Portuguese, Hindi
    'اطلب الآن', 'ادفع', 'إتمام الطلب', 'تأكيد الطلب', 'تأكيد الدفع',
    '\\bpasser (la )?commande\\b', '\\bpayer\\b', '\\bcommander\\b',
    '\\bjetzt (kaufen|bezahlen|bestellen)\\b', '\\bzahlungspflichtig\\b', '\\bbestellen\\b',
    '\\b(realizar|finalizar|confirmar) (pedido|compra|pago)\\b', '\\bpagar( ahora| agora)?\\b', '\\bcomprar (ahora|agora)\\b',
    'भुगतान करें', 'अभी खरीदें', 'ऑर्डर करें',
  ].join('|'),
  'i',
);
/** The button / link name inside a step text ('Click button "Pay ₹499"' → 'Pay ₹499'); the whole text otherwise. */
const namesIn = (text: string): string[] => {
  const quoted = [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  return quoted.length ? [...quoted, text] : [text];
};

/**
 * What a live step on a PRODUCTION site may do: "block" = pays / orders (never pressed), "ask" = changes real data
 * (the tester confirms), null = fine. `text` = the step in words ("Click button "Place order"").
 */
export function stepGuard(text: string): 'block' | 'ask' | null {
  if (namesIn(text).some((n) => FINAL_PAY.test(n))) return 'block';
  if (!/^(click|press|submit)/i.test(text.trim())) return null;
  return DESTRUCTIVE.some((re) => re.test(text)) ? 'ask' : null;
}

/** A production address? From the project's environments when known, else guessed from the host name. */
export function isProductionUrl(url: string, envs: { baseUrl: string; production?: boolean }[]): boolean {
  const host = (u: string): string => {
    try {
      return new URL(u).host;
    } catch {
      return '';
    }
  };
  const e = envs.find((x) => host(x.baseUrl) === host(url));
  if (e) return !!e.production;
  return environmentOf(url) === 'production'; // one rule everywhere (core/runs.ts)
}
