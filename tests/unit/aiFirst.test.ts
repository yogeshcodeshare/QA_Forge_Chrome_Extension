// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain JS module (the runner ships without a build step)
import { askArgs, askInput, askProblem, imageFiles } from '../../runner/ask.mjs';
import { callAi, setLocalAi } from '../../src/ai/providers';
import { buildLocators, candidates, resolve } from '../../src/core/locator';
import { locatorExpr } from '../../src/core/codegen';
import { checkSite, normaliseUrl } from '../../src/core/siteCheck';
import { repairPrompt } from '../../src/ai/repair';

// chrome.storage.local in memory, for storage.ts
const mem: Record<string, unknown> = {};
beforeEach(() => {
  for (const k of Object.keys(mem)) delete mem[k];
  vi.stubGlobal('chrome', { storage: { local: { get: async (k: string) => ({ [k]: mem[k] }), set: async (o: Record<string, unknown>) => Object.assign(mem, o), remove: async (k: string) => delete mem[k] } } });
});

describe('AI first from the subscription on this PC, API key as fallback', () => {
  it('Auto picks Claude Code when the runner has it, with the API key as fallback', async () => {
    mem.aiCfg = { provider: 'gemini', model: 'gemini-2.5-flash', remember: true };
    mem.aiKey = 'k';
    setLocalAi(async () => 'x', async () => ({ claude: true, codex: false }));
    const { pickAi } = await import('../../src/ai/choose');
    const p = await pickAi();
    expect(p?.provider).toBe('claude-code');
    expect(p?.fallback?.provider).toBe('gemini');
    expect(p?.via).toBe('subscription');
  });

  it('when the subscription fails, the fallback answers and says so', async () => {
    setLocalAi(async () => {
      throw new Error('Not signed in');
    });
    const fetchImpl = async (): Promise<Response> => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }), { status: 200 });
    const r = await callAi({ provider: 'claude-code', model: '', key: '', fallback: { provider: 'gemini', model: 'm', key: 'k' } }, { system: 's', user: 'u' }, fetchImpl);
    expect(r.text).toBe('OK');
    expect(r.note).toMatch(/Claude Code.*did not answer.*Gemini answered instead/);
  });

  it('screenshots go to Claude Code as files it may Read, and to Codex with -i', () => {
    const img = 'data:image/jpeg;base64,/9j/4AAQ';
    expect(askProblem({ cli: 'claude', system: 's', user: 'u', images: [img] })).toBeNull();
    expect(askProblem({ cli: 'claude', system: 's', user: 'u', images: ['javascript:alert(1)'] })).toBe('Invalid screenshot.');
    const files = imageFiles([img, 'data:image/png;base64,iVBO']);
    expect(files.map((f: { name: string }) => f.name)).toEqual(['shot-1.jpg', 'shot-2.png']);
    const c = askArgs({ cli: 'claude', system: 's', user: 'u' }, 'out.txt', ['shot-1.jpg']);
    expect(c[c.indexOf('--tools') + 1]).toBe('Read');
    expect(askArgs({ cli: 'claude', system: 's', user: 'u' }, 'out.txt', [])[4]).toBe('');
    expect(askInput({ cli: 'claude', system: 's', user: 'u' }, ['shot-1.jpg'])).toMatch(/current folder: shot-1\.jpg/);
    const x = askArgs({ cli: 'codex', system: 's', user: 'u' }, 'out.txt', ['shot-1.jpg']);
    expect(x.slice(-3)).toEqual(['-i', 'shot-1.jpg', '-']);
  });
});

describe('same name many times ("Shop now" on every banner)', () => {
  const page = (): Document => {
    document.body.innerHTML = `
      <section><h2>Spend 399 get a gift</h2><a href="/new">Shop now</a></section>
      <section><img alt="Retiring soon banner"><a href="/retiring">Shop now</a></section>
      <section><h2>Dragon Ball</h2><a href="/dragon">Shop now</a></section>`;
    return document;
  };
  it('records a nearby text (heading or image alt) and replays the right one', () => {
    const d = page();
    const links = [...d.querySelectorAll('a')];
    const a = buildLocators(links[0]).primary;
    expect(a).toMatchObject({ kind: 'role', name: 'Shop now', unique: false, within: 'Spend 399 get a gift', nth: 0 });
    const b = buildLocators(links[1]).primary;
    expect(b).toMatchObject({ within: 'Retiring soon banner', withinAlt: true });
    for (const [i, l] of links.entries()) {
      const loc = buildLocators(l).primary;
      const r = resolve(d, loc, []);
      expect(r.el, `link ${i}`).toBe(l);
    }
  });
  it('generates Playwright code that scopes the name to that block (visible only)', () => {
    expect(locatorExpr({ kind: 'role', role: 'link', name: 'Shop now', unique: false, within: 'Dragon Ball', nth: 2 })).toBe(
      `locator('*').filter({ hasText: 'Dragon Ball' }).filter({ has: page.getByRole('link', { name: 'Shop now', exact: true }).filter({ visible: true }) }).last().getByRole('link', { name: 'Shop now', exact: true }).filter({ visible: true }).first()`,
    );
    expect(locatorExpr({ kind: 'role', role: 'link', name: 'Shop now', unique: false, nth: 1 })).toBe(`getByRole('link', { name: 'Shop now', exact: true }).filter({ visible: true }).nth(1)`);
    expect(locatorExpr({ kind: 'role', role: 'link', name: 'Home', unique: true })).toBe(`getByRole('link', { name: 'Home', exact: true })`);
  });
  it('lists the page elements for the AI repair, numbered', () => {
    const d = page();
    const c = candidates(d);
    // jsdom has no layout: elements without a size are left out; give them one
    expect(Array.isArray(c)).toBe(true);
    const prompt = repairPrompt({ step: 'Click link "Shop now"', recorded: 'link "Shop now"', error: '3 elements match', url: 'https://x.test/', after: 'Lands on category page "NEW"' }, [{ i: 0, role: 'link', name: 'Shop now', near: 'Spend 399 get a gift', onScreen: true }]);
    expect(prompt).toContain('0 | link | Shop now | Spend 399 get a gift | on screen');
    expect(prompt).toContain('Next step (what should happen after): Lands on category page "NEW"');
  });
});

describe('same name, real-page details', () => {
  it('icon-font glyphs are not part of the name; the code then matches with or without them', () => {
    document.body.innerHTML = `<div><h3>Art</h3><a href="/a">Shop now\uf105</a></div><div><h3>Speed</h3><a href="/b">Shop now</a></div>`;
    const l = buildLocators(document.querySelectorAll('a')[1]).primary;
    expect(l).toMatchObject({ kind: 'role', name: 'Shop now', icons: true, within: 'Speed' });
    expect(locatorExpr(l)).toContain("getByRole('link', { name: /^[\\s\\uE000-\\uF8FF]*Shop[\\s\\uE000-\\uF8FF]+now[\\s\\uE000-\\uF8FF]*$/ })");
    const re = new RegExp('^[\\s\\uE000-\\uF8FF]*Shop[\\s\\uE000-\\uF8FF]+now[\\s\\uE000-\\uF8FF]*$');
    expect(re.test('Shop now\uf105')).toBe(true);
    expect(re.test('Shop nowhere')).toBe(false);
  });
  it('a badge on several cards is not used as the nearby text (Playwright would pick the last card)', () => {
    document.body.innerHTML = ['Bonsai', 'Camera', 'Rose'].map((n) => `<li><span>Hard To Find</span><span>${n}</span><button>Add to Cart</button></li>`).join('');
    const btns = [...document.querySelectorAll('button')];
    for (const [i, b] of btns.entries()) {
      const l = buildLocators(b).primary;
      expect(l.within, `card ${i}`).not.toBe('Hard To Find');
      expect(resolve(document, l, []).el).toBe(b);
    }
  });
});

describe('environment address check', () => {
  it('normalises and explains what came back', async () => {
    expect(normaliseUrl('qa.example.com')).toBe('https://qa.example.com/');
    const ok = await checkSite('https://qa.example.com', async () => Object.assign(new Response('<html><title>QA Shop</title></html>', { status: 200, headers: { 'content-type': 'text/html' } }), {}));
    expect(ok).toMatchObject({ ok: true, title: 'QA Shop', text: 'Opened "QA Shop".' });
    const pw = await checkSite('https://uat.example.com', async () => new Response('', { status: 401 }));
    expect(pw).toMatchObject({ ok: true, warn: true });
    expect(pw.text).toMatch(/user name and password/);
    const down = await checkSite('https://typo.example.com', async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(down.ok).toBe(false);
    expect(down.text).toMatch(/Could not open typo\.example\.com/);
  });
});

describe('Setup → AI: the sign-in check says what to do', () => {
  it('maps runner / install / login / limit errors to a fix', async () => {
    const { signInFix } = await import('../../src/sidepanel/components/AiSettings');
    expect(signInFix('claude', 'Claude Code: Failed to authenticate: this login reached its time limit')).toMatch(/claude auth login/);
    expect(signInFix('codex', 'Codex gave no answer (exit 1). Open a terminal, run "codex" once and sign in.')).toMatch(/codex login/);
    expect(signInFix('claude', 'Specified native messaging host not found.')).toMatch(/Install the QA Forge Runner/);
    expect(signInFix('codex', "'codex' is not recognized as an internal or external command")).toMatch(/not installed/);
    expect(signInFix('claude', 'You have reached your usage limit')).toMatch(/usage limit/);
    expect(signInFix('claude', 'something odd')).toBeUndefined();
  });
});
