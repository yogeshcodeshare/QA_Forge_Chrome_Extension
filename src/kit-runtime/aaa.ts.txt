/**
 * AAA check (the team's rule): every test has `// Arrange`, `// Act` and `// Assert`, in that order.
 *
 *   npm run aaa            list the tests that don't follow AAA yet (a warning)
 *   npm run aaa -- --fix   add the three sections to tests QA Forge generated (steps in visualStep blocks)
 *   npm run aaa -- --strict  fail when a test has no AAA (use in CI once all tests follow it)
 *
 * Hand-written tests are never changed by --fix: they are listed, for a person to lay out.
 * Arrange = opening the page / closing the cookie banner before the first action; Act = the user's actions
 * (a check the flow needs before going on stays here as a "guard check"); Assert = the checks after the last action.
 */
import * as fs from 'fs';
import * as path from 'path';
import { ROOT } from './core';

type Phase = 'setup' | 'action' | 'check';
type Section = 'Arrange' | 'Act' | 'Assert';

const CHECK_RULES =
  'visible|landsOnPath|expectPageKind|headingContains|categoryHasProducts|categoryContainsProduct|productTitleMatches|productBuyable|landingMatches|imagesHaveAlt|imagesLoad|linksNotBroken|eachBannerButton|sectionShowsOpened|sectionNoDuplicates|urlContains|titleContains|textIn|countAtLeast|fieldError|tableHas|download';
const CHECK = new RegExp(`\\bexpect(\\.soft|\\.poll)?\\(|\\.expect[A-Z]\\w*\\(|\\bR\\.(${CHECK_RULES})\\(`);
const SETUP = /\bpage\.goto\(|\bR\.(open|acceptCookies)\(/;
const BANNER = /cookie|accept|consent|dismiss|close/i;

/** True when the code has // Arrange, // Act and // Assert, in that order. */
export function hasAaa(code: string): boolean {
  const a = code.search(/\/\/ Arrange\b/);
  const b = code.search(/\/\/ Act\b/);
  const c = code.search(/\/\/ Assert\b/);
  return a >= 0 && b > a && c > b;
}

export function sections(raw: Phase[]): { section: Section; guard: boolean }[] {
  const first = raw.indexOf('action');
  const phases = raw.map((p, i) => (p === 'setup' && first >= 0 && i > first ? 'action' : p));
  const last = phases.lastIndexOf('action');
  return phases.map((p, i) => {
    if (first === -1) {
      const lastSetup = phases.lastIndexOf('setup');
      return { section: i <= lastSetup ? 'Act' : 'Assert', guard: p === 'check' && i < lastSetup };
    }
    if (i < first) return { section: 'Arrange', guard: p === 'check' };
    if (i <= last) return { section: 'Act', guard: p === 'check' };
    return { section: 'Assert', guard: false };
  });
}

interface TestBlock {
  title: string;
  start: number; // line of `test(`
  end: number; // line of its closing `});`
}

/** The tests in a spec file (by indentation: `test(` … the `});` at the same indent). */
export function testsIn(lines: string[]): TestBlock[] {
  const out: TestBlock[] = [];
  lines.forEach((l, i) => {
    const m = l.match(/^(\s*)test\((['"`])(.+?)\2/);
    if (!m) return;
    const end = lines.findIndex((x, j) => j > i && x === `${m[1]}});`);
    if (end > i) out.push({ title: m[3], start: i, end });
  });
  return out;
}

/** Adds the sections to one generated test; null when the test is hand-written (left to a person). */
function fixTest(body: string[], indent: string, hook = false): string[] | null {
  const blocks: { from: number; to: number; text: string }[] = [];
  let pendingFrom = -1;
  for (let i = 0; i < body.length; i++) {
    const l = body[i];
    if (l.trim() === '') {
      pendingFrom = -1;
      continue;
    }
    if (l.startsWith(`${indent}//`)) {
      if (pendingFrom < 0) pendingFrom = i;
      continue;
    }
    if (l.startsWith(`${indent}await visualStep(`)) {
      const close = body.findIndex((x, j) => j >= i && x === `${indent}});`);
      if (close < 0) return null;
      blocks.push({ from: pendingFrom >= 0 ? pendingFrom : i, to: close, text: body.slice(i, close + 1).join('\n') });
      i = close;
      pendingFrom = -1;
      continue;
    }
    // test.fail / test.fixme / let page = start / const d = … are allowed before the steps
    if (!blocks.length && /^\s*(test\.(fail|fixme|skip|slow)\(|let page = |const d = )/.test(l)) {
      pendingFrom = -1;
      continue;
    }
    return null; // other code: hand-written
  }
  if (!blocks.length) return null;
  const phases: Phase[] = [];
  for (const b of blocks) {
    const banner = /\.click\(\)|R\.click\(/.test(b.text) && BANNER.test(b.text) && !phases.includes('action');
    phases.push(CHECK.test(b.text) ? 'check' : SETUP.test(b.text) || banner ? 'setup' : 'action');
  }
  const secs = sections(phases);
  const out = [...body];
  // insert from the last block backwards so earlier line numbers stay valid
  for (let k = blocks.length - 1; k >= 0; k--) {
    const add: string[] = [];
    const prev = k ? secs[k - 1].section : null;
    if (k === 0 && secs[0].section !== 'Arrange') add.push(`${indent}// Arrange: done by the fixtures${hook ? ' and beforeEach' : ''}`);
    if (k === 0 && secs[0].section === 'Assert') add.push(`${indent}// Act: none (the page as it opens is what is checked)`);
    if (secs[k].section !== prev) add.push(`${indent}// ${secs[k].section}`);
    if (secs[k].guard) add.push(`${indent}// guard check: must hold before the next action`);
    out.splice(blocks[k].from, 0, ...add);
  }
  if (secs.at(-1)?.section !== 'Assert') out.push(`${indent}// Assert: no check yet`);
  return out;
}

export interface AaaReport {
  file: string;
  missing: string[];
  fixed: string[];
}

export function checkFile(file: string, fix: boolean): AaaReport {
  const text = fs.readFileSync(file, 'utf8');
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  let lines = text.split(/\r?\n/);
  const rep: AaaReport = { file: path.relative(ROOT, file).replace(/\\/g, '/'), missing: [], fixed: [] };
  for (const t of testsIn(lines).reverse()) {
    const body = lines.slice(t.start + 1, t.end);
    if (hasAaa(body.join('\n'))) continue;
    const indent = `${lines[t.start].match(/^\s*/)?.[0] ?? ''}  `;
    const fixedBody = fix ? fixTest(body, indent, /test\.beforeEach\(/.test(text)) : null;
    if (fixedBody) {
      lines = [...lines.slice(0, t.start + 1), ...fixedBody, ...lines.slice(t.end)];
      rep.fixed.push(t.title);
    } else rep.missing.push(t.title);
  }
  if (rep.fixed.length) fs.writeFileSync(file, lines.join(nl));
  return rep;
}

export function specFiles(dir?: string): string[] {
  if (!dir) {
    const ex = path.join(ROOT, 'examples');
    const examples = fs.existsSync(ex) ? fs.readdirSync(ex).map((e) => path.join(ex, e, 'tests')) : [];
    return [path.join(ROOT, 'tests'), ...examples].flatMap((d) => specFiles(d));
  }
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = path.join(dir, d.name);
    return d.isDirectory() ? specFiles(full) : d.name.endsWith('.spec.ts') && d.name !== 'seed.spec.ts' ? [full] : [];
  });
}

if (require.main === module) {
  const fix = process.argv.includes('--fix');
  const strict = process.argv.includes('--strict');
  const reports = specFiles().map((f) => checkFile(f, fix));
  const fixed = reports.flatMap((r) => r.fixed.map((t) => `${r.file}: ${t}`));
  const missing = reports.flatMap((r) => r.missing.map((t) => `${r.file}: ${t}`));
  if (fixed.length) console.log(`✔ Added Arrange / Act / Assert to ${fixed.length} generated test(s):\n  ${fixed.join('\n  ')}`);
  if (missing.length) {
    console[strict ? 'error' : 'warn'](`${strict ? '✖' : '⚠'} ${missing.length} test(s) without Arrange / Act / Assert${fix ? ' (hand-written: lay them out by hand)' : ' (npm run aaa -- --fix adds them to generated tests)'}:\n  ${missing.join('\n  ')}`);
    if (strict) process.exit(1);
  } else console.log('✔ Every test follows Arrange / Act / Assert');
}
