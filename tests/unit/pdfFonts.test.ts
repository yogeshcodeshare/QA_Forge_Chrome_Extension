import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { jsPDF } from 'jspdf';
import { needsUnicode, pdfText, setPdfFonts } from '../../src/core/pdfFonts';

// Phase 3.2: PDFs keep every language
const dir = path.resolve(__dirname, '../../public/fonts');
const b = (f: string): string => fs.readFileSync(path.join(dir, f)).toString('base64');
const LINES: [string, boolean][] = [
  ["Click 'Shop now' on the banner → lands on category page", true],
  ["Click 'تسوق الآن' in the banner", false],
  ['Type "बच्चों के खिलौने" into Search', false],
  ['Товар: Детский конструктор — 1 299 ₽', true],
  ['Price ₹ 4,999 · € 59', false],
  ['乐高积木 (Chinese is not included)', false],
];
function build(): jsPDF {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const T = pdfText(doc);
  let y = 60;
  for (const [s, bold] of LINES) {
    T.font(s, bold);
    doc.setFontSize(14);
    doc.text(T.clean(s), 40, y);
    y += 30;
  }
  return doc;
}

describe('PDF fonts', () => {
  afterEach(() => setPdfFonts(null));
  it('only documents with other scripts need the fonts', () => {
    expect(needsUnicode('Click “Shop now” → page – ok… café')).toBe(false);
    expect(needsUnicode('تسوق')).toBe(true);
    expect(needsUnicode('₹ 10')).toBe(true);
  });
  it('without the fonts: Helvetica and "?" (as before)', () => {
    const T = pdfText(new jsPDF());
    expect(T.clean("Click 'تسوق'")).toBe("Click '????'");
  });
  it('with the fonts: Arabic, Hindi, Russian and ₹ are kept and the fonts are embedded', () => {
    setPdfFonts({ sans: b('qf-sans.ttf'), sansBold: b('qf-sans-bold.ttf'), arabic: b('qf-arabic.ttf'), arabicBold: b('qf-arabic-bold.ttf') });
    const doc = build();
    const T = pdfText(new jsPDF());
    expect(T.clean('Товар ₹ 10')).toBe('Товар ₹ 10');
    expect(T.clean('乐高 ok')).toBe('?? ok');
    const out = doc.output();
    expect(out).toMatch(/QFSans/);
    expect(out).toMatch(/QFArabic/);
    if (process.env.PDF_OUT) fs.writeFileSync(process.env.PDF_OUT, Buffer.from(doc.output('arraybuffer')));
  });
});
