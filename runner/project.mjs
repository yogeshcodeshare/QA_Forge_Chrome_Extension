/** The project folder and Playwright: checks, Chrome, this PC's tools, failure screenshots, slim results. */
// Phase 3.6: split out of host.mjs (no behaviour change). host.mjs re-exports everything.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findClaude } from './agents.mjs';
import { playwrightTools } from './setup.mjs';
import { askCommand } from './ask.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// ---------- project checks ----------
export function checkProject(projectPath) {
  if (typeof projectPath !== 'string' || !path.isAbsolute(projectPath)) return { ok: false, reason: 'Use the full path of the project folder.' };
  const p = path.resolve(projectPath);
  if (!existsSync(path.join(p, 'qa-forge.project.json'))) return { ok: false, reason: 'Not a QA Forge project folder (qa-forge.project.json missing). Clone the project repo and point to that folder.' };
  const cli = path.join(p, 'node_modules', '@playwright', 'test', 'cli.js');
  if (!existsSync(cli)) return { ok: false, reason: 'Packages are not installed in this folder yet. In that folder run: npm ci' };
  let branch = '', commit = '', dirty = false;
  try {
    branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: p, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: p, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    dirty = execFileSync('git', ['status', '--porcelain'], { cwd: p, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().length > 0;
  } catch {
    /* not a git checkout: fine */
  }
  let name = '';
  try {
    name = JSON.parse(readFileSync(path.join(p, 'qa-forge.project.json'), 'utf8')).project?.name ?? '';
  } catch {
    /* ignore */
  }
  let channelSupport = false;
  try {
    channelSupport = readFileSync(path.join(p, 'playwright.config.ts'), 'utf8').includes('PW_CHANNEL');
  } catch {
    /* ignore */
  }
  return { ok: true, path: p, cli, branch, commit, dirty, name, chrome: !!findChrome(), channelSupport, tools: playwrightTools(p), envKeys: envKeys(p) };
}

/**
 * Which test settings the project's .env has a value for: NAMES only (TEST_USER_EMAIL, …), never the values,
 * so the panel can ask for a missing test account before a run.
 */
export function envKeys(p) {
  let text = '';
  try {
    text = readFileSync(path.join(p, '.env'), 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?(TEST_[A-Z0-9_]+)\s*=\s*(.*)$/);
    if (m && m[2].replace(/\s+#.*$/, '').replace(/^(['"])(.*)\1$/, '$2').trim()) out.push(m[1]);
  }
  return [...new Set(out)];
}

/** The installed Google Chrome, if any (used for visible runs when Playwright's Chromium can't start). */
export function findChrome() {
  const c =
    process.platform === 'win32'
      ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map((d) => path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'))
      : process.platform === 'darwin'
        ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
        : ['/usr/bin/google-chrome', '/opt/google/chrome/chrome'];
  return c.find((f) => existsSync(f)) ?? null;
}

/** What this PC has, for the Setup screen: Git (cloning), Chrome (runs), Claude Code (the healer). */
export function machineTools() {
  let git = false;
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    git = true;
  } catch {
    /* not installed */
  }
  return { git, chrome: !!findChrome(), claude: !!findClaude(), codex: !!askCommand('codex'), folder: HERE };
}

/**
 * For each failed test: its last two step screenshots (inline, from visualStep) and Playwright's failure
 * screenshot (a file). Each must fit in one native message.
 */
/** True when `file` resolves inside `dir` (no reading files outside the project). */
export function insideDir(dir, file) {
  try {
    const d = realpathSync(dir);
    const f = realpathSync(path.resolve(dir, file));
    return f === d || f.startsWith(d + path.sep);
  } catch {
    return false;
  }
}

export function failureShots(json, maxChars = 900_000, root = null) {
  const out = [];
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests) {
        if (t.status !== 'unexpected') continue;
        const last = t.results.at(-1);
        const atts = last?.attachments ?? [];
        const steps = atts.filter((a) => a.name.startsWith('step: ') && a.body).slice(-2);
        const fail = atts.find((a) => a.name === 'screenshot' && a.contentType?.startsWith('image/') && a.path);
        for (const a of steps) out.push({ title: spec.title, project: t.projectName, name: a.name, contentType: a.contentType, data: a.body });
        if (fail && (!root || insideDir(root, fail.path))) {
          try {
            out.push({ title: spec.title, project: t.projectName, name: 'screenshot', contentType: fail.contentType, data: readFileSync(fail.path).toString('base64') });
          } catch {
            /* file already gone */
          }
        }
      }
    }
    (suite.suites ?? []).forEach(walk);
  };
  (json.suites ?? []).forEach(walk);
  return out.filter((s) => s.data && s.data.length <= maxChars);
}


/** Results without embedded screenshots (Chrome limits a host message to 1 MB). */
export function slimResults(json) {
  const strip = (s) => {
    for (const spec of s.specs ?? []) for (const t of spec.tests) for (const r of t.results) r.attachments = (r.attachments ?? []).map(({ body: _b, ...a }) => a);
    (s.suites ?? []).forEach(strip);
  };
  json.suites?.forEach(strip);
  return json;
}
