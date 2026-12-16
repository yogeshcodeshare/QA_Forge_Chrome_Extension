import { signedInDraft } from './login';
import { redact } from './redact';
import { jsPDF } from 'jspdf';
import { overviewOf, stepTexts } from './narration';
import { describeStep, type Draft } from './steps';

export interface DocInput {
  draft: Draft;
  title: string;
  projectName: string;
  /** screenshotId → data URL (JPEG/PNG) */
  shots: Record<string, string>;
  author?: string;
}

/**
 * Scribe-style step document as a PDF: cover block, then one block per step
 * (number, sentence, note, screenshot). Pure function of its input → easy to test.
 */
export function buildStepDocPdf(input: DocInput): jsPDF {
  // Phase 1.4: the document never shows the sign-in (typed e-mail, the sign-in page's screenshots), and every
  // text is redacted (e-mails, phones, tokens), like the README and recording.json.
  const { title, projectName, shots } = input;
  const draft = signedInDraft(input.draft).draft;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 40;
  const brand: [number, number, number] = [91, 75, 219];
  let y = M;

  const ensure = (need: number): void => {
    if (y + need > H - M) {
      doc.addPage();
      y = M;
    }
  };
  const text = (s: string, size: number, opts: { bold?: boolean; color?: [number, number, number]; indent?: number } = {}): void => {
    doc.setFont('helvetica', opts.bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(...(opts.color ?? [29, 36, 48]));
    const lines = doc.splitTextToSize(ascii(redact(s)), W - 2 * M - (opts.indent ?? 0)) as string[];
    for (const line of lines) {
      ensure(size * 1.35);
      doc.text(line, M + (opts.indent ?? 0), y + size);
      y += size * 1.35;
    }
  };

  // Cover
  doc.setFillColor(...brand);
  doc.rect(0, 0, W, 6, 'F');
  text(title || 'Recorded flow', 20, { bold: true });
  y += 4;
  text(`${projectName} · page: ${draft.page} · feature: ${draft.feature}`, 10, { color: [107, 117, 132] });
  text(`Start: ${draft.startUrl}`, 10, { color: [107, 117, 132] });
  text(`Recorded ${new Date(draft.createdAt).toLocaleString()} · ${draft.steps.length} steps${input.author ? ` · by ${input.author}` : ''}`, 10, { color: [107, 117, 132] });
  y += 10;

  const ov = overviewOf(draft);
  const said = stepTexts(draft);
  const section = (h: string, body: string): void => {
    ensure(40);
    text(h, 13, { bold: true, color: brand });
    text(body, 11);
    y += 8;
  };
  section('Summary', ov.summary);
  section('Expected result', ov.conclusion);
  y += 4;
  text('Steps', 13, { bold: true, color: brand });
  y += 4;

  for (const s of draft.steps) {
    ensure(60);
    // number badge
    doc.setFillColor(...brand);
    doc.circle(M + 9, y + 9, 9, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(255, 255, 255);
    doc.text(String(s.idx), M + 9, y + 12, { align: 'center' });
    const startY = y;
    y = startY;
    text(describeStep(s), 12, { bold: true, indent: 26 });
    const meant = said.get(s.id);
    if (meant) text(`Tester: ${meant}`, 10, { indent: 26, color: [43, 108, 176] });
    if (s.type === 'manual') text('Manual step: the tester does this by hand.', 10, { indent: 26, color: [154, 101, 18] });
    const img = s.screenshotId ? shots[s.screenshotId] : undefined;
    if (img) {
      const props = doc.getImageProperties(img);
      const maxW = W - 2 * M - 26;
      const w = Math.min(maxW, props.width);
      const h = (props.height * w) / props.width;
      const hh = Math.min(h, 300);
      const ww = (w * hh) / h;
      ensure(hh + 10);
      doc.addImage(img, props.fileType, M + 26, y + 4, ww, hh);
      doc.setDrawColor(227, 231, 238);
      doc.rect(M + 26, y + 4, ww, hh);
      y += hh + 10;
    }
    y += 12;
  }

  // Everything the tester said, cleaned, no timestamps (there is no video to sync to).
  if (ov.said.length) {
    ensure(40);
    y += 6;
    text('What the tester explained', 13, { bold: true, color: brand });
    for (const p of ov.said) {
      text(p, 11);
      y += 4;
    }
  }

  // Footer with page numbers
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(107, 117, 132);
    doc.text(`QA Forge · ${ascii(projectName)} · page ${i}/${pages}`, W / 2, H - 18, { align: 'center' });
  }
  return doc;
}

/** The built-in PDF fonts are Latin-1 only: replace characters they can't draw. */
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
