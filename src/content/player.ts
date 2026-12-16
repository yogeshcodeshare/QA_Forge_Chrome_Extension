/**
 * In-page helper for Live replay. Injected into the tab being replayed. It never clicks or types
 * itself (those come from the service worker through the debugger, so the site sees real input);
 * it finds elements, highlights them, checks assertions and shows the step badge.
 */
import { evaluateCheck } from '../core/checks';
import { detectProfile } from '../core/siteProfile';
import { buildLocators, candidates, resolve } from '../core/locator';
import * as rules from '../core/rulesDom';
import type { CheckKind, Locator } from '../core/steps';

declare global {
  interface Window {
    __qaForgePlayer?: true;
  }
}

export type PlayerMsg =
  | { type: 'PLAY_PING' }
  | { type: 'PLAY_LOCATE'; locator: Locator; fallbacks?: Locator[]; timeoutMs: number }
  | { type: 'PLAY_PREPARE_FILL'; locator: Locator; fallbacks?: Locator[] }
  | { type: 'PLAY_SELECT'; locator: Locator; fallbacks?: Locator[]; label: string; timeoutMs: number }
  | { type: 'PLAY_CHECK'; check: CheckKind; locator?: Locator; fallbacks?: Locator[]; value?: string; timeoutMs: number }
  | { type: 'PLAY_BADGE'; text: string; state: 'run' | 'ok' | 'fail' | 'pause' }
  /** Tab-group runs (plan steps): find a link/button/field by its visible name. */
  | { type: 'PLAY_FIND'; kind: 'target' | 'field'; name: string; within?: string; timeoutMs: number }
  | { type: 'PLAY_COOKIES'; own?: string; timeoutMs: number }
  | { type: 'PLAY_POPUP' }
  /** Tab-group runs: a rule check from the QA Forge rules, retried until it passes or times out. */
  | { type: 'PLAY_RULE'; rule: RuleName; args: unknown[]; timeoutMs: number }
  /** Tab-group runs: every banner button on the page (scrolls through the page first). */
  | { type: 'PLAY_BANNERS' }
  /** Tab-group runs: scroll down (lazy blocks), then pick a product this test has not opened. */
  | { type: 'PLAY_PICK_PRODUCT'; within?: string; done: string[] }
  | { type: 'PLAY_CLEAR' }
  /** Replay "fix with AI": the interactive elements on the page, numbered; then adopt the one the AI chose. */
  | { type: 'PLAY_CANDIDATES' }
  | { type: 'PLAY_ADOPT'; i: number }
  | { type: 'PLAY_DETECT_PROFILE' };

export type RuleName = 'visible' | 'headingContains' | 'pageKind' | 'categoryHasProducts' | 'categoryContainsProduct' | 'productTitleMatches' | 'productBuyable' | 'landingMatches' | 'imagesHaveAlt' | 'imagesLoad' | 'sectionShows' | 'sectionNoDuplicates' | 'titleContains' | 'textIn' | 'countAtLeast' | 'waitGone' | 'fieldError' | 'tableHas' | 'select' | 'check';

function runRule(rule: RuleName, a: unknown[]): rules.RuleResult {
  const s = (i: number): string => String(a[i] ?? '');
  switch (rule) {
    case 'visible':
      return rules.ruleVisible(document, s(0), a[1] === true);
    case 'titleContains':
      return rules.ruleTitleContains(document, s(0));
    case 'textIn':
      return rules.ruleTextIn(document, s(0), s(1));
    case 'countAtLeast':
      return rules.ruleCountAtLeast(document, s(0), Number(a[1]) || 1);
    case 'waitGone':
      return rules.ruleWaitGone(document, s(0));
    case 'fieldError':
      return rules.ruleFieldError(document, s(0), s(1));
    case 'tableHas':
      return rules.ruleTableHas(document, (a[0] as string[]) ?? []);
    case 'select':
      return rules.actSelect(document, s(0), s(1));
    case 'check':
      return rules.actCheck(document, s(0), a[1] !== false);
    case 'headingContains':
      return rules.ruleHeadingContains(document, s(0));
    case 'pageKind':
      return rules.rulePageKind(document, location, s(0));
    case 'categoryHasProducts':
      return rules.ruleCategoryHasProducts(document);
    case 'categoryContainsProduct':
      return rules.ruleCategoryContainsProduct(document, s(0));
    case 'productTitleMatches':
      return rules.ruleProductTitleMatches(document, location, s(0));
    case 'productBuyable':
      return rules.ruleProductBuyable(document);
    case 'landingMatches':
      return rules.ruleLandingMatches(document, location, a[0] as { linkText: string; bannerText: string; imageFiles?: string[] });
    case 'imagesHaveAlt':
      return rules.ruleImagesHaveAlt(document);
    case 'imagesLoad':
      return rules.ruleImagesLoad(document);
    case 'sectionShows':
      return rules.ruleSectionShows(document, s(0), (a[1] as string[]) ?? []);
    case 'sectionNoDuplicates':
      return rules.ruleSectionNoDuplicates(document, s(0));
  }
}

(() => {
  if (window.__qaForgePlayer) return;
  window.__qaForgePlayer = true;

  const host = document.createElement('qa-forge-player');
  host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    .box{position:fixed;border:3px solid #5b4bdb;border-radius:6px;box-shadow:0 0 0 6px rgba(91,75,219,.2);display:none;transition:all .15s}
    .badge{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);max-width:80vw;background:#5b4bdb;color:#fff;
      font:600 13px system-ui,sans-serif;border-radius:999px;padding:7px 14px;box-shadow:0 6px 18px rgba(0,0,0,.2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:none}
    .badge.ok{background:#1f9d55}.badge.fail{background:#d64545}.badge.pause{background:#b7791f}
  </style><div class="box"></div><div class="badge"></div>`;
  document.documentElement.appendChild(host);
  const box = root.querySelector('.box') as HTMLElement;
  const badge = root.querySelector('.badge') as HTMLElement;

  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

  function outline(el: Element | null): void {
    if (!el) return void (box.style.display = 'none');
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { display: 'block', left: `${r.left - 5}px`, top: `${r.top - 5}px`, width: `${r.width + 10}px`, height: `${r.height + 10}px` });
  }

  /** Wait (Playwright-style auto-wait) until the locator resolves to one visible element. */
  async function waitFor(locator: Locator, fallbacks: Locator[] | undefined, timeoutMs: number): Promise<{ el: Element | null; info: string }> {
    const end = Date.now() + timeoutMs;
    let last = '';
    while (Date.now() < end) {
      const r = resolve(document, locator, fallbacks);
      if (r.el) {
        const rect = r.el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return { el: r.el, info: r.viaFallback ? `found via fallback (${r.used.kind})` : '' };
        last = 'element is not visible yet';
      } else last = r.reason === 'ambiguous' ? `${r.count} elements match: the locator is ambiguous` : 'element not found';
      await sleep(120);
    }
    return { el: null, info: last };
  }

  /**
   * Scroll the element into view and return a point that really hits it. Carousels slide (smooth scroll or
   * transforms) after scrollIntoView, so the first measured position can belong to the next product: wait until
   * the element stops moving, and prefer a point where elementFromPoint is the element (or inside it).
   */
  async function center(el: Element): Promise<{ x: number; y: number; rect: DOMRect }> {
    el.scrollIntoView({ block: 'center', inline: 'center' });
    let rect = el.getBoundingClientRect();
    for (let i = 0; i < 20; i++) {
      await sleep(80);
      const r = el.getBoundingClientRect();
      const still = Math.abs(r.left - rect.left) < 1 && Math.abs(r.top - rect.top) < 1;
      rect = r;
      if (still && i >= 1) break;
    }
    const hits = (x: number, y: number): boolean => {
      const h = document.elementFromPoint(x, y);
      return !!h && (h === el || el.contains(h) || h.contains(el));
    };
    const pts: [number, number][] = [[0.5, 0.5], [0.5, 0.3], [0.3, 0.5], [0.7, 0.5], [0.5, 0.7]];
    for (const [fx, fy] of pts) {
      const x = rect.left + rect.width * fx;
      const y = rect.top + rect.height * fy;
      if (hits(x, y)) return { x, y, rect };
    }
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, rect };
  }

  async function handle(msg: PlayerMsg): Promise<unknown> {
    switch (msg.type) {
      case 'PLAY_PING':
        return { alive: true, url: location.href, ready: document.readyState };
      case 'PLAY_LOCATE': {
        const { el, info } = await waitFor(msg.locator, msg.fallbacks, msg.timeoutMs);
        if (!el) return { found: false, info };
        const c = await center(el);
        outline(el);
        return { found: true, x: c.x, y: c.y, info, checked: (el as HTMLInputElement).checked ?? null, dpr: devicePixelRatio };
      }
      case 'PLAY_PREPARE_FILL': {
        const r = resolve(document, msg.locator, msg.fallbacks);
        const el = r.el as HTMLInputElement | HTMLTextAreaElement | null;
        if (!el) return { ok: false };
        el.focus();
        el.select?.(); // typed text replaces the current value, like Playwright's fill()
        return { ok: true };
      }
      case 'PLAY_SELECT': {
        const { el, info } = await waitFor(msg.locator, msg.fallbacks, msg.timeoutMs);
        if (!(el instanceof HTMLSelectElement)) return { ok: false, info: info || 'not a dropdown' };
        await center(el);
        outline(el);
        const opt = [...el.options].find((o) => o.label === msg.label || o.text.trim() === msg.label);
        if (!opt) return { ok: false, info: `option "${msg.label}" not found` };
        el.value = opt.value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true };
      }
      case 'PLAY_CHECK': {
        const end = Date.now() + msg.timeoutMs;
        let res = { ok: false, actual: '' };
        // Retry until it passes or times out, like Playwright's web-first assertions.
        while (Date.now() < end) {
          const el = msg.locator ? resolve(document, msg.locator, msg.fallbacks).el : null;
          if (el) outline(el);
          res = evaluateCheck(msg.check, el, msg.value, location.href);
          if (res.ok) break;
          await sleep(150);
        }
        return res;
      }
      case 'PLAY_POPUP': {
        const el = rules.findPopupClose(document);
        return el ? { found: true, ...(await center(el)) } : { found: false, x: 0, y: 0 };
      }
      case 'PLAY_COOKIES': {
        const end = Date.now() + msg.timeoutMs;
        do {
          const el = rules.findCookieButton(document, msg.own);
          if (el) return { found: true, ...(await center(el)) };
          await sleep(150);
        } while (Date.now() < end);
        return { found: false, x: 0, y: 0 };
      }
      case 'PLAY_FIND': {
        const end = Date.now() + msg.timeoutMs;
        while (Date.now() < end) {
          const el = msg.kind === 'field' ? rules.findField(document, msg.name) : rules.findTarget(document, msg.name, msg.within);
          if (el) {
            const c = await center(el);
            outline(el);
            if (msg.kind === 'field') {
              (el as HTMLInputElement).focus();
              (el as HTMLInputElement).select?.(); // typed text replaces the value, like Playwright's fill()
            }
            return { found: true, x: c.x, y: c.y };
          }
          await sleep(150);
        }
        return { found: false, info: `no ${msg.kind === 'field' ? 'field' : 'link or button'} named "${msg.name}"${msg.within ? ` inside "${msg.within}"` : ''} on the page` };
      }
      case 'PLAY_RULE': {
        const end = Date.now() + msg.timeoutMs;
        let r: rules.RuleResult = { ok: false, message: '' };
        while (Date.now() < end) {
          r = runRule(msg.rule, msg.args);
          // blocks such as "Recently Viewed" load when scrolled to
          if (!r.ok && /^the page should have a "/.test(r.message)) window.scrollBy(0, 900);
          if (r.ok) break;
          await sleep(200);
        }
        return r;
      }
      case 'PLAY_BANNERS': {
        for (let y = 0; y < document.body.scrollHeight; y += 700) {
          window.scrollTo(0, y);
          await sleep(60);
        }
        window.scrollTo(0, 0);
        return rules.bannerButtons(document, innerWidth);
      }
      case 'PLAY_PICK_PRODUCT': {
        for (let y = 0; y < document.body.scrollHeight; y += 800) {
          window.scrollTo(0, y);
          await sleep(120);
        }
        return rules.pickProduct(document, msg.within, msg.done);
      }
      case 'PLAY_CANDIDATES':
        return candidates(document);
      case 'PLAY_DETECT_PROFILE':
        return detectProfile(document, location.href);
      case 'PLAY_ADOPT': {
        const el = document.querySelector(`[data-qa-forge-cand="${Number(msg.i)}"]`);
        if (!el) return { error: 'that element is gone' };
        outline(el);
        return buildLocators(el);
      }
      case 'PLAY_BADGE':
        badge.textContent = msg.text;
        badge.className = `badge ${msg.state === 'run' ? '' : msg.state}`;
        badge.style.display = 'block';
        return null;
      case 'PLAY_CLEAR':
        outline(null);
        badge.style.display = 'none';
        return null;
    }
  }

  chrome.runtime.onMessage.addListener((msg: PlayerMsg & { type: string }, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !msg?.type?.startsWith('PLAY_')) return false;
    // G3: the project's site profile comes with each message (the player is re-injected on every page)
    const prof = (msg as { profile?: unknown }).profile;
    if (prof && typeof prof === 'object') rules.setProfile(prof as Parameters<typeof rules.setProfile>[0]);
    handle(msg).then(reply, (e: Error) => reply({ error: e.message }));
    return true;
  });
})();
