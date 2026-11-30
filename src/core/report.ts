import { jsPDF } from 'jspdf';
import { ascii } from './pdf';
import type { RunRecord } from './runs';

/**
 * Run report PDF: cover + summary, results table, one section per failure
 * (error, AI note, screen at failure, step screenshots), and environment details.
 */
export function buildRunReportPdf(input: { run: RunRecord; projectName: string; repo: string; defaultBaseUrl: string }): jsPDF {
  const { run, projectName, repo } = input;
  const res = run.results;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 40;
  let y = M;
  const brand: [number, number, number] = [91, 75, 219];
  const muted: [number, number, number] = [107, 117, 132];
  const colors = { passed: [31, 157, 85], failed: [214, 69, 69], flaky: [154, 101, 18], skipped: [107, 117, 132] } as const;

  const ensure = (need: number): void => {
    if (y + need > H - M) {
      doc.addPage();
      y = M;
    }
  };
  const text = (s: string, size: number, o: { bold?: boolean; color?: readonly number[]; x?: number; width?: number } = {}): void => {
    doc.setFont('helvetica', o.bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(...((o.color ?? [29, 36, 48]) as [number, number, number]));
    for (const line of doc.splitTextToSize(ascii(s), o.width ?? W - 2 * M - (o.x ?? 0)) as string[]) {
      ensure(size * 1.35);
      doc.text(line, M + (o.x ?? 0), y + size);
      y += size * 1.35;
    }
  };
  const image = (dataUrl: string, maxH: number, x = 0): void => {
    try {
      const props = doc.getImageProperties(dataUrl);
      const w = Math.min(W - 2 * M - x, props.width);
      let h = (props.height * w) / props.width;
      let ww = w;
      if (h > maxH) {
        ww = (w * maxH) / h;
        h = maxH;
      }
      ensure(h + 8);
      doc.addImage(dataUrl, props.fileType, M + x, y + 2, ww, h);
      doc.setDrawColor(227, 231, 238);
      doc.rect(M + x, y + 2, ww, h);
      y += h + 8;
    } catch {
      /* skip unreadable image */
    }
  };

  // Cover
  doc.setFillColor(...brand);
  doc.rect(0, 0, W, 6, 'F');
  text(`Test run report: ${run.suite}`, 20, { bold: true });
  text(`${projectName} (${repo})`, 11, { color: muted });
  text(`${new Date(run.startedAt).toLocaleString()} · ${run.baseUrl || input.defaultBaseUrl} (${run.environment})`, 10, { color: muted });
  y += 8;

  if (!res) {
    text(run.error ?? `Run ${run.status}; no results.`, 12);
    return doc;
  }
  const t = res.totals;
  const pct = t.total ? Math.round(((t.passed + t.flaky) / t.total) * 100) : 0;
  text(`${pct}% passed`, 28, { bold: true, color: t.failed ? colors.failed : colors.passed });
  text(`${t.total} tests · ${t.passed} passed · ${t.failed} failed · ${t.flaky} flaky · ${t.skipped} skipped${run.finishedAt ? ` · ${Math.round((run.finishedAt - run.startedAt) / 1000)} s` : ''}`, 11);
  y += 10;

  // Table
  text('Results', 14, { bold: true });
  const colX = [0, 95, W - 2 * M - 120, W - 2 * M - 50];
  const header = (): void => {
    ensure(18);
    doc.setFillColor(246, 247, 250);
    doc.rect(M, y, W - 2 * M, 16, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...muted);
    ['ID', 'Test', 'Status', 'Time'].forEach((h, i) => doc.text(h, M + colX[i] + 4, y + 11));
    y += 18;
  };
  header();
  for (const c of res.cases) {
    const title = doc.splitTextToSize(ascii(c.title.replace(/^TC-[A-Z]+-\d{3}\s*/, '')), colX[2] - colX[1] - 8) as string[];
    const h = Math.max(14, title.length * 11 + 3);
    if (y + h > H - M) {
      doc.addPage();
      y = M;
      header();
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(29, 36, 48);
    doc.text(c.id || '-', M + 4, y + 10);
    doc.text(title, M + colX[1] + 4, y + 10);
    doc.setTextColor(...(colors[c.status] as unknown as [number, number, number]));
    doc.setFont('helvetica', 'bold');
    doc.text(c.status, M + colX[2] + 4, y + 10);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(29, 36, 48);
    doc.text(`${(c.durationMs / 1000).toFixed(1)}s`, M + colX[3] + 4, y + 10);
    doc.setDrawColor(227, 231, 238);
    doc.line(M, y + h, W - M, y + h);
    y += h + 2;
  }

  // Failures
  const failures = res.cases.filter((c) => c.status === 'failed');
  for (const c of failures) {
    doc.addPage();
    y = M;
    text(`Failed: ${c.title}`, 14, { bold: true, color: colors.failed });
    if (c.error) {
      y += 4;
      doc.setFont('courier', 'normal');
      text(c.error, 8.5, { color: [60, 60, 60] });
    }
    if (c.aiNote) {
      y += 4;
      text(`Likely cause (AI): ${c.aiNote}`, 10, { color: [43, 108, 176] });
    }
    if (c.failureShot) {
      y += 6;
      text('Screen at failure', 10, { bold: true });
      image(c.failureShot, 330);
    }
    for (const [i, s] of c.steps.entries()) {
      text(`${i + 1}. ${s.title} ${s.ok ? '(ok)' : '(failed)'}`, 10, { bold: !s.ok, color: s.ok ? undefined : colors.failed });
      if (s.shot && !s.ok) image(s.shot, 260, 14);
    }
  }

  // Appendix
  doc.addPage();
  y = M;
  text('Run details', 14, { bold: true });
  text(`Suite: ${run.suite} (grep ${run.grep}${run.grepInvert ? `, excluding ${run.grepInvert}` : ''})`, 10);
  text(`Website: ${run.baseUrl || input.defaultBaseUrl} · environment: ${run.environment}`, 10);
  if (res.commit) text(`Tests at commit: ${res.commit}`, 10);
  if (run.htmlUrl) text(`GitHub run (HTML report, videos, traces): ${run.htmlUrl}`, 10, { color: [43, 108, 176] });

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...muted);
    doc.text(`QA Forge · ${ascii(projectName)} · ${ascii(run.suite)} · page ${i}/${pages}`, W / 2, H - 18, { align: 'center' });
  }
  return doc;
}
