/**
 * QA Forge Runner: a Chrome Native Messaging host that runs a project's Playwright tests on this PC,
 * in a visible browser window, and streams progress back to the QA Forge side panel.
 *
 * Safety:
 *  - Chrome only lets the QA Forge extension talk to this host (allowed_origins in the host manifest).
 *  - It only accepts the messages below and only runs `playwright test` / `show-report` / `git pull --ff-only`,
 *    with arguments passed as an array (no shell), in a folder that is a QA Forge project
 *    (has qa-forge.project.json and @playwright/test installed).
 *  - When the panel disconnects (Chrome closes stdin), the running test process is stopped.
 *
 * Protocol (Chrome Native Messaging: 4-byte little-endian length + UTF-8 JSON, both directions):
 *   → {type:'hello'}                                   ← {type:'hello', version, node, platform}
 *   → {type:'check', projectPath}                      ← {type:'check', ok, reason?, branch?, commit?, dirty?}
 *   → {type:'run', projectPath, grep, grepInvert?, baseUrl?, headed?, pull?, useChrome?, browsers?}
 *     browsers: "webkit,mobile-safari" (G11); Playwright's WebKit / Firefox are downloaded once when missing
 *        ← {type:'log', text} … ← {type:'event', ev:'begin'|'testBegin'|'step'|'testEnd'|'end', …} … ← {type:'done', code, results}
 *   → {type:'stop'}                                    ← {type:'stopped'}
 *   → {type:'open-report', projectPath}                ← {type:'opened'}
 *   → {type:'agent', projectPath, agent:'healer'|'planner'|'generator', target?}
 *        runs the project's Playwright agent through Claude Code (see agents.mjs)
 *        ← {type:'agent-log', text} … ← {type:'agent-done', code, summary, changed:[{status, file}]}
 *   → {type:'ask', cli:'claude'|'codex', system, user, json?, webSearch?, model?}  G15: answer with the tester's subscription
 *   → {type:'install-tools', projectPath, chromium?}  installs Playwright's ffmpeg (+ chromium) for that project
 *        ← {type:'setup-log', text} … ← {type:'setup-done', code}
 *   → {type:'pick-folder', title?}                     ← {type:'folder', path|null}   (the OS folder dialog)
 *   → {type:'clone', parentPath, repo:'owner/name'}    git clone + npm ci + ffmpeg into parentPath/name
 *        ← {type:'setup-log', text} … ← {type:'setup-done', code, path}
 *   → {type:'read-changes', projectPath}               the folder's uncommitted changes, for a pull request (plan 1F)
 *        ← {type:'changes', base, branch, files:[{path, content(base64)|null}], skipped:[{path, reason}]}
 *   → {type:'stash-changes', projectPath, message}     git stash push -u (a backup, nothing is lost) ← {type:'stashed', ok, error?}
 */
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENTS, AGENT_CLIS, TARGET, agentArgs, agentLine, codexAgentArgs, codexAgentInput, codexLine, findClaude } from './agents.mjs';
import { REPO, cloneSteps, parseBrowsers, pickFolder, playwrightTools } from './setup.mjs';
import { askArgs, askCommand, askInput, askProblem, claudeAnswer, imageFiles } from './ask.mjs';

export const VERSION = '0.14.3';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPORTER = path.join(HERE, 'reporter.cjs');
const MAX_MSG = 1024 * 1024 - 1024; // Chrome's limit for host → extension messages is 1 MB
const DEBUG = process.env.QA_FORGE_RUNNER_DEBUG === '1'; // prints commands and child output to stderr

// ---------- framing ----------
export function encode(obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  return Buffer.concat([head, body]);
}

export function createDecoder(onMessage) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 4) {
      const len = buf.readUInt32LE(0);
      if (buf.length < 4 + len) break;
      const body = buf.subarray(4, 4 + len).toString('utf8');
      buf = buf.subarray(4 + len);
      try {
        onMessage(JSON.parse(body));
      } catch {
        onMessage({ type: '__invalid__' });
      }
    }
  };
}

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
  return { ok: true, path: p, cli, branch, commit, dirty, name, chrome: !!findChrome(), channelSupport, tools: playwrightTools(p) };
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

/** Results without embedded screenshots (Chrome limits a host message to 1 MB). */
export function slimResults(json) {
  const strip = (s) => {
    for (const spec of s.specs ?? []) for (const t of spec.tests) for (const r of t.results) r.attachments = (r.attachments ?? []).map(({ body: _b, ...a }) => a);
    (s.suites ?? []).forEach(strip);
  };
  json.suites?.forEach(strip);
  return json;
}

// ---------- host ----------
export function startHost({ stdin = process.stdin, stdout = process.stdout, exit = (c) => process.exit(c) } = {}) {
  let child = null;
  const send = (obj) => {
    let frame = encode(obj);
    if (frame.length > MAX_MSG) frame = encode({ type: obj.type, error: 'Message too large for Chrome; open the HTML report instead.' });
    stdout.write(frame);
  };

  function run(msg) {
    if (child) return send({ type: 'error', message: 'A run is already in progress.' });
    const chk = checkProject(msg.projectPath);
    if (!chk.ok) return send({ type: 'error', message: chk.reason });
    if (typeof msg.grep !== 'string' || msg.grep.length > 2000) return send({ type: 'error', message: 'Invalid grep.' });
    const browsers = parseBrowsers(msg.browsers);
    if (browsers.error) return send({ type: 'error', message: browsers.error });

    let stalePull = false;
    if (msg.pull) {
      try {
        const out = execFileSync('git', ['pull', '--ff-only'], { cwd: chk.path, encoding: 'utf8' });
        send({ type: 'log', text: `git pull: ${out.trim()}` });
      } catch (e) {
        // Local edits (e.g. the healer's) or a diverged branch: run the copy on this PC, and say so.
        send({ type: 'log', text: `⚠ Could not get the latest tests from GitHub (${String(e.message).split('\n')[0].slice(0, 160)}). Running the tests already in this folder.` });
        stalePull = true;
      }
    }

    const tmp = mkdtempSync(path.join(tmpdir(), 'qa-forge-run-'));
    const jsonOut = path.join(tmp, 'results.json');
    const args = [chk.cli, 'test', '--grep', msg.grep, `--reporter=${REPORTER},json`];
    if (msg.grepInvert) args.push('--grep-invert', String(msg.grepInvert));
    if (msg.headed !== false) args.push('--headed', '--workers=1'); // one visible browser at a time
    const env = { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: jsonOut, FORCE_COLOR: '0' };
    // Never inherit a stray BASE_URL from this machine (tools like Vite set BASE_URL=/): the project's
    // .env / qa-forge.project.json decide, unless QA Forge explicitly sends a target URL.
    delete env.BASE_URL;
    if (msg.baseUrl) env.BASE_URL = String(msg.baseUrl);
    delete env.PW_CHANNEL;
    delete env.QA_BROWSERS;
    if (browsers.list.length) env.QA_BROWSERS = browsers.list.join(',');
    const useChrome = msg.useChrome && chk.chrome && chk.channelSupport;
    if (useChrome) env.PW_CHANNEL = 'chrome';
    // Without Playwright's ffmpeg, every test fails before it starts ("Video rendering requires ffmpeg").
    // Run without video instead, and say so; the panel offers to install it.
    if (chk.tools.ffmpeg && !chk.tools.ffmpeg.installed) {
      env.PW_VIDEO = 'off';
      send({ type: 'notice', kind: 'ffmpeg', text: 'Videos of failed tests are off: Playwright\'s video recorder (ffmpeg) is not installed on this PC. Press "Install browser tools" to add it.' });
    }
    const pwBrowser = msg.headed !== false ? chk.tools.chromium : chk.tools['chromium-headless-shell'];
    if (browsers.engines.includes('chromium') && !useChrome && pwBrowser && !pwBrowser.installed) {
      return send({ type: 'error', message: 'Playwright\'s own browser is not installed on this PC. Tick "Use my installed Google Chrome", or press "Install browser tools".' });
    }
    // Safari (WebKit) / Firefox: Playwright's own builds, downloaded once (free) when a run first needs them.
    const download = browsers.engines.filter((e) => e !== 'chromium' && chk.tools[e] && !chk.tools[e].installed);
    if (download.length) {
      send({ type: 'log', text: `Downloading Playwright's ${download.join(' + ')} (one time)…` });
      child = spawn(process.execPath, [chk.cli, 'install', ...download], { cwd: chk.path, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      child.stdout.on('data', (d) => send({ type: 'log', text: d.toString('utf8').trim().slice(-300) }));
      child.stderr.on('data', (d) => send({ type: 'log', text: d.toString('utf8').trim().slice(-300) }));
      child.on('close', (code) => {
        child = null;
        if (code !== 0) return send({ type: 'error', message: `Couldn't download Playwright's ${download.join(' + ')} (exit ${code}). Check the internet connection and try again.` });
        startTests(chk, args, env, stalePull);
      });
      child.on('error', (e) => {
        child = null;
        send({ type: 'error', message: `Couldn't start the download: ${e.message}` });
      });
      return;
    }
    startTests(chk, args, env, stalePull);
  }

  function startTests(chk, args, env, stalePull = false) {
    const jsonOut = env.PLAYWRIGHT_JSON_OUTPUT_NAME;
    const tmp = path.dirname(jsonOut);

    if (DEBUG) process.stderr.write(`[runner] spawn ${process.execPath} ${JSON.stringify(args)} cwd=${chk.path}\n`);
    child = spawn(process.execPath, args, { cwd: chk.path, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false });
    // A failed start must not crash the runner (an unhandled 'error' event ends the process).
    child.on('error', (e) => {
      child = null;
      rmSync(tmp, { recursive: true, force: true });
      send({ type: 'error', message: `Couldn't start Playwright: ${e.message}` });
    });
    if (DEBUG) child.stderr.on('data', (d) => process.stderr.write(`[child stderr] ${d}`));
    if (DEBUG) child.stdout.on('data', (d) => process.stderr.write(`[child stdout] ${d}`));
    let line = '';
    child.stdout.on('data', (d) => {
      line += d.toString('utf8');
      let i;
      while ((i = line.indexOf('\n')) >= 0) {
        const l = line.slice(0, i).trim();
        line = line.slice(i + 1);
        if (l.startsWith('QAFORGE ')) {
          try {
            send({ type: 'event', ...JSON.parse(l.slice(8)) });
          } catch {
            /* ignore */
          }
        } else if (l) send({ type: 'log', text: l.slice(0, 500) });
      }
    });
    child.stderr.on('data', (d) => send({ type: 'log', text: d.toString('utf8').slice(0, 500) }));
    child.on('close', (code) => {
      let results = null;
      try {
        const full = JSON.parse(readFileSync(jsonOut, 'utf8'));
        // Failed tests' screenshots go to the panel one by one (Chrome allows 1 MB per message), so the
        // report shows the screen at the failure; then the results are sent without the image data.
        for (const s of failureShots(full, undefined, chk.path)) send({ type: 'shot', ...s });
        results = slimResults(full);
      } catch {
        /* no results (e.g. stopped early) */
      }
      rmSync(tmp, { recursive: true, force: true });
      child = null;
      send({ type: 'done', code, results, ...(stalePull ? { stale: true } : {}) });
    });
  }

  function agent(msg) {
    if (child) return send({ type: 'error', message: 'Something is already running.' });
    const chk = checkProject(msg.projectPath);
    if (!chk.ok) return send({ type: 'error', message: chk.reason });
    if (!AGENTS.includes(msg.agent)) return send({ type: 'error', message: 'Unknown agent.' });
    const target = msg.target == null ? '' : String(msg.target);
    if (!TARGET.test(target) || (msg.agent === 'generator' && !target)) return send({ type: 'error', message: 'Invalid target.' });
    if (!existsSync(path.join(chk.path, '.claude', 'agents', `playwright-test-${msg.agent}.md`)) || !existsSync(path.join(chk.path, '.mcp.json'))) {
      return send({ type: 'error', message: 'This project has no Playwright agents (.claude/agents + .mcp.json). Update it from the standard template.' });
    }
    const cli = msg.cli == null ? 'claude' : msg.cli;
    if (!AGENT_CLIS.includes(cli)) return send({ type: 'error', message: 'Unknown AI coding agent.' });
    // npm installs give claude.cmd: run its cli.js with Node (no shell), like Ask does
    const claude = cli === 'claude' ? findClaude() ?? askCommand('claude') : null;
    const codex = cli === 'codex' ? askCommand('codex') : null;
    if (cli === 'claude' && !claude) return send({ type: 'error', message: 'Claude Code is not installed on this PC (the "claude" command). Install it and sign in once, then try again.' });
    if (cli === 'codex' && !codex) return send({ type: 'error', message: 'Codex is not installed on this PC (the "codex" command). Install it (npm i -g @openai/codex) and sign in once, then try again.' });
    const env = { ...process.env, FORCE_COLOR: '0' };
    delete env.BASE_URL;
    // The healer replays tests too: same browser choice as local runs (installed Chrome when the project allows it).
    if (chk.chrome && chk.channelSupport) env.PW_CHANNEL = 'chrome';
    if (chk.tools.ffmpeg && !chk.tools.ffmpeg.installed) env.PW_VIDEO = 'off';
    let before = new Set();
    try {
      before = new Set(changedFiles(chk.path).map((c) => c.file));
    } catch {
      /* not a git checkout */
    }
    const cmd = claude ? (typeof claude === 'string' ? claude : claude.cmd) : codex.cmd;
    const args = claude ? [...(typeof claude === 'string' ? [] : claude.pre), ...agentArgs(msg.agent, target)] : [...codex.pre, ...codexAgentArgs()];
    if (DEBUG) process.stderr.write(`[runner] spawn ${cmd} ${JSON.stringify(args)} cwd=${chk.path}\n`);
    child = spawn(cmd, args, { cwd: chk.path, env, stdio: [codex ? 'pipe' : 'ignore', 'pipe', 'pipe'], windowsHide: true });
    child.on('error', (e) => {
      child = null;
      send({ type: 'error', message: `Couldn't start ${cli === 'claude' ? 'Claude Code' : 'Codex'}: ${e.message}` });
    });
    if (codex) child.stdin.on('error', () => undefined); // the program may exit before reading its input
    if (codex) child.stdin.end(codexAgentInput(readFileSync(path.join(chk.path, '.claude', 'agents', `playwright-test-${msg.agent}.md`), 'utf8'), msg.agent, target));
    let line = '';
    let summary = '';
    child.stdout.on('data', (d) => {
      line += d.toString('utf8');
      let i;
      while ((i = line.indexOf('\n')) >= 0) {
        const l = line.slice(0, i).trim();
        line = line.slice(i + 1);
        if (!l) continue;
        try {
          const o = JSON.parse(l);
          if (o.type === 'result') summary = String(o.result ?? '');
          if (o.item?.type === 'agent_message' && o.type === 'item.completed') summary = String(o.item.text ?? '');
          const t = codex ? codexLine(o) : agentLine(o);
          if (t) send({ type: 'agent-log', text: t.slice(0, 4000) });
        } catch {
          send({ type: 'agent-log', text: l.slice(0, 500) });
        }
      }
    });
    child.stderr.on('data', (d) => {
      // Codex logs its own start-up noise (other MCP servers, sign-in refresh) with a timestamp: not for the tester.
      const t = d.toString('utf8').split(/\r?\n/).filter((x) => x.trim() && !/^\d{4}-\d\d-\d\dT\S+\s+(ERROR|WARN|INFO)/.test(x)).join('\n');
      if (t) send({ type: 'agent-log', text: t.slice(0, 500) });
    });
    child.on('close', (code) => {
      child = null;
      let changed = [];
      try {
        // before: the file already had uncommitted edits when the healer started (they would go in a PR too).
        changed = changedFiles(chk.path)
          .filter((c) => !SKIP_DIR.test(c.file.replace(/\\/g, '/')))
          .map((c) => ({ status: c.status, file: c.file, ...(before.has(c.file) ? { before: true } : {}), ...(protectedChange(chk.path, c) ? { blocked: protectedChange(chk.path, c) } : {}) }));
      } catch {
        /* not a git checkout */
      }
      send({ type: 'agent-done', code, summary: summary.slice(0, 8000), changed });
    });
  }

  /** End a process and everything it started (git / npm spawn helpers; on Windows kill() only ends the first). */
  function killTree(proc) {
    if (!proc || proc.exitCode !== null) return;
    if (process.platform === 'win32' && proc.pid) {
      try {
        execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        return;
      } catch {
        /* already gone */
      }
    }
    proc.kill();
  }

  /** The setup job being stopped by the tester: { remove } = a folder this job created, removed after stopping. */
  let stopping = null;
  /** The setup job running now: { created } = the folder it is creating (clone), else null. */
  let setupJob = null;

  /** Run fixed commands one after another, streaming their output; stop at the first failure. */
  function runSteps(steps, extra = {}, created = null) {
    let i = 0;
    stopping = null;
    setupJob = { created };
    const stopped = () => {
      const remove = stopping?.remove;
      stopping = null;
      setupJob = null;
      child = null;
      let note = '';
      if (remove) {
        try {
          rmSync(remove, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
          note = ` The half-made folder ${remove} was removed.`;
        } catch {
          note = ` Delete the half-made folder ${remove} before setting it up there again.`;
        }
      }
      send({ type: 'setup-done', code: 1, stopped: true, error: `Stopped.${note}` });
    };
    const next = () => {
      if (stopping) return stopped();
      if (i >= steps.length) {
        child = null;
        setupJob = null;
        return send({ type: 'setup-done', code: 0, ...extra });
      }
      const s = steps[i++];
      send({ type: 'setup-log', text: `▸ ${s.label}` });
      child = spawn(s.cmd, s.args, { cwd: s.cwd, env: { ...process.env, FORCE_COLOR: '0' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const out = (d) => String(d).split(/\r?\n/).filter((l) => l.trim()).forEach((l) => send({ type: 'setup-log', text: l.slice(0, 300) }));
      child.stdout.on('data', out);
      child.stderr.on('data', out);
      child.on('error', (e) => {
        if (stopping) return stopped();
        child = null;
        setupJob = null;
        send({ type: 'setup-done', code: 1, error: `${s.label} failed: ${e.message}` });
      });
      child.on('close', (code) => {
        if (stopping) return stopped();
        if (code === 0) return next();
        child = null;
        setupJob = null;
        send({ type: 'setup-done', code, error: `${s.label} failed (exit ${code}). See the log above.` });
      });
    };
    next();
  }

  /** G15: one question to Claude Code / Codex on this PC (the tester's subscription); answer → {type:'answer', text}. */
  let asking = null;
  function ask(msg) {
    const problem = askProblem(msg);
    if (problem) return send({ type: 'error', message: problem });
    if (asking) return send({ type: 'error', message: 'The AI is still answering the previous question.' });
    const how = askCommand(msg.cli);
    const name = msg.cli === 'claude' ? 'Claude Code' : 'Codex';
    if (!how) return send({ type: 'error', message: `${name} is not installed on this PC (the "${msg.cli}" command). Install it and sign in once, then try again.` });
    const dir = mkdtempSync(path.join(tmpdir(), 'qa-forge-ask-'));
    const outFile = path.join(dir, 'answer.txt');
    const shots = imageFiles(msg.images);
    for (const f of shots) writeFileSync(path.join(dir, f.name), f.data);
    const names = shots.map((f) => f.name);
    let out = '';
    let err = '';
    asking = spawn(how.cmd, [...how.pre, ...askArgs(msg, outFile, names)], { cwd: dir, env: process.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const timer = setTimeout(() => asking?.kill(), 10 * 60_000);
    asking.stdout.on('data', (d) => (out += d.toString('utf8')));
    asking.stderr.on('data', (d) => (err += d.toString('utf8')));
    asking.on('error', (e) => send({ type: 'error', message: `${name} could not start: ${e.message}` }));
    asking.on('close', (code) => {
      clearTimeout(timer);
      asking = null;
      let r;
      if (msg.cli === 'claude') r = claudeAnswer(out);
      else {
        try {
          r = { text: readFileSync(outFile, 'utf8') };
        } catch {
          r = { error: `Codex gave no answer (exit ${code}). ${(err || out).trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 300)}${/login|auth|sign in/i.test(err) ? ' Open a terminal, run "codex" once and sign in.' : ''}` };
        }
      }
      rmSync(dir, { recursive: true, force: true });
      if (r.error || !r.text?.trim()) return send({ type: 'error', message: r.error ?? `${name} returned an empty answer.` });
      send({ type: 'answer', text: r.text });
    });
    asking.stdin.on('error', () => undefined); // the program may exit before reading its input
    asking.stdin.end(askInput(msg, names));
  }

  function installTools(msg) {
    if (child) return send({ type: 'error', message: 'Something is already running.' });
    const chk = checkProject(msg.projectPath);
    if (!chk.ok) return send({ type: 'error', message: chk.reason });
    const what = ['ffmpeg', ...(msg.chromium ? ['chromium'] : [])];
    runSteps([{ label: `Installing Playwright ${what.join(' + ')}`, cmd: process.execPath, args: [chk.cli, 'install', ...what], cwd: chk.path }]);
  }

  function clone(msg) {
    if (child) return send({ type: 'error', message: 'Something is already running.' });
    if (typeof msg.parentPath !== 'string' || !path.isAbsolute(msg.parentPath) || !existsSync(msg.parentPath)) return send({ type: 'error', message: 'Choose an existing folder to put the project in.' });
    if (typeof msg.repo !== 'string' || !REPO.test(msg.repo)) return send({ type: 'error', message: 'Invalid repository.' });
    const { target, steps } = cloneSteps(path.resolve(msg.parentPath), msg.repo);
    if (existsSync(target)) return send({ type: 'error', message: `${target} already exists. Use it as the project folder, or choose another place.` });
    runSteps(steps, { path: target }, target);
  }

  const handle = (msg) => {
    switch (msg?.type) {
      case 'hello':
        return send({ type: 'hello', version: VERSION, node: process.version, platform: process.platform, ...machineTools() });
      case 'check': {
        const c = checkProject(msg.projectPath);
        return send({ type: 'check', ok: c.ok, reason: c.reason, branch: c.branch, commit: c.commit, dirty: c.dirty, name: c.name, chrome: c.chrome, channelSupport: c.channelSupport, tools: c.tools });
      }
      case 'run':
        return run(msg);
      case 'agent':
        return agent(msg);
      case 'install-tools':
        return installTools(msg);
      case 'read-changes': {
        if (child) return send({ type: 'error', message: 'Something is already running.' });
        const c = checkProject(msg.projectPath);
        if (!c.ok) return send({ type: 'error', message: c.reason });
        try {
          return send({ type: 'changes', ...readChanges(c.path) });
        } catch (e) {
          return send({ type: 'error', message: `Could not read the changes: ${String(e.message).split('\n')[0]}` });
        }
      }
      case 'stash-changes': {
        if (child) return send({ type: 'error', message: 'Something is already running.' });
        const c = checkProject(msg.projectPath);
        if (!c.ok) return send({ type: 'error', message: c.reason });
        try {
          execFileSync('git', ['stash', 'push', '-u', '-m', String(msg.message ?? 'QA Forge').slice(0, 200)], { cwd: c.path, stdio: ['ignore', 'pipe', 'pipe'] });
          return send({ type: 'stashed', ok: true });
        } catch (e) {
          return send({ type: 'stashed', ok: false, error: String(e.message).split('\n')[0] });
        }
      }
      case 'clone':
        return clone(msg);
      case 'pick-folder':
        return void pickFolder(typeof msg.title === 'string' ? msg.title.slice(0, 80) : 'Choose a folder').then((p) => send({ type: 'folder', path: p }));
      case 'ask':
        return ask(msg);
      case 'stop':
        if (asking) asking.kill();
        if (child) {
          if (setupJob) stopping = { remove: setupJob.created };
          killTree(child);
        }
        return send({ type: 'stopped' });
      case 'open-report': {
        const c = checkProject(msg.projectPath);
        if (!c.ok) return send({ type: 'error', message: c.reason });
        spawn(process.execPath, [c.cli, 'show-report'], { cwd: c.path, detached: true, stdio: 'ignore' }).unref();
        return send({ type: 'opened' });
      }
      default:
        return send({ type: 'error', message: 'Unknown message.' });
    }
  };

  stdin.on('data', createDecoder(handle));
  stdin.on('end', () => {
    if (child) child.kill(); // panel closed: stop the run
    exit(0);
  });
}

// Run as a host when executed directly (not when imported by tests).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) startHost();
