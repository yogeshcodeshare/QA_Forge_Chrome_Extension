/** The project's git changes for a pull request, with the healer's guard (Phase 0.8). */
// Phase 3.6: split out of host.mjs (no behaviour change). host.mjs re-exports everything.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';


/**
 * Uncommitted changes of a git folder: [{status, file, from?}] (untracked files one by one; renames keep the old path).
 */
export function changedFiles(cwd) {
  const out = execFileSync('git', ['status', '--porcelain=v1', '-z', '-uall'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const parts = out.split('\0').filter(Boolean);
  const list = [];
  for (let i = 0; i < parts.length; i++) {
    const status = parts[i].slice(0, 2).trim();
    const file = parts[i].slice(3);
    if (status.startsWith('R') || status.startsWith('C')) list.push({ status, file, from: parts[++i] });
    else list.push({ status, file });
  }
  return list;
}

/**
 * The changed files' contents for a pull request: inside the project only, no .env / secrets, each under 400 KB and
 * all together under Chrome's 1 MB message limit. Deleted files have content null.
 */
/** Folders tools write on their own (reports, Playwright MCP snapshots): never sent, not shown as changes. */
/**
 * Phase 0.8: the AI healer may only change tests and page objects. A change to CI, config, dependencies or
 * the QA Forge rules library, or one that removes a @payment / @destructive tag, is refused (never sent to a PR):
 * page text could have talked the AI into it.
 */
export const PROTECTED = /^(\.github\/|\.claude\/|\.mcp\.json$|playwright\.config\.|package(-lock)?\.json$|tsconfig|src\/rules\/|src\/fixtures\/|src\/config\/|scripts\/|qa-forge\.project\.json$|\.env)/;
export function protectedChange(root, c) {
  const f = c.file.replace(/\\/g, '/');
  if (PROTECTED.test(f)) return 'protected file: the healer may only change tests and page objects';
  if (!/\.(ts|js|mjs)$/.test(f)) return null;
  try {
    const before = execFileSync('git', ['show', `HEAD:${f}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const now = existsSync(path.join(root, f)) ? readFileSync(path.join(root, f), 'utf8') : '';
    const count = (t, tag) => (t.match(new RegExp(`['"]${tag}['"]`, 'g')) ?? []).length;
    for (const tag of ['@payment', '@destructive']) if (count(now, tag) < count(before, tag)) return `removes the ${tag} tag (production guard)`;
  } catch {
    /* new file */
  }
  return null;
}

export const SKIP_DIR = /^(node_modules|test-results|playwright-report|blob-report|results|\.git|\.playwright-mcp)\//;

export function readChanges(root, maxTotal = 700_000) {
  const files = [];
  const skipped = [];
  let total = 0;
  const SECRET = /(^|\/)(\.env(\..*)?|.*\.pem|.*\.key|.*\.p12|.*\.pfx|id_(rsa|ed25519|ecdsa)(\.pub)?|credentials.*\.json|\.npmrc)$|(^|\/)playwright\/\.auth\//i;
  for (const c of changedFiles(root)) {
    if (c.from) files.push({ path: c.from, content: null });
    const rel = c.file.replace(/\\/g, '/');
    const abs = path.resolve(root, rel);
    if (!abs.startsWith(path.resolve(root) + path.sep) || rel.includes('..')) { skipped.push({ path: rel, reason: 'outside the project' }); continue; }
    if (SECRET.test(rel)) { skipped.push({ path: rel, reason: 'looks like a secret' }); continue; }
    if (SKIP_DIR.test(rel)) { skipped.push({ path: rel, reason: 'generated folder' }); continue; }
    const guard = protectedChange(root, c);
    if (guard) { skipped.push({ path: rel, reason: guard }); continue; }
    if (c.status === 'D' || !existsSync(abs)) { files.push({ path: rel, content: null }); continue; }
    const buf = readFileSync(abs);
    if (buf.length > 400_000) { skipped.push({ path: rel, reason: 'larger than 400 KB' }); continue; }
    const b64 = buf.toString('base64');
    if (total + b64.length > maxTotal) { skipped.push({ path: rel, reason: 'too many changes for one message' }); continue; }
    total += b64.length;
    files.push({ path: rel, content: b64 });
  }
  let base = '';
  let branch = '';
  try {
    base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    /* no commits */
  }
  return { base, branch, files, skipped };
}
