// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import lego from '../fixtures/lego-repo.json';
import { fakeFetch, newState } from './fakeGitHub.ts';
import { callAi, parseJson, type AiConfig } from '../../src/ai/providers';
import { checkProposal, checkUnderstanding, emptyAiState, featureBundle, propose, redact, understand } from '../../src/ai/feature';
import { docFolder, featureReadme, saveFeature } from '../../src/ai/saveFeature';
import { clickContext, collectFacts } from '../../src/core/facts';
import { GitHubClient } from '../../src/core/github';
import type { Draft, Locator, Step } from '../../src/core/steps';
import type { Project } from '../../src/core/types';

type Call = { url: string; init: RequestInit; body: Record<string, unknown> };
function mockFetch(reply: unknown, status = 200): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: (async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init: init!, body: JSON.parse(String(init!.body)) });
      return new Response(JSON.stringify(reply), { status });
    }) as typeof fetch,
  };
}

describe('AI providers (requests and answers)', () => {
  it('Gemini: key in header (not URL), JSON mode, images inline; search mode without JSON', async () => {
    const m = mockFetch({ candidates: [{ content: { parts: [{ text: '{"a":1}' }] }, groundingMetadata: { groundingChunks: [{ web: { uri: 'https://x', title: 'X' } }] } }] });
    const cfg: AiConfig = { provider: 'gemini', model: 'gemini-2.5-flash', key: 'g-key' };
    const r = await callAi(cfg, { system: 's', user: 'u', json: true, images: ['data:image/jpeg;base64,AAAA'] }, m.fetch);
    expect(r.text).toBe('{"a":1}');
    expect(m.calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
    expect(new Headers(m.calls[0].init.headers).get('x-goog-api-key')).toBe('g-key');
    expect(m.calls[0].body).toMatchObject({ generationConfig: { responseMimeType: 'application/json' } });
    expect(JSON.stringify(m.calls[0].body)).toContain('"inlineData":{"mimeType":"image/jpeg","data":"AAAA"}');
    const s = await callAi(cfg, { system: 's', user: 'u', json: true, webSearch: true }, m.fetch);
    expect(m.calls[1].body).toMatchObject({ tools: [{ google_search: {} }] });
    expect((m.calls[1].body.generationConfig as Record<string, unknown>).responseMimeType).toBeUndefined();
    expect(s.sources).toEqual([{ title: 'X', url: 'https://x' }]);
  });

  it('Claude: browser-access header, version, web search tool', async () => {
    const m = mockFetch({ content: [{ type: 'text', text: 'OK', citations: [{ url: 'https://y', title: 'Y' }] }] });
    const r = await callAi({ provider: 'anthropic', model: 'claude-sonnet-5-5', key: 'sk-ant' }, { system: 's', user: 'u', webSearch: true }, m.fetch);
    const h = new Headers(m.calls[0].init.headers);
    expect(h.get('x-api-key')).toBe('sk-ant');
    expect(h.get('anthropic-dangerous-direct-browser-access')).toBe('true');
    expect(h.get('anthropic-version')).toBe('2023-06-01');
    expect(m.calls[0].body.tools).toEqual([{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }]);
    expect(r).toEqual({ text: 'OK', sources: [{ title: 'Y', url: 'https://y' }] });
  });

  it('Groq / OpenRouter / OpenAI: OpenAI-style chat with JSON mode; no images for text-only providers', async () => {
    const m = mockFetch({ choices: [{ message: { content: '{}' } }] });
    await callAi({ provider: 'groq', model: 'llama', key: 'gk' }, { system: 's', user: 'u', json: true, images: ['data:image/png;base64,BB'] }, m.fetch);
    expect(m.calls[0].url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(new Headers(m.calls[0].init.headers).get('Authorization')).toBe('Bearer gk');
    expect(m.calls[0].body.response_format).toEqual({ type: 'json_object' });
    expect((m.calls[0].body.messages as { content: unknown }[])[1].content).toBe('u'); // image dropped
  });

  it('explains auth and rate-limit errors', async () => {
    await expect(callAi({ provider: 'openai', model: 'm', key: 'bad' }, { system: 's', user: 'u' }, mockFetch({ error: { message: 'Incorrect API key' } }, 401).fetch)).rejects.toMatchObject({ kind: 'auth', message: expect.stringMatching(/Incorrect API key.*Settings → AI/) });
    await expect(callAi({ provider: 'gemini', model: 'm', key: 'k' }, { system: 's', user: 'u' }, mockFetch({ error: { message: 'quota' } }, 429).fetch)).rejects.toMatchObject({ kind: 'rate' });
  });

  it('parses JSON wrapped in fences or text', () => {
    expect(parseJson('```json\n{"x":1}\n```')).toEqual({ x: 1 });
    expect(parseJson('Here you go: {"x":2} thanks')).toEqual({ x: 2 });
    expect(() => parseJson('no json')).toThrow(/not valid JSON/);
  });
});

// ---------- feature flow ----------

const role = (r: string, name: string): Locator => ({ kind: 'role', role: r, name, unique: true });
const st = (p: Partial<Step>, i: number): Step => ({ id: `s${i}`, idx: i, type: 'click', url: 'https://lego.test/saudi-en/', ts: i, ...p });
const draft: Draft = {
  id: 'd_abc123xyz',
  projectId: 'tester/Lego_QA_Forge',
  page: 'home',
  feature: 'banner',
  mode: 'feature',
  title: '',
  status: 'review',
  startUrl: 'https://lego.test/saudi-en/',
  createdAt: Date.UTC(2026, 11, 1),
  updatedAt: 0,
  steps: [
    st({ type: 'navigate', screenshotId: 'shot1' }, 1),
    st({ type: 'click', locator: role('link', 'Adults gifts'), context: { text: 'Gifts that always click Adults gifts Kids gifts', images: [{ alt: 'Desktop banner', file: 'HB-Heroes-Main-Desktop.jpg' }] }, screenshotId: 'shot2' }, 2),
    st({ type: 'landed', url: 'https://lego.test/saudi-en/adults-gifts', value: 'ADULTS GIFTS', pageKind: 'category' }, 3),
    st({ type: 'fill', locator: role('textbox', 'Email'), value: 'lego.yogesh1@mailinator.com' }, 4),
  ],
  transcript: [{ atMs: 65000, text: 'Each banner button should land on the category it names. Call me on +966 55 123 4567.', stepIdx: 2 }],
  pageFacts: [{ url: 'https://lego.test/saudi-en/adults-gifts', title: 'Adults gifts', kind: 'category', heading: 'ADULTS GIFTS', links: [], images: [], productCount: 204, products: ['LEGO® Eevee'] }],
};

describe('feature flow', () => {
  it('sends steps, banner context, transcript and page facts, with emails and phones masked', () => {
    const b = featureBundle(draft);
    expect(b).toContain('2. Click link "Adults gifts"  [on block: "Gifts that always click Adults gifts Kids gifts"; images: HB-Heroes-Main-Desktop.jpg alt="Desktop banner"]');
    expect(b).toContain('3. Lands on category page "ADULTS GIFTS"');
    expect(b).toContain('[01:05] Each banner button should land on the category it names.');
    expect(b).toContain('category page "ADULTS GIFTS" /saudi-en/adults-gifts · 204 products');
    expect(b).not.toContain('mailinator');
    expect(b).not.toContain('123 4567');
    expect(redact('mail a.b@c.io or +966 55 123 4567, sku 72046')).toBe('mail <email> or <phone>, sku 72046');
  });

  it('rejects AI answers without the required parts and cleans the rest', () => {
    expect(() => checkUnderstanding({ text: 'hi' })).toThrow(/summary and rules/);
    const u = checkUnderstanding({ summary: 'S', rules: [{ text: 'R' }, { id: 'R9', text: '' }], questions: [{ text: 'Q?' }] });
    expect(u).toEqual({ summary: 'S', rules: [{ id: 'R1', text: 'R', quote: undefined }], questions: [{ id: 'Q1', text: 'Q?', why: undefined }] });
    expect(() => checkProposal({ testCases: [] }, { page: 'home', feature: 'banner' })).toThrow(/did not contain test cases/);
    const p = checkProposal({ testCases: [{ title: 'T', steps: ['a'], expected: 'E', priority: 'urgent', suites: ['nightly', 'sanity'], page: 'Home Page', automation: 'robot', testData: { 'bad key!': 1 } }, { title: 'no steps', expected: 'E' }] }, { page: 'home', feature: 'banner' });
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ priority: 'p1', suites: ['sanity'], page: 'home-page', feature: 'banner', automation: 'automated', testData: { bad_key_: '1' } });
  });

  it('runs understand → propose against a provider and keeps answers/feedback in the prompt', async () => {
    const cfg: AiConfig = { provider: 'groq', model: 'm', key: 'k' };
    const m1 = mockFetch({ choices: [{ message: { content: JSON.stringify({ summary: 'Banners link to categories', rules: [{ id: 'R1', text: 'Heading contains button text' }], questions: [{ id: 'Q1', text: 'Mobile too?' }] }) } }] });
    const u = await understand(cfg, draft, [], m1.fetch);
    expect(u.rules[0].text).toBe('Heading contains button text');
    expect(String((m1.calls[0].body.messages as { content: string }[])[1].content)).toContain('PAGE FACTS');
    const s = { ...emptyAiState(), understanding: { summary: 'S', rules: [{ id: 'R1', text: 'Heading contains button text' }], questions: [{ id: 'Q1', text: 'Mobile too?' }] }, answers: { Q1: 'Yes, check mobile' }, feedback: [{ at: 1, text: 'Merge cases' }], proposal: [] };
    const m2 = mockFetch({ choices: [{ message: { content: JSON.stringify({ testCases: [{ title: 'Adults gifts lands on Adults gifts', steps: ['Click Adults gifts'], expected: 'Heading ADULTS GIFTS', covers: ['R1'] }] }) } }] });
    const p = await propose(cfg, draft, s, [], true, m2.fetch);
    expect(p[0].title).toBe('Adults gifts lands on Adults gifts');
    const prompt = String((m2.calls[0].body.messages as { content: string }[])[1].content);
    expect(prompt).toContain('answer: Yes, check mobile');
    expect(prompt).toContain('TESTER FEEDBACK (apply it): Merge cases');
  });
});

describe('page facts (recorder)', () => {
  it('collects links, images, products and the clicked banner context', () => {
    document.body.className = 'catalog-category-view';
    document.body.innerHTML = `<main><h1>ADULTS GIFTS</h1><p>Showing 204 Product</p>
      <div class="hero"><img src="/media/HB-Heroes-Main-Desktop.jpg?v=2" alt="Desktop banner"><h2>Gifts that always click</h2><a id="b" href="/saudi-en/adults-gifts">Adults gifts</a></div>
      <ul><li><h3><a href="/p/eevee">LEGO® Eevee</a></h3></li></ul></main>`;
    // jsdom has no layout: make everything "visible".
    for (const el of document.querySelectorAll('*')) (el as HTMLElement).getBoundingClientRect = () => ({ width: 10, height: 10, top: 0, left: 0, right: 10, bottom: 10, x: 0, y: 0, toJSON: () => ({}) });
    const f = collectFacts(document, new URL('https://lego.test/saudi-en/adults-gifts') as unknown as Location);
    expect(f).toMatchObject({ kind: 'category', heading: 'ADULTS GIFTS', productCount: 204, products: ['LEGO® Eevee'] });
    expect(f.links).toContainEqual({ text: 'Adults gifts', href: '/saudi-en/adults-gifts' });
    expect(f.images).toEqual([{ alt: 'Desktop banner', file: 'HB-Heroes-Main-Desktop.jpg' }]);
    const ctx = clickContext(document.getElementById('b')!);
    expect(ctx.text).toContain('Gifts that always click');
    expect(ctx.images[0].file).toBe('HB-Heroes-Main-Desktop.jpg');
  });
});

describe('save approved feature test cases', () => {
  const project: Project = { id: 'tester/Lego_QA_Forge', owner: 'tester', repo: 'Lego_QA_Forge', name: 'LEGO KSA', baseUrl: 'https://lego.test', defaultBranch: 'main', addedAt: 0 };
  const ai = { ...emptyAiState(), stage: 'proposed' as const, understanding: { summary: 'Banner buttons open the category they name.', rules: [{ id: 'R1', text: 'Heading contains button text', quote: 'should land on the category it names' }], questions: [{ id: 'Q1', text: 'Mobile too?' }] }, answers: { Q1: 'Yes' } };
  const cases = [
    { title: 'Adults gifts button opens Adults gifts', scenario: 'S', description: 'D', priority: 'p1' as const, page: 'home', feature: 'banner', suites: ['sanity' as const], steps: ['Click Adults gifts'], testData: {}, expected: 'Heading ADULTS GIFTS', covers: ['R1'], automation: 'automated' as const },
    { title: 'Banner picture matches the campaign', scenario: 'S', description: 'D', priority: 'p2' as const, page: 'home', feature: 'banner', suites: ['regression' as const], steps: ['Look at banner 1'], testData: {}, expected: 'Same campaign', covers: [], automation: 'manual' as const },
  ];

  it('with the document: test cases + README/recording.json/screenshots/PDF in one commit, linked both ways', async () => {
    const state = newState(lego as Record<string, string>);
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const r = await saveFeature(gh, project, { draft: { ...draft, ai }, approved: cases, saveDoc: true, shots: { shot1: 'data:image/jpeg;base64,AAAA', shot2: 'data:image/jpeg;base64,BBBB' }, pdfBase64: 'JVBERi0=' }, 'commit');
    const repo = state.repos['tester/Lego_QA_Forge'];
    expect(r.ids).toEqual(['TC-HOME-BANNER-001', 'TC-HOME-BANNER-002']);
    expect(repo.commits).toHaveLength(2);
    const folder = docFolder(draft);
    expect(folder).toBe('docs/features/banner/2026-12-01-123xyz');
    expect(Object.keys(repo.files).filter((p) => p.startsWith(folder)).sort()).toEqual([`${folder}/README.md`, `${folder}/document.pdf`, `${folder}/recording.json`, `${folder}/screenshots/01.jpg`, `${folder}/screenshots/02.jpg`]);
    const tc7 = JSON.parse(repo.files['testcases/home/TC-HOME-BANNER-001.json']);
    expect(tc7).toMatchObject({ automation: 'planned', source: 'feature-recording', recording: `${folder}/README.md`, scenario: 'S' });
    expect(JSON.parse(repo.files['testcases/home/TC-HOME-BANNER-002.json']).automation).toBe('manual');
    const readme = repo.files[`${folder}/README.md`];
    expect(readme).toContain('## Rules');
    expect(readme).toContain('[TC-HOME-BANNER-001](../../../../testcases/home/TC-HOME-BANNER-001.json)');
    expect(readme).toContain('![Step 1](screenshots/01.jpg)');
    expect(readme).not.toContain('mailinator');
    expect(repo.files[`${folder}/recording.json`]).not.toContain('123 4567');
  });

  it('without the document: only test cases, no recording link', async () => {
    const state = newState(lego as Record<string, string>);
    const gh = new GitHubClient(state.token, fakeFetch(state));
    await saveFeature(gh, project, { draft: { ...draft, ai }, approved: [cases[0]], saveDoc: false, shots: {} }, 'commit');
    const repo = state.repos['tester/Lego_QA_Forge'];
    expect(Object.keys(repo.files).some((p) => p.startsWith('docs/features/'))).toBe(false);
    const tc = JSON.parse(repo.files['testcases/home/TC-HOME-BANNER-001.json']);
    expect(tc.recording).toBeUndefined();
    expect(tc.source).toBe('ai-proposal');
  });

  it('README reads well on its own', () => {
    const md = featureReadme({ ...draft, ai }, ai, [{ id: 'TC-HOME-BANNER-001', title: 'T', path: 'testcases/home/TC-HOME-BANNER-001.json' }], {});
    expect(md).toMatch(/^# Feature: banner \(home page\)/);
    expect(md).toContain('- **Mobile too?**  \n  Yes');
    expect(md).toContain('## What the tester explained');
    expect(md).not.toMatch(/\d\d:\d\d/);
  });
});
