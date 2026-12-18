/**
 * Allure report of the last run (Phase 4b).
 *
 *   npm run report:allure        HTML: allure-report/index.html (one file, opens anywhere)
 *   npm run report:allure:pdf    the HTML plus allure-report/<Project>-Test-Report.pdf
 *
 * The HTML is Allure's own report (Allure 3, Node only, no Java). Allure has no PDF export, so the PDF is built
 * from the same Allure results (summary, every test with its steps, the screenshots of failed tests) and printed
 * with Playwright's Chromium.
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { chromium } from '@playwright/test';
import { loadProject, ROOT } from './core';

const RESULTS = path.join(ROOT, 'allure-results');
const OUT = path.join(ROOT, 'allure-report');

interface AllureStep {
  name: string;
  status?: string;
  steps?: AllureStep[];
  attachments?: { name: string; source: string; type: string }[];
  start?: number;
  stop?: number;
}
export interface AllureResult extends AllureStep {
  uuid: string;
  historyId?: string;
  fullName?: string;
  statusDetails?: { message?: string; trace?: string; flaky?: boolean };
  labels?: { name: string; value: string }[];
}

export interface Row {
  name: string;
  suite: string;
  status: 'passed' | 'failed' | 'broken' | 'skipped' | 'flaky';
  tries: number;
  ms: number;
  message?: string;
  result: AllureResult;
}

/** One row per test: the last try counts; a test that failed and then passed on a retry is "flaky". */
export function rowsOf(results: AllureResult[]): Row[] {
  const byTest = new Map<string, AllureResult[]>();
  for (const r of results) {
    const k = r.historyId ?? r.fullName ?? r.name;
    byTest.set(k, [...(byTest.get(k) ?? []), r]);
  }
  return [...byTest.values()].map((tries) => {
    tries.sort((a, b) => (a.stop ?? 0) - (b.stop ?? 0));
    const last = tries[tries.length - 1];
    const label = (n: string): string => last.labels?.find((l) => l.name === n)?.value ?? '';
    // Allure's "unknown" (or anything new) shows as broken, so every test is counted in the summary
    const st: Row['status'] = (['passed', 'failed', 'broken', 'skipped'] as const).find((s) => s === last.status) ?? 'broken';
    const flaky = st === 'passed' && tries.some((t) => t.status === 'failed' || t.status === 'broken');
    return {
      name: last.name,
      // allure-playwright: parentSuite = browser project, suite = spec file, subSuite = describe block
      suite: label('subSuite') || label('suite') || '–',
      status: flaky ? 'flaky' : st,
      tries: tries.length,
      ms: (last.stop ?? 0) - (last.start ?? 0),
      message: last.statusDetails?.message,
      result: last,
    };
  });
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const COLORS: Record<Row['status'], string> = { passed: '#1a7f37', flaky: '#9a6700', failed: '#cf222e', broken: '#bc4c00', skipped: '#6e7781' };

/** Hooks, fixtures and Playwright's own calls are in the HTML report; the PDF lists the test's own steps. */
const HOOK = /^(Before Hooks|After Hooks|Fixture |beforeEach|afterEach|beforeAll|afterAll|Worker Cleanup)/;

export function userSteps(steps: AllureStep[] = []): AllureStep[] {
  return steps.filter((s) => !HOOK.test(s.name) && !/^step: /.test(s.name));
}

function stepsHtml(steps: AllureStep[] = []): string {
  const shown = userSteps(steps);
  if (!shown.length) return '';
  const dot = (st?: string): string => `<span class="dot" style="background:${COLORS[(st as Row['status']) ?? 'skipped'] ?? '#6e7781'}"></span>`;
  return `<ol class="steps">${shown
    .map((s) => {
      // for a failed step, the Playwright call that failed (one level down) says where
      const why = s.status === 'failed' || s.status === 'broken' ? (s.steps ?? []).filter((c) => c.status === 'failed' || c.status === 'broken').slice(-1) : [];
      return `<li>${dot(s.status)}${esc(s.name)}${why.map((c) => `<div class="why">${esc(c.name)}</div>`).join('')}</li>`;
    })
    .join('')}</ol>`;
}

function shots(r: AllureStep, out: string[] = []): string[] {
  for (const a of r.attachments ?? []) if (a.type.startsWith('image/')) out.push(a.source);
  for (const s of r.steps ?? []) shots(s, out);
  return out;
}

export function pdfHtml(project: string, rows: Row[], meta: { site: string; when: string }): string {
  const count = (s: Row['status']): number => rows.filter((r) => r.status === s).length;
  const total = rows.length;
  const passed = count('passed') + count('flaky');
  const ms = rows.reduce((t, r) => t + r.ms, 0);
  const order: Row['status'][] = ['failed', 'broken', 'flaky', 'passed', 'skipped'];
  const sorted = [...rows].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.suite.localeCompare(b.suite));
  const suites = [...new Set(rows.map((r) => r.suite))].map((s) => {
    const in_ = rows.filter((r) => r.suite === s);
    return `<tr><td>${esc(s)}</td><td>${in_.length}</td><td>${in_.filter((r) => r.status === 'passed' || r.status === 'flaky').length}</td><td>${in_.filter((r) => r.status === 'failed' || r.status === 'broken').length}</td></tr>`;
  });
  const img = (src: string): string => {
    const f = path.join(RESULTS, src);
    return fs.existsSync(f) ? `<img src="data:image/png;base64,${fs.readFileSync(f).toString('base64')}">` : '';
  };
  const tests = sorted.map((r) => {
    const bad = r.status === 'failed' || r.status === 'broken';
    const pics = bad ? shots(r.result).slice(-3).map(img).join('') : '';
    return `<section class="test"><h3><span class="badge" style="background:${COLORS[r.status]}">${r.status}</span> ${esc(r.name)}</h3>
<div class="meta">${esc(r.suite)} · ${(r.ms / 1000).toFixed(1)} s${r.tries > 1 ? ` · ${r.tries} tries` : ''}</div>
${r.message && bad ? `<pre>${esc(r.message.slice(0, 1500))}</pre>` : ''}${stepsHtml(r.result.steps)}${pics ? `<div class="shots">${pics}</div>` : ''}</section>`;
  });
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(project)} test report</title><style>
body{font:12px/1.5 system-ui,'Segoe UI',Arial,sans-serif;color:#1f2328;margin:0}
h1{font-size:24px;margin:0 0 4px}h2{font-size:16px;margin:22px 0 8px;border-bottom:2px solid #e5e7eb;padding-bottom:4px}h3{font-size:13px;margin:0 0 2px}
.cards{display:flex;gap:10px;margin:14px 0}.card{flex:1;border:1px solid #e5e7eb;border-radius:8px;padding:10px;text-align:center}.card b{display:block;font-size:22px}
table{width:100%;border-collapse:collapse}td,th{border:1px solid #e5e7eb;padding:4px 6px;text-align:left}th{background:#f6f8fa}
.test{border:1px solid #e5e7eb;border-radius:8px;padding:8px 10px;margin:8px 0;page-break-inside:avoid}.meta{color:#656d76;font-size:11px}
.badge{color:#fff;border-radius:4px;padding:1px 6px;font-size:10px;text-transform:uppercase}
.steps{margin:6px 0 0 16px;padding:0}.why{color:#cf222e;font-size:10.5px;margin-left:13px}.steps li{margin:1px 0}.dot{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:6px}
pre{white-space:pre-wrap;background:#fff5f5;border:1px solid #ffd7d5;border-radius:6px;padding:6px;font-size:10.5px}
.shots img{max-width:48%;margin:6px 1% 0 0;border:1px solid #e5e7eb}
</style></head><body>
<h1>${esc(project)} test report</h1><div class="meta">${esc(meta.site)} · ${esc(meta.when)} · from Allure results</div>
<div class="cards"><div class="card"><b>${total}</b>tests</div><div class="card"><b style="color:${COLORS.passed}">${passed}</b>passed${count('flaky') ? ` (${count('flaky')} flaky)` : ''}</div><div class="card"><b style="color:${COLORS.failed}">${count('failed') + count('broken')}</b>failed</div><div class="card"><b>${count('skipped')}</b>skipped</div><div class="card"><b>${total ? Math.round((passed / total) * 100) : 0}%</b>pass rate</div><div class="card"><b>${Math.round(ms / 1000)} s</b>test time</div></div>
<h2>By suite</h2><table><tr><th>Suite</th><th>Tests</th><th>Passed</th><th>Failed</th></tr>${suites.join('')}</table>
<h2>Tests (failed first)</h2>${tests.join('\n')}
</body></html>`;
}

export function readResults(dir = RESULTS): AllureResult[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('-result.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as AllureResult);
}

async function main(): Promise<void> {
  const results = readResults();
  if (!results.length) {
    console.error('✖ No Allure results yet: run the tests first (npx playwright test), then this command.');
    process.exit(1);
  }
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 18)) {
    console.error(`✖ The Allure report needs Node 22.18 or newer (this PC has ${process.versions.node}). Install the current Node LTS from nodejs.org.`);
    process.exit(1);
  }
  // the package exports nothing, so the CLI is found by its folder
  execFileSync(process.execPath, [path.join(ROOT, 'node_modules', 'allure', 'cli.js'), 'generate', 'allure-results', '--clean'], { cwd: ROOT, stdio: 'inherit' });
  console.log(`✔ ${path.relative(ROOT, path.join(OUT, 'index.html'))}`);
  if (!process.argv.includes('--pdf')) return;

  const project = loadProject();
  const name = project.name || 'Project';
  const html = pdfHtml(name, rowsOf(results), { site: process.env.BASE_URL || project.baseUrl, when: new Date().toISOString().slice(0, 16).replace('T', ' ') });
  const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    const file = path.join(OUT, `${name.replace(/[^\w-]+/g, '-')}-Test-Report.pdf`);
    await page.pdf({ path: file, format: 'A4', printBackground: true, margin: { top: '14mm', bottom: '16mm', left: '12mm', right: '12mm' }, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: `<div style="font-size:8px;width:100%;text-align:center;color:#888">${esc(name)} test report · <span class="pageNumber"></span> / <span class="totalPages"></span></div>` });
    console.log(`✔ ${path.relative(ROOT, file)}`);
  } finally {
    await browser.close();
  }
}

if (require.main === module) void main();
