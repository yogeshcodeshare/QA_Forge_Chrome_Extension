import { describe, expect, it } from 'vitest';
import { checkWriteUp, writeUpPrompt } from '../../src/ai/writeup';
import { cleanSpeech, docOverview, narrationByStep, stepTexts } from '../../src/core/narration';
import { buildStepDocPdf } from '../../src/core/pdf';
import type { Draft, Step } from '../../src/core/steps';

const T0 = Date.UTC(2026, 11, 1, 10, 0, 0);
const st = (idx: number, sec: number, p: Partial<Step>): Step => ({ id: `s${idx}`, idx, type: 'click', url: 'https://lego.test/saudi-en/', ts: T0 + sec * 1000, ...p });

// The tester's real narration from the "Search on the cart page" recording (speech recognition output).
const draft: Draft = {
  id: 'd1', projectId: 'p', page: 'cart', feature: 'search', title: 'Search', status: 'review', startUrl: 'https://lego.test/saudi-en/', createdAt: T0, updatedAt: T0, mode: 'case',
  steps: [
    st(1, 0, { type: 'navigate' }),
    st(2, 22, { type: 'click', locator: { kind: 'role', role: 'link', name: 'Search', unique: true } }),
    st(3, 45, { type: 'fill', value: 'as', locator: { kind: 'role', role: 'combobox', name: 'Enter Keyword or Item', unique: true } }),
    st(4, 62, { type: 'press', value: 'Enter', locator: { kind: 'role', role: 'combobox', name: 'Enter Keyword or Item', unique: true } }),
    st(5, 64, { type: 'landed', value: "SEARCH RESULTS FOR: 'AS'", pageKind: 'search', url: 'https://lego.test/saudi-en/catalogsearch/result/?q=as' }),
    st(6, 80, { type: 'assert', check: 'containsText', value: 'Minimum Search query length is 3', locator: { kind: 'text', text: 'Minimum', unique: true } }),
  ] as Step[],
  transcript: [
    { atMs: 18_000, text: 'On a home page right corner there is a search icon okay so I\'m clicking on the search icon' },
    { atMs: 20_000, text: 'It opens' },
    { atMs: 40_000, text: 'Uh it won\'t search anything okay and important rule is it needed to it needed at least three characters' },
  ],
};

describe('document from what the tester said', () => {
  it('cleans speech: fillers, stutters, case and full stop', () => {
    expect(cleanSpeech('Uh user need to click user need to click the icon')).toBe('User need to click the icon.');
    expect(cleanSpeech('if if I enter In the blank Search box it won\'t Create any')).toBe("If I enter In the blank Search box it won't Create any.");
    expect(cleanSpeech('okay')).toBe('');
  });

  it('puts speech on the step it explains (the action right after it)', () => {
    const n = narrationByStep(draft);
    expect(n.get('s2')).toBe("On a home page right corner there is a search icon I'm clicking on the search icon. It opens.");
    expect(n.get('s3')).toContain('important rule is it needed to it needed at least three characters');
    expect(n.has('s1')).toBe(false);
  });

  it('summary and conclusion without AI; no timestamps anywhere', () => {
    const o = docOverview(draft);
    expect(o.summary).toContain('Recorded on the cart page (feature: search)');
    expect(o.summary).toContain('6 steps, 1 check');
    expect(o.summary).toContain('Values entered: "as"');
    expect(o.conclusion).toMatch(/^The flow passes when: .*contains "Minimum Search query length is 3".$/);
    expect(o.said.join(' ')).not.toMatch(/\d\d:\d\d/);
  });

  it('PDF has Summary, Expected result, the tester\'s words per step, and no timestamps', () => {
    const pdf = buildStepDocPdf({ draft, title: 'Search', projectName: 'LEGO KSA', shots: {} });
    const raw = pdf.output();
    expect(raw).toContain('(Summary)');
    expect(raw).toContain('(Expected result)');
    expect(raw).toContain('Tester: On a home page right corner');
    expect(raw).toContain('(What the tester explained)');
    expect(raw).not.toMatch(/\(after step \d+\)/);
    expect(raw).not.toMatch(/\(00:\d\d/);
  });

  it('AI write-up: prompt has steps and words, answer mapped back to steps and preferred', () => {
    const { text, ids } = writeUpPrompt(draft);
    expect(text).toContain('2. Click link "Search"\n   tester said: "On a home page right corner');
    const w = checkWriteUp({ summary: 'Search needs 3+ characters.', steps: [{ n: 2, text: 'Open search from the header icon.' }, { n: 99, text: 'x' }], conclusion: 'Short queries show a minimum-length message.' }, ids, 'gemini');
    expect(w.steps).toEqual({ s2: 'Open search from the header icon.' });
    const withAi = { ...draft, writeUp: w };
    expect(stepTexts(withAi).get('s2')).toBe('Open search from the header icon.');
    expect(stepTexts(withAi).get('s3')).toContain('three characters'); // falls back to the tester's words
    expect(() => checkWriteUp({}, ids, 'x')).toThrow(/no summary/);
  });
});

describe('plan 1J: Word document', () => {
  // 1x1 PNG and a tiny JPEG header (SOF0 says 640x360).
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  it('same content as the PDF: title, summary, expected, steps with the tester words, screenshots; valid package', async () => {
    const { unzipSync, strFromU8 } = await import('fflate');
    const { buildStepDocDocx } = await import('../../src/core/docx');
    const withShot = { ...draft, steps: draft.steps.map((s, i) => (i === 1 ? { ...s, screenshotId: 'a' } : s)) };
    const z = unzipSync(buildStepDocDocx({ draft: withShot, title: 'Search → results', projectName: 'LEGO KSA', shots: { a: png }, author: 'tester' }));
    expect(Object.keys(z).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/media/image1.png', 'word/styles.xml']);
    const doc = strFromU8(z['word/document.xml']);
    for (const t of ['Search → results', 'Summary', 'Expected result', 'What the tester explained', 'Tester: On a home page right corner', 'r:embed="rIdImg1"', 'by tester']) expect(doc).toContain(t);
    expect(doc).toContain('&quot;Minimum Search query length is 3&quot;');
    expect(strFromU8(z['word/_rels/document.xml.rels'])).toContain('Target="media/image1.png"');
  });

  it('reads image sizes from PNG and JPEG headers', async () => {
    const { imageSize } = await import('../../src/core/docx');
    expect(imageSize(Uint8Array.from(atob(png.split(',')[1]), (c) => c.charCodeAt(0)))).toEqual({ w: 1, h: 1 });
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x68, 0x02, 0x80, 0x03, 0, 0, 0, 0, 0, 0]);
    expect(imageSize(jpg)).toEqual({ w: 640, h: 360 });
  });
});
