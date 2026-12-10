/**
 * QA Forge setup check. Read-only: changes nothing, prints ✓ / ✗ with the fix for each item.
 *   npm run doctor -- "C:\path\to\Lego_QA_Forge"
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkProject, findChrome, VERSION } from './host.mjs';
import { findClaude } from './agents.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DIST = path.join(ROOT, 'dist');
const NAME = 'com.qaforge.runner';
let problems = 0;

const ok = (label, detail = '') => console.log(`  ✓ ${label}${detail ? `  (${detail})` : ''}`);
const bad = (label, fix) => {
  problems++;
  console.log(`  ✗ ${label}\n      → ${fix}`);
};
const info = (label) => console.log(`  · ${label}`);
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], ...opts }).trim();

/** The id Chrome gives an unpacked extension: sha256 of its folder path (UTF-16 on Windows), letters a–p. */
export function unpackedId(dir) {
  const h = createHash('sha256').update(Buffer.from(dir, process.platform === 'win32' ? 'utf16le' : 'utf8')).digest('hex').slice(0, 32);
  return [...h].map((x) => String.fromCharCode(97 + parseInt(x, 16))).join('');
}

function main() {
  const project = process.argv[2];
  console.log(`\nQA Forge setup check (runner ${VERSION})\n`);

  console.log('This PC');
  const major = Number(process.versions.node.split('.')[0]);
  if (major >= 20) ok('Node.js', process.version);
  else bad(`Node.js ${process.version} is too old`, 'Install Node.js 20 or newer from nodejs.org');
  try {
    ok('Git', run('git', ['--version']));
  } catch {
    bad('Git not found', 'Install Git from git-scm.com');
  }
  const chrome = findChrome();
  if (chrome) ok('Google Chrome', chrome);
  else bad('Google Chrome not found', 'Install Google Chrome (the extension runs in it)');
  const claude = findClaude();
  if (claude) {
    let v = '';
    try {
      v = run(claude, ['--version']);
    } catch {
      /* ignore */
    }
    ok('Claude Code (for the Playwright healer)', v || claude);
  } else bad('Claude Code not found (only needed for "Heal with Playwright healer")', 'Install Claude Code and sign in once: see claude.com/claude-code');

  console.log('\nExtension');
  const id = unpackedId(DIST);
  if (existsSync(path.join(DIST, 'manifest.json'))) ok('Built', DIST);
  else bad('Not built yet', 'In the extension folder run: npm ci && npm run build');
  info(`Load it in Chrome: chrome://extensions → Developer mode → Load unpacked → ${DIST}`);
  info(`Its id will be ${id}`);

  console.log('\nQA Forge Runner (for "On this PC" runs and the healer)');
  const manifestFile = path.join(HERE, `${NAME}.json`);
  let allowed = [];
  try {
    allowed = JSON.parse(readFileSync(manifestFile, 'utf8')).allowed_origins ?? [];
  } catch {
    /* not installed */
  }
  let registered = existsSync(manifestFile);
  let elsewhere = '';
  if (process.platform === 'win32') {
    try {
      const out = run('reg', ['query', `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${NAME}`, '/ve']);
      registered = out.includes(manifestFile);
      // Registered, but for a copy in another folder (e.g. the project folder was moved).
      if (!registered) elsewhere = (out.match(/REG_SZ\s+(.+)$/m)?.[1] ?? '').trim();
    } catch {
      registered = false;
    }
  }
  if (!registered && elsewhere) bad(`Registered for a QA Forge copy in another folder (${elsewhere}); was the folder moved?`, `cd "${ROOT}"; node runner/install.mjs ${id}`);
  else if (!registered) bad('Not installed', `node runner/install.mjs ${id}`);
  else if (!allowed.includes(`chrome-extension://${id}/`)) bad(`Installed for another extension id (${allowed.join(', ') || 'none'})`, `node runner/install.mjs ${id}`);
  else ok('Installed for this extension', id);

  console.log('\nProject folder');
  if (!project) {
    info('Pass your project clone to check it too: npm run doctor -- "C:\\path\\to\\Lego_QA_Forge"');
  } else {
    const c = checkProject(path.resolve(project));
    if (!c.ok) bad(c.reason, 'Clone the project repo (git clone …), then in it: npm ci && npx playwright install chromium');
    else {
      ok(`${c.name || 'QA Forge project'}`, `${c.branch || '?'} @ ${c.commit || '?'}${c.dirty ? ', has local changes' : ''}`);
      const ff = c.tools?.ffmpeg;
      if (ff && !ff.installed) bad(`Playwright video recorder (ffmpeg ${ff.revision}) not installed: tests run, but without videos`, `In that folder run: npx playwright install ffmpeg   (or press "Install browser tools" in QA Forge)`);
      else if (ff) ok('Playwright video recorder (ffmpeg)');
      const cr = c.tools?.chromium;
      if (cr && !cr.installed) info(`Playwright's own Chromium ${cr.revision} not installed: fine when you use "Use my installed Google Chrome"`);
      if (c.channelSupport) ok('Can run in your installed Chrome (PW_CHANNEL)');
      else bad('playwright.config.ts has no PW_CHANNEL switch', 'git pull (the template change is in the project repo) or copy playwright.config.ts from the standard template');
      if (existsSync(path.join(c.path, '.claude', 'agents', 'playwright-test-healer.md')) && existsSync(path.join(c.path, '.mcp.json'))) ok('Playwright agents (planner / generator / healer)');
      else bad('Playwright agents missing', 'Copy .claude/agents and .mcp.json from the standard template');
      try {
        run(process.execPath, [c.cli, 'test', '--list', '--grep', 'TC-'], { cwd: c.path, timeout: 120_000 });
        ok('Tests load');
      } catch (e) {
        bad('Tests fail to load', `Run "npx playwright test --list" in the folder to see the error (${String(e.message).split('\n')[0]})`);
      }
    }
  }

  console.log(problems ? `\n${problems} thing(s) to fix (see → above).\n` : '\nAll good. Open QA Forge in Chrome and follow the testing guide (QA-Forge/docs/TESTING_GUIDE.md).\n');
  process.exitCode = problems ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
