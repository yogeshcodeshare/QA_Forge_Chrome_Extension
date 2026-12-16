/**
 * Phase 3.2: PDFs keep every language. The built-in PDF fonts only know Latin-1, so Arabic, Hindi, Cyrillic,
 * Greek, ₹ … used to print as "?". Two Noto fonts (SIL Open Font License, cut down by scripts/build-pdf-fonts.py)
 * are loaded only when a document needs them; English-only documents look exactly as before.
 *  - qf-sans: Latin (+ extended), Greek, Cyrillic, Devanagari, currencies;
 *  - qf-arabic: Arabic (jsPDF joins the letters itself) + basic Latin, for lines with Arabic.
 * Chinese / Japanese / Korean fonts are too big for the extension: those characters still show as "?".
 */
import type { jsPDF } from 'jspdf';

export interface PdfFontFiles {
  sans: string;
  sansBold: string;
  arabic: string;
  arabicBold: string;
}
const FILES: Record<keyof PdfFontFiles, string> = { sans: 'qf-sans.ttf', sansBold: 'qf-sans-bold.ttf', arabic: 'qf-arabic.ttf', arabicBold: 'qf-arabic-bold.ttf' };

let files: PdfFontFiles | null = null;

/** Characters the plain fonts draw after ascii() has replaced quotes, dashes and arrows. */
const PLAIN = /^[\x20-\x7E\xA0-\xFF\n“”‘’–—…→•·]*$/;
const ARABIC = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/;
/** What qf-sans / qf-arabic can draw; anything else becomes "?". */
const DRAWABLE = /[^\x20-\x7E\n\xA0-ɏ̀-ͯͰ-ϿЀ-ԯऀ-ॿḀ-ỿ -⁯₠-⃏℀-⅏−꣠-ꣿ؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/g;

export const needsUnicode = (s: string): boolean => !PLAIN.test(s);

/** For tests (and the service worker): give the font files directly, as base64. */
export function setPdfFonts(f: PdfFontFiles | null): void {
  files = f;
}

function base64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Load the fonts (once) if any of these texts needs them. Call before building a PDF; never throws. */
export async function loadPdfFonts(texts: string[]): Promise<boolean> {
  if (files) return true;
  if (!texts.some(needsUnicode)) return false;
  try {
    const url = (f: string): string => (typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL(`fonts/${f}`) : `/fonts/${f}`);
    const entries = await Promise.all(
      (Object.keys(FILES) as (keyof PdfFontFiles)[]).map(async (k) => {
        const r = await fetch(url(FILES[k]));
        if (!r.ok) throw new Error(`font ${FILES[k]}: ${r.status}`);
        return [k, base64(await r.arrayBuffer())] as const;
      }),
    );
    files = Object.fromEntries(entries) as unknown as PdfFontFiles;
    return true;
  } catch {
    return false; // the document is still made, with "?" for the characters the plain fonts lack
  }
}

/** Replace characters the plain built-in fonts can't draw. */
export function ascii(s: string): string {
  return s
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/→/g, '->')
    .replace(/[•·]/g, (c) => (c === '·' ? '\xB7' : '-'))
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');
}

/**
 * Text for one PDF: picks the font per text and cleans the text for it. Without the Unicode fonts loaded it
 * behaves exactly like before (Helvetica + ascii()).
 */
export interface PdfText {
  /** Set the font for this text (call before splitTextToSize / text). */
  font(text: string, bold?: boolean): void;
  /** The text as this PDF can draw it. */
  clean(text: string): string;
}

export function pdfText(doc: jsPDF): PdfText {
  const f = files;
  if (f) {
    doc.addFileToVFS(FILES.sans, f.sans);
    doc.addFont(FILES.sans, 'QFSans', 'normal', 'Identity-H');
    doc.addFileToVFS(FILES.sansBold, f.sansBold);
    doc.addFont(FILES.sansBold, 'QFSans', 'bold', 'Identity-H');
    doc.addFileToVFS(FILES.arabic, f.arabic);
    doc.addFont(FILES.arabic, 'QFArabic', 'normal', 'Identity-H');
    doc.addFileToVFS(FILES.arabicBold, f.arabicBold);
    doc.addFont(FILES.arabicBold, 'QFArabic', 'bold', 'Identity-H');
  }
  return {
    font(text, bold) {
      const style = bold ? 'bold' : 'normal';
      if (!f || !needsUnicode(text)) doc.setFont('helvetica', style);
      else doc.setFont(ARABIC.test(text) ? 'QFArabic' : 'QFSans', style);
    },
    clean(text) {
      if (!f || !needsUnicode(text)) return ascii(text);
      return text.replace(/→/g, '->').replace(DRAWABLE, '?');
    },
  };
}
