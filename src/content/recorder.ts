/**
 * In-page recorder. Injected on demand into the tab being recorded (chrome.scripting).
 * Captures user actions as steps, highlights the target for the screenshot, masks
 * sensitive fields while the screenshot is taken, and provides "check mode" (Alt+C).
 * Everything visible is drawn inside a closed shadow root so the site's CSS can't touch it.
 */
import { clickContext, collectFacts, type PageFacts } from '../core/facts';
import { accessibleName, buildLocators, interactiveTarget } from '../core/locator';
import { secretKind, type SecretKind } from '../core/sensitive';
import type { CheckKind, Step } from '../core/steps';
import type { ContentToSw, Rect, SwToContent } from '../shared/messages';

declare global {
  interface Window {
    __qaForgeRecorder?: { stop: () => void; remount: () => void };
  }
}

(() => {
  if (window.__qaForgeRecorder) {
    window.__qaForgeRecorder.remount?.(); // already injected in this document: only put the overlay back if the page removed it
    return;
  }

  const host = document.createElement('qa-forge-overlay');
  host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      .box{position:fixed;border:3px solid #e53e3e;border-radius:6px;box-shadow:0 0 0 4px rgba(229,62,62,.25);pointer-events:none;display:none}
      .box.check{border-color:#5b4bdb;box-shadow:0 0 0 4px rgba(91,75,219,.25)}
      .badge{position:fixed;top:10px;right:10px;background:#e53e3e;color:#fff;font:700 12px system-ui,sans-serif;border-radius:999px;padding:4px 10px}
      .badge.check{background:#5b4bdb}
      .menu{position:fixed;display:none;pointer-events:auto;background:#fff;color:#1d2430;border:1px solid #e3e7ee;border-radius:10px;
            box-shadow:0 8px 24px rgba(0,0,0,.18);padding:6px;font:13px system-ui,sans-serif;width:230px}
      .menu b{display:block;padding:4px 8px 6px;font-size:12px;color:#6b7584;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .menu button{display:block;width:100%;text-align:left;border:0;background:none;padding:6px 8px;border-radius:6px;cursor:pointer;font:inherit;color:inherit}
      .menu button:hover,.menu button:focus{background:#ece9ff;outline:none}
      .mask{position:fixed;background:#9aa3b2;border-radius:4px;display:none}
    </style>
    <div class="badge" part="badge">● REC</div>
    <div class="box"></div>
    <div class="menu" role="menu"></div>`;
  // Injected as soon as a new page starts (see sw/recording.ts): the page may not have its <html> element yet.
  const mount = (): void => {
    if (!host.isConnected && document.documentElement) document.documentElement.appendChild(host);
  };
  if (document.documentElement) mount();
  else document.addEventListener('readystatechange', mount, { once: true });
  // still missing after parsing (whole-page rebuild by the site's script): put it back
  document.addEventListener('DOMContentLoaded', mount, { once: true });
  const badge = root.querySelector('.badge') as HTMLElement;
  const box = root.querySelector('.box') as HTMLElement;
  const menu = root.querySelector('.menu') as HTMLElement;

  let checkMode = false;
  let hoverEl: Element | null = null;
  const inputTimers = new Map<Element, number>();
  // Typing: one step per "typing session" in a field (focus -> leave). When you pause typing the step is
  // added with a screenshot; typing more in the same field updates that same step; leaving the field
  // (click elsewhere, Tab, Enter) ends the session.
  const TYPING_PAUSE_MS = 1000;
  const pending = new Set<Element>();
  const typingId = new WeakMap<Element, string>();
  const sessionOf = (el: Element): string => {
    let id = typingId.get(el);
    if (!id) typingId.set(el, (id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`));
    return id;
  };
  const endSession = (el: Element): void => void typingId.delete(el);
  /** Filled by the browser's password manager / autofill, not typed. */
  const autofilled = (el: Element): boolean => {
    for (const sel of [':autofill', ':-webkit-autofill']) {
      try {
        if (el.matches(sel)) return true;
      } catch {
        /* selector not supported */
      }
    }
    return false;
  };
  // Fields the user really typed/pasted into. Browser autofill (saved logins) fills fields
  // without any key press; those values must never become recorded steps.
  const userEdited = new WeakSet<Element>();
  const markEdited = (e: Event): void => {
    if (e.isTrusted && e.target instanceof Element) userEdited.add(e.target);
  };
  const masks: HTMLElement[] = [];

  const send = (msg: ContentToSw): Promise<unknown> => chrome.runtime.sendMessage(msg).catch(() => undefined);
  const rectOf = (el: Element): Rect => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  };
  const ours = (e: Event): boolean => e.composedPath().includes(host);

  function showBox(el: Element | null, kind: 'rec' | 'check' = 'rec'): void {
    if (!el) {
      box.style.display = 'none';
      return;
    }
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { display: 'block', left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px` });
    box.classList.toggle('check', kind === 'check');
  }

  /** Fields that were a password at some point: the "show password" eye makes them plain text, still secret. */
  const wasPassword = new WeakSet<Element>();
  /** Phase 1.1: password, card, CVC, expiry, one-time code, PIN or ID number field (any site, most languages). */
  function secretOf(el: Element): SecretKind | null {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return null;
    if (el instanceof HTMLInputElement && el.type === 'password') wasPassword.add(el);
    let label = '';
    try {
      label = accessibleName(el);
    } catch {
      /* no name */
    }
    return secretKind({ type: el instanceof HTMLInputElement ? el.type : 'textarea', autocomplete: el.getAttribute('autocomplete') ?? '', name: el.name, id: el.id, label, placeholder: el.placeholder, wasPassword: wasPassword.has(el) });
  }

  /** Grey boxes over secret fields, card-payment frames and [data-qa-mask] while the screenshot is taken. */
  function applyMasks(): void {
    mount(); // the page may have rebuilt <html> and removed the overlay: the covers must be on the page
    clearMasks(); // never two sets of covers
    const targets = [...document.querySelectorAll('input,textarea,[data-qa-mask],iframe[src*="pay" i],iframe[name*="card" i],iframe[title*="card" i],iframe[title*="payment" i]')].filter(
      (el) => el.tagName === 'IFRAME' || el.hasAttribute('data-qa-mask') || !!secretOf(el),
    );
    for (const el of targets) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const m = document.createElement('div');
      m.className = 'mask';
      Object.assign(m.style, { display: 'block', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      root.appendChild(m);
      masks.push(m);
    }
  }
  function clearMasks(): void {
    masks.splice(0).forEach((m) => m.remove());
  }

  /** Highlight → ask the SW to record + screenshot → clear highlight. */
  async function record(step: Omit<Step, 'id' | 'idx' | 'ts' | 'screenshotId'>, el?: Element): Promise<void> {
    if (el) showBox(el);
    applyMasks();
    // Send at once: a link click unloads this page within milliseconds, and a step sent later was lost.
    // The service worker stores the step first, then waits a moment (outline/masks painted) and captures.
    await send({ type: 'REC_EVENT', step, rect: el ? rectOf(el) : undefined });
    clearMasks();
    if (!checkMode) showBox(null);
  }

  const base = (): { url: string } => ({ url: location.href });

  // ---- normal recording ----
  function onClick(e: MouseEvent): void {
    if (ours(e) || !e.isTrusted) return;
    if (checkMode) return onCheckClick(e);
    const raw = e.target as Element;
    const el = interactiveTarget(raw);
    const tag = el.tagName;
    const type = (el as HTMLInputElement).type;
    // Selects are recorded on change. A click into a text box is recorded too (on some sites the "search icon"
    // IS the collapsed search box); the service worker drops it if the next step is typing in that same box.
    if (tag === 'SELECT') return;
    if ((tag === 'INPUT' && !['button', 'submit', 'reset', 'image', 'checkbox', 'radio'].includes(type)) || tag === 'TEXTAREA') {
      if (document.activeElement === el && e.detail < 2 && el.getAttribute('data-qf-clicked') === '1') return; // already in it
      el.setAttribute('data-qf-clicked', '1');
      el.addEventListener('blur', () => el.removeAttribute('data-qf-clicked'), { once: true });
      const { primary, fallbacks } = buildLocators(el);
      void record({ type: 'click', ...base(), locator: primary, fallbacks, intoField: true }, el);
      return;
    }
    if (tag === 'INPUT' && (type === 'checkbox' || type === 'radio')) return; // handled in onChange
    // A label of a checkbox/radio/select is recorded through its control; a label of a text box is a real
    // action of its own (e.g. a search icon that is the search box's label and opens the search field).
    const ctl = tag === 'LABEL' ? (el as HTMLLabelElement).control : null;
    if (ctl && (ctl instanceof HTMLSelectElement || (ctl instanceof HTMLInputElement && ['checkbox', 'radio', 'file'].includes(ctl.type)))) return;
    // Clicking plain content (text, an image that isn't a link) while reading a page is not an
    // action. Only record it if the page treats it as clickable (pointer cursor / click handler).
    if (!isInteractive(el) && !isClickable(el)) return;
    const { primary, fallbacks } = buildLocators(el);
    void record({ type: 'click', ...base(), locator: primary, fallbacks, context: clickContext(el) }, el);
  }

  /** Links, buttons, form controls and ARIA widgets are always real actions. */
  function isInteractive(el: Element): boolean {
    return el.matches('a[href],button,input,select,textarea,label,summary,[role="button"],[role="link"],[role="checkbox"],[role="tab"],[role="menuitem"],[role="option"],[contenteditable="true"]');
  }

  function isClickable(el: Element): boolean {
    if (el.hasAttribute('onclick') || el.getAttribute('tabindex') === '0') return true;
    for (let cur: Element | null = el; cur && cur !== document.body; cur = cur.parentElement) {
      if (getComputedStyle(cur).cursor === 'pointer') return true;
    }
    return false;
  }

  function onInput(e: Event): void {
    if (ours(e) || !e.isTrusted || checkMode) return;
    const el = e.target as HTMLInputElement | HTMLTextAreaElement;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
    if (el instanceof HTMLInputElement && ['checkbox', 'radio', 'file'].includes(el.type)) return;
    if (el instanceof HTMLInputElement && el.type === 'password') wasPassword.add(el);
    if (!userEdited.has(el) || autofilled(el)) return; // password manager / autofill / script, not the user
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return; // hidden field (e.g. a closed login pop-up)
    pending.add(el);
    window.clearTimeout(inputTimers.get(el));
    inputTimers.set(el, window.setTimeout(() => flushFill(el), TYPING_PAUSE_MS));
  }

  /** Add (or update, in the same typing session) the "Type ..." step with a fresh screenshot. */
  function flushFill(el: HTMLInputElement | HTMLTextAreaElement): void {
    window.clearTimeout(inputTimers.get(el));
    inputTimers.delete(el);
    if (!pending.has(el)) return;
    pending.delete(el);
    const secret = secretOf(el);
    const masked = !!secret;
    const { primary, fallbacks } = buildLocators(el);
    void record({ type: 'fill', ...base(), locator: primary, fallbacks, value: masked ? '' : el.value, masked, ...(secret && secret !== 'password' ? { secret } : {}), typingId: sessionOf(el) }, el);
  }

  function onFocusOut(e: FocusEvent): void {
    const el = e.target;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
    flushFill(el);
    endSession(el);
  }

  function onChange(e: Event): void {
    if (ours(e) || !e.isTrusted || checkMode) return;
    const el = e.target as Element;
    if (el instanceof HTMLSelectElement) {
      const { primary, fallbacks } = buildLocators(el);
      const label = el.selectedOptions[0]?.label ?? el.value;
      void record({ type: 'select', ...base(), locator: primary, fallbacks, value: label }, el);
    } else if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
      const { primary, fallbacks } = buildLocators(el);
      void record({ type: el.checked ? 'check' : 'uncheck', ...base(), locator: primary, fallbacks }, el);
    } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      flushFill(el);
    }
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (ours(e) || !e.isTrusted) return;
    // Chrome's password manager fires key events with key "Unidentified" when it fills a form: not typing.
    if (e.key && !['Shift', 'Control', 'Alt', 'Meta', 'Tab', 'Escape', 'Unidentified'].includes(e.key)) markEdited(e);
    if (checkMode && e.key === 'Escape') return setCheckMode(false, true);
    if (checkMode) return;
    const el = e.target as Element;
    if (e.key === 'Enter' && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
      if (el instanceof HTMLTextAreaElement) return;
      flushFill(el); // make sure the typed value is recorded before Enter
      endSession(el); // typing after Enter is a new step
      const { primary, fallbacks } = buildLocators(el);
      void record({ type: 'press', ...base(), locator: primary, fallbacks, value: 'Enter' }, el);
    }
  }

  // ---- check mode (Alt+C) ----
  function setCheckMode(on: boolean, notify = false): void {
    checkMode = on;
    badge.textContent = on ? '✓ CHECK: click an element (Esc to cancel)' : '● REC';
    badge.classList.toggle('check', on);
    hoverEl = null;
    showBox(null);
    menu.style.display = 'none';
    if (!on && notify) void send({ type: 'REC_CHECK_EXIT' });
  }

  function onMove(e: MouseEvent): void {
    if (!checkMode || menu.style.display === 'block' || ours(e)) return;
    const el = e.target as Element;
    if (el !== hoverEl) {
      hoverEl = el;
      showBox(el, 'check');
    }
  }

  function onCheckClick(e: MouseEvent): void {
    e.preventDefault();
    e.stopImmediatePropagation();
    const el = e.target as Element;
    hoverEl = el;
    showBox(el, 'check');
    openMenu(el, e.clientX, e.clientY);
  }

  function openMenu(el: Element, x: number, y: number): void {
    const text = (el as HTMLElement).innerText?.replace(/\s+/g, ' ').trim().slice(0, 80) ?? '';
    const value = (el as HTMLInputElement).value;
    const { primary } = buildLocators(el);
    const items: [string, CheckKind, string | undefined][] = [
      ['✓ is visible', 'visible', undefined],
      ...(text ? ([[`has text "${text.slice(0, 30)}"`, 'hasText', text]] as [string, CheckKind, string][]) : []),
      ...(text ? ([[`contains text…`, 'containsText', text]] as [string, CheckKind, string][]) : []),
      ...(value !== undefined && value !== '' ? ([[`has value "${value.slice(0, 30)}"`, 'hasValue', value]] as [string, CheckKind, string][]) : []),
      [`URL contains "${location.pathname.slice(0, 30)}"`, 'urlContains', location.pathname],
    ];
    menu.innerHTML = `<b>Check on ${escapeHtml(primary.kind === 'role' ? `${primary.role} "${primary.name}"` : primary.kind === 'css' ? primary.css! : primary.name ?? primary.text ?? primary.testId ?? '')}</b>`;
    for (const [label, check, v] of items) {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = (ev) => {
        ev.stopPropagation();
        let val = v;
        if (check === 'containsText') {
          const typed = prompt('Text the element should contain:', text);
          if (typed === null) return;
          val = typed;
        }
        const { primary: loc, fallbacks } = buildLocators(el);
        menu.style.display = 'none';
        void record({ type: 'assert', ...base(), check, value: val, locator: check === 'urlContains' ? undefined : loc, fallbacks: check === 'urlContains' ? undefined : fallbacks }, el).then(() =>
          setCheckMode(false, true),
        );
      };
      menu.appendChild(b);
    }
    const cancel = document.createElement('button');
    cancel.textContent = 'Cancel';
    cancel.onclick = (ev) => {
      ev.stopPropagation();
      setCheckMode(false, true);
    };
    menu.appendChild(cancel);
    Object.assign(menu.style, { display: 'block', left: `${Math.min(x + 8, innerWidth - 250)}px`, top: `${Math.min(y + 8, innerHeight - 230)}px` });
    (menu.querySelector('button') as HTMLButtonElement)?.focus();
  }

  /** What kind of page this is (for the "Lands on …" step) plus page facts for the AI. */
  function describePage(): { kind: string; heading: string; title: string; facts: PageFacts } {
    const facts = collectFacts(document, location);
    return { kind: facts.kind, heading: facts.heading, title: facts.title, facts };
  }

  const escapeHtml = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

  // ---- wiring ----
  // Phase 2.10: one switch removes every listener on Stop (some were left behind and kept recording typing)
  const off = new AbortController();
  const opts = { capture: true, signal: off.signal };
  addEventListener('click', onClick, opts);
  addEventListener('input', onInput, opts);
  addEventListener('change', onChange, opts);
  addEventListener('keydown', onKeyDown, opts);
  addEventListener('mousemove', onMove, opts);
  addEventListener('focusout', onFocusOut, opts);
  for (const t of ['paste', 'cut', 'drop', 'compositionend']) addEventListener(t, markEdited, opts);
  // Flush pending typing before the page unloads (e.g. a link click right after typing).
  addEventListener('pagehide', () => [...pending].forEach((el) => flushFill(el as HTMLInputElement)), opts);

  const onMessage = (msg: SwToContent, _sender: chrome.runtime.MessageSender, reply: (r?: unknown) => void): true | undefined => {
    if (msg.type === 'REC_STOP') stop();
    else if (msg.type === 'REC_CHECK_MODE') setCheckMode(msg.on);
    else if (msg.type === 'REC_PING') reply({ alive: true, url: location.href });
    else if (msg.type === 'REC_FACTS') reply(describePage().facts);
    else if (msg.type === 'REC_MASK') {
      if (!msg.on) {
        clearMasks();
        reply({ ok: true });
        return true;
      }
      applyMasks();
      // answer once the covers are painted, so the screenshot shows them
      requestAnimationFrame(() => requestAnimationFrame(() => reply({ ok: true })));
      return true;
    }
    return undefined;
  };
  chrome.runtime.onMessage.addListener(onMessage);

  function stop(): void {
    off.abort();
    chrome.runtime.onMessage.removeListener(onMessage);
    host.remove();
    delete window.__qaForgeRecorder;
  }

  window.__qaForgeRecorder = { stop, remount: mount };
  // The listeners above work at once; the page description waits until the page is parsed.
  const ready = (): void => void send({ type: 'REC_READY', url: location.href, page: describePage() });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, { once: true, signal: off.signal });
  else ready();
})();
