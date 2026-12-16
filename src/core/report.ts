import { jsPDF } from 'jspdf';
import { withoutId } from './caseId';
import { coverage } from './checklist';
import { browserLabel, browsersLabel } from './browsers';
import { explainFailure, shortError } from './failure';
import { verdictLabel } from './triage';
import { pdfText } from './pdfFonts';
import type { CaseResult, RunRecord } from './runs';
import type { TestCase } from './types';

/**
 * Run report PDF, v2 (plan 1D):
 *  1. Cover: what ran, where, when, by whom, and the result (passed / failed / known bugs / manual).
 *  2. Results table: ID, test, feature, priority, status (incl. "known bug"), time.
 *  3. One page per failed test: expected result, why it failed in plain words + what to do next, the steps
 *     with ✓/✗, the screen at the failure and the step before it, the raw error in small print.
 *  4. Known bugs, 5. Manual checks (a checklist), 6. Run details (test names, commit, links), legend.
 */
export interface ReportInput {
  run: RunRecord;
  projectName: string;
  repo: string;
  defaultBaseUrl: string;
  /** The project's test cases (expected result, feature, priority). */
  testCases?: TestCase[];
}

type RGB = [number, number, number];
const INK: RGB = [29, 36, 48];
const MUTED: RGB = [107, 117, 132];
const BRAND: RGB = [91, 75, 219];
const COL: Record<string, RGB> = { passed: [31, 157, 85], failed: [214, 69, 69], flaky: [154, 101, 18], skipped: [107, 117, 132], 'known bug': [183, 121, 31], manual: [43, 108, 176] };

export const statusOf = (c: CaseResult): string => (c.knownBug && c.status === 'passed' ? 'known bug' : c.status);

export function whereText(run: RunRecord): string {
  if (run.mode === 'tab') return 'This Chrome (a "QA Forge" tab group, run by the extension)';
  if (run.mode === 'local') return `This PC with the QA Forge Runner · ${run.localOpts?.useChrome ? 'installed Google Chrome' : "Playwright's Chromium"}${run.localOpts?.headed === false ? ' (hidden)' : ''}`;
  return 'GitHub Actions (Chromium on a GitHub server)';
}

/** "300000" → "5 min", "34400" → "34 s". */
export function took(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
}

export function buildRunReportPdf(input: ReportInput): jsPDF {
  const { run, projectName, repo } = input;
  const res = run.results;
  const tcs = new Map((input.testCases ?? []).map((t) => [t.id, t]));
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const T = pdfText(doc); // Phase 3.2: every language when the fonts are loaded (loadPdfFonts)
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 40;
  let y = M;

  const ensure = (need: number): void => {
    if (y + need > H - M) {
      doc.addPage();
      y = M;
    }
  };
  const text = (s: string, size: number, o: { bold?: boolean; color?: RGB; x?: number; width?: number; font?: string } = {}): void => {
    if (o.font) doc.setFont(o.font, o.bold ? 'bold' : 'normal');
    else T.font(s, o.bold);
    doc.setFontSize(size);
    doc.setTextColor(...(o.color ?? INK));
    for (const line of doc.splitTextToSize(o.font ? T.clean(s).replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?') : T.clean(s), o.width ?? W - 2 * M - (o.x ?? 0)) as string[]) {
      ensure(size * 1.35);
      doc.text(line, M + (o.x ?? 0), y + size);
      y += size * 1.35;
    }
  };
  const pill = (label: string, x: number, yy: number, color: RGB, size = 8): number => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(size);
    const w = doc.getTextWidth(label) + 10;
    doc.setFillColor(...color);
    doc.roundedRect(x, yy, w, size + 6, 3, 3, 'F');
    doc.setTextColor(255, 255, 255);
    doc.text(label, x + 5, yy + size + 1.5);
    return w;
  };
  const image = (dataUrl: string, maxH: number, caption: string): void => {
    try {
      const props = doc.getImageProperties(dataUrl);
      const maxW = W - 2 * M;
      let w = Math.min(maxW, props.width);
      let h = (props.height * w) / props.width;
      if (h > maxH) {
        w = (w * maxH) / h;
        h = maxH;
      }
      ensure(h + 24);
      text(caption, 9, { bold: true, color: MUTED });
      doc.addImage(dataUrl, props.fileType, M, y + 2, w, h);
      doc.setDrawColor(227, 231, 238);
      doc.rect(M, y + 2, w, h);
      y += h + 10;
    } catch {
      /* unreadable image: skip */
    }
  };
  /** Two screenshots next to each other, same height. */
  const images = (list: [string, string][]): void => {
    try {
      const gap = 12;
      const colW = (W - 2 * M - gap) / 2;
      const sizes = list.map(([u]) => doc.getImageProperties(u));
      const h = Math.min(220, ...sizes.map((p) => (p.height * colW) / p.width));
      ensure(h + 24);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(...MUTED);
      list.forEach(([u, cap], i) => {
        const p = sizes[i];
        const w = Math.min(colW, (p.width * h) / p.height);
        const x = M + i * (colW + gap);
        doc.text(cap, x, y + 9);
        doc.addImage(u, p.fileType, x, y + 14, w, h);
        doc.setDrawColor(227, 231, 238);
        doc.rect(x, y + 14, w, h);
      });
      y += h + 24;
    } catch {
      /* unreadable image: skip */
    }
  };
  const section = (title: string): void => {
    ensure(40);
    y += 8;
    text(title, 14, { bold: true, color: BRAND });
    y += 2;
  };

  // ---------- 1. Cover ----------
  doc.setFillColor(...BRAND);
  doc.rect(0, 0, W, 6, 'F');
  text('Test run report', 11, { color: MUTED, bold: true });
  text(run.suite, 22, { bold: true });
  text(`${projectName} · ${repo}`, 11, { color: MUTED });
  y += 6;
  const facts: [string, string][] = [
    ['Website', `${run.baseUrl || input.defaultBaseUrl} (${run.environment === 'production' ? 'production' : 'test environment'})`],
    ['Where', whereText(run)],
    ...(run.browsers?.length ? ([['Browsers', browsersLabel(run.browsers)]] as [string, string][]) : []),
    ['When', `${new Date(run.startedAt).toLocaleString()}${run.finishedAt ? ` · took ${took(run.finishedAt - run.startedAt)}` : ''}`],
    ...(run.by ? ([['Started by', run.by]] as [string, string][]) : []),
    ...(res?.commit ? ([['Tests at commit', res.commit.slice(0, 7)]] as [string, string][]) : []),
    ...(input.testCases?.length ? ([['Project coverage', coverageText(input.testCases)]] as [string, string][]) : []),
  ];
  doc.setFillColor(246, 247, 250);
  doc.roundedRect(M, y, W - 2 * M, facts.length * 15 + 10, 4, 4, 'F');
  y += 6;
  for (const [k, v] of facts) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...MUTED);
    doc.text(k, M + 8, y + 10);
    T.font(v);
    doc.setTextColor(...INK);
    doc.text(T.clean(v).slice(0, 110), M + 95, y + 10);
    y += 15;
  }
  y += 14;

  if (!res) {
    text(run.error ?? `Run ${run.status}; no results.`, 12, { color: COL.failed });
    return finish();
  }
  const cases = res.cases;
  const known = cases.filter((c) => statusOf(c) === 'known bug');
  const failed = cases.filter((c) => c.status === 'failed');
  const passed = cases.filter((c) => statusOf(c) === 'passed');
  const manual = run.manualCases ?? [];
  const verdict = failed.length ? `FAILED: ${failed.length} of ${cases.length} test${cases.length > 1 ? 's' : ''}` : 'PASSED';
  text(verdict, 26, { bold: true, color: failed.length ? COL.failed : COL.passed });
  y += 4;
  let x = M;
  const chips: [string, number, RGB][] = [
    ['passed', passed.length, COL.passed],
    ['failed', failed.length, COL.failed],
    ['known bug', known.length, COL['known bug']],
    ['flaky', cases.filter((c) => c.status === 'flaky').length, COL.flaky],
    ['skipped', cases.filter((c) => c.status === 'skipped').length, COL.skipped],
    ['manual (not run)', manual.length, COL.manual],
  ];
  for (const [label, n, color] of chips) if (n) x += pill(`${n} ${label}`, x, y, color, 10) + 6;
  y += 26;
  if (failed.length) {
    text('Failed tests at a glance', 11, { bold: true });
    for (const c of failed) text(`- ${c.title}: ${explainFailure(c).label}`, 9.5, { x: 6 });
  }
  if (run.notices?.length) {
    y += 4;
    for (const n of run.notices) text(`Note: ${n}`, 9, { color: COL.flaky });
  }

  // ---------- 2. Results table ----------
  section('Results');
  const cols = [0, 80, 290, 375, 410, 480];
  const head = ['ID', 'Test', 'Feature', 'Prio', 'Status', 'Time'];
  const header = (): void => {
    ensure(18);
    doc.setFillColor(246, 247, 250);
    doc.rect(M, y, W - 2 * M, 16, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...MUTED);
    head.forEach((h, i) => doc.text(h, M + cols[i] + 4, y + 11));
    y += 18;
  };
  header();
  const manyBrowsers = new Set(cases.map((c) => c.project)).size > 1;
  for (const c of cases) {
    const tc = tcs.get(c.id);
    const titleText = withoutId(c.title) + (manyBrowsers ? ` (${browserLabel(c.project)})` : '');
    doc.setFontSize(8.5);
    T.font(titleText);
    const title = doc.splitTextToSize(T.clean(titleText), cols[2] - cols[1] - 8) as string[];
    const h = Math.max(16, title.length * 10.5 + 5);
    if (y + h > H - M) {
      doc.addPage();
      y = M;
      header();
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...INK);
    doc.text(c.id || '-', M + cols[0] + 4, y + 10);
    T.font(titleText);
    doc.text(title, M + cols[1] + 4, y + 10);
    T.font(tc?.feature ?? '-');
    doc.text(T.clean(tc?.feature ?? '-').slice(0, 16), M + cols[2] + 4, y + 10);
    doc.setFont('helvetica', 'normal');
    doc.text(tc?.priority ?? '-', M + cols[3] + 4, y + 10);
    const st = statusOf(c);
    pill(st, M + cols[4] + 2, y + 2, COL[st] ?? MUTED, 7);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...INK);
    doc.text(`${(c.durationMs / 1000).toFixed(1)}s`, M + cols[5] + 4, y + 10);
    doc.setDrawColor(227, 231, 238);
    doc.line(M, y + h, W - M, y + h);
    y += h + 2;
  }

  // ---------- 3. One page per failure ----------
  for (const c of failed) {
    doc.addPage();
    y = M;
    const tc = tcs.get(c.id);
    const why = explainFailure(c);
    pill('FAILED', M, y, COL.failed, 9);
    y += 20;
    text(c.title, 15, { bold: true });
    if (new Set(cases.map((x) => x.project)).size > 1) text(browserLabel(c.project), 10, { color: MUTED });
    if (tc?.expected) text(`Expected: ${tc.expected}`, 10, { color: MUTED });
    y += 6;
    doc.setFillColor(253, 234, 234);
    const boxTop = y;
    y += 6;
    text(why.label, 11, { bold: true, color: COL.failed, x: 8, width: W - 2 * M - 16 });
    text(why.reason, 10, { x: 8, width: W - 2 * M - 16 });
    text(`What to do: ${why.next}`, 9.5, { color: MUTED, x: 8, width: W - 2 * M - 16 });
    y += 6;
    doc.setDrawColor(214, 69, 69);
    doc.roundedRect(M, boxTop, W - 2 * M, y - boxTop, 4, 4, 'S');
    y += 10;
    if (c.triage && c.triage.by !== 'auto') text(`Verdict: ${verdictLabel(c.triage.verdict)} (${c.triage.by === 'healer' ? 'Playwright healer' : 'tester'})${c.triage.issue ? ` · bug #${c.triage.issue.number}: ${c.triage.issue.url}` : ''}`, 9.5, { bold: true, color: c.triage.verdict === 'site-bug' ? COL.failed : INK });
    if (c.aiNote) text(`Likely cause (AI): ${c.aiNote}`, 9.5, { color: [43, 108, 176] });
    text('Steps', 11, { bold: true });
    c.steps.forEach((s, i) => text(`${s.ok ? '[ok]' : '[FAILED]'} ${i + 1}. ${s.title}`, 9.5, { bold: !s.ok, color: s.ok ? INK : COL.failed, x: 6 }));
    const failIdx = c.steps.findIndex((s) => !s.ok);
    const failShot = c.failureShot ?? (failIdx >= 0 ? c.steps[failIdx].shot : undefined);
    const before = failIdx > 0 ? c.steps[failIdx - 1].shot : undefined;
    y += 6;
    const failCap = failIdx >= 0 ? `Screen at the failure (step ${failIdx + 1})` : 'Screen at the failure';
    // Side by side, so the failure page keeps the reason, steps, both screens and the error together.
    if (failShot && before) images([[failShot, failCap], [before, `Step before it (step ${failIdx})`]]);
    else if (failShot) image(failShot, 300, failCap);
    else if (before) image(before, 240, `Step before it (step ${failIdx})`);
    if (!failShot && !before) text('No screenshot was captured for this test.', 9, { color: MUTED });
    if (c.error) {
      y += 4;
      text('Error from the test', 8.5, { bold: true, color: MUTED });
      text(shortError(c.error), 7.5, { color: MUTED, font: 'courier' });
    }
    if (run.htmlUrl) text(`Video and trace: ${run.htmlUrl}`, 8.5, { color: [43, 108, 176] });
  }

  // ---------- 4. Known bugs ----------
  const allKnown = cases.filter((c) => c.knownBug);
  if (allKnown.length) {
    doc.addPage();
    y = M;
    section('Known bugs');
    text('Tests that check the expected behaviour of a known site bug. While the bug is there they fail, as expected, and count as passed for the run.', 9.5, { color: MUTED });
    y += 4;
    for (const c of allKnown) {
      const fixed = c.status === 'failed';
      pill(fixed ? 'looks fixed' : 'still there', M, y + 1, fixed ? COL.passed : COL['known bug'], 7.5);
      text(`${c.title}: ${c.knownBug}`, 9.5, { x: 72 });
      y += 2;
    }
  }

  // ---------- 5. Manual checks ----------
  if (manual.length) {
    section('Manual checks (not automated: tick them by hand)');
    for (const m of manual) {
      ensure(16);
      doc.setDrawColor(...MUTED);
      doc.rect(M + 2, y + 2, 9, 9);
      text(`${m.id} ${m.title}`, 9.5, { x: 18 });
    }
  }

  // ---------- 6. Run details ----------
  section('Run details');
  text(`Tests in this run (${(run.selected ?? cases).length}):`, 9.5, { bold: true });
  for (const t of run.selected ?? cases.map((c) => ({ id: c.id, title: withoutId(c.title) }))) text(t.title.startsWith(t.id) ? t.title : `${t.id} ${t.title}`, 8.5, { x: 8, color: MUTED });
  if (run.grepInvert) text(`Left out on purpose: tests tagged ${run.grepInvert.split('|').join(', ')} (production safety).`, 8.5, { color: MUTED });
  if (run.htmlUrl) text(`GitHub run (HTML report, videos, traces): ${run.htmlUrl}`, 8.5, { color: [43, 108, 176] });
  y += 6;
  text('Status: passed = all checks passed · failed = a check failed · known bug = still failing as expected · flaky = passed on retry · skipped = not run · manual = a person checks it.', 8, { color: MUTED });
  return finish();

  function finish(): jsPDF {
    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      const foot = `QA Forge · ${projectName} · ${run.suite} · page ${i}/${pages}`;
      T.font(foot);
      doc.setFontSize(8);
      doc.setTextColor(...MUTED);
      doc.text(T.clean(foot), W / 2, H - 18, { align: 'center' });
    }
    return doc;
  }
}

/** G4: "38 of 95 test cases automated (40%) · 45 planned · 12 manual". */
export function coverageText(cases: Pick<TestCase, 'automation' | 'page'>[]): string {
  const c = coverage(cases);
  return `${c.automated} of ${c.total} test cases automated (${Math.round((c.automated / Math.max(1, c.total)) * 100)}%)${c.planned ? ` · ${c.planned} planned` : ''}${c.manual ? ` · ${c.manual} manual` : ''}`;
}
