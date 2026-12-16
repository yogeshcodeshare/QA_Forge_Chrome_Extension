/**
 * Ready-made QA Forge for testers (plan 1B): one zip, no build needed.
 *   npm run package   →  release/QA-Forge-<version>.zip
 *
 * QA-Forge/                          ← "Load unpacked" this folder in Chrome (same name in every version)
 *   manifest.json, sidepanel.html, …  the built extension (from dist/, without source maps)
 *   runner/                           the QA Forge Runner (Node.js, no packages needed)
 *   Install QA Forge Runner.cmd       double-click on Windows: registers the runner for THIS folder
 *   Install QA Forge Runner.command   the same for macOS
 *   READ ME FIRST.txt
 */
import { readdirSync, readFileSync, statSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, zipSync } from 'fflate';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { rmSync } from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
if (!existsSync(path.join(DIST, 'manifest.json'))) {
  console.error('dist/ is missing: run "npm run package" (it builds first).');
  process.exit(1);
}
const version = JSON.parse(readFileSync(path.join(DIST, 'manifest.json'), 'utf8')).version;
// A fixed folder name: unzipping a newer zip over it keeps the same folder, so Chrome keeps the same
// extension id, your settings and the runner registration.
const top = 'QA-Forge';
const files = {};
const add = (rel, data, mode) => {
  files[`${top}/${rel}`] = mode ? [data, { os: 3, attrs: (mode | 0o100000) << 16 }] : data;
};

// The extension
const walk = (dir, base = '') => {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    if (statSync(full).isDirectory()) walk(full, rel);
    else if (!name.endsWith('.map')) add(rel, readFileSync(full));
  }
};
walk(DIST);

// The runner: every source file (a hand-written list once left out ask.mjs, so the runner couldn't start),
// nothing generated on this PC (the launcher and its registration are written by install.mjs).
const GENERATED = new Set(['qa-forge-runner.cmd', 'qa-forge-runner.sh', 'com.qaforge.runner.json']);
const runnerFiles = readdirSync(path.join(ROOT, 'runner')).filter((f) => /\.(mjs|cjs|md)$/.test(f) && !GENERATED.has(f));
for (const f of runnerFiles) add(`runner/${f}`, readFileSync(path.join(ROOT, 'runner', f)));
// Every file a runner file imports must be in the zip.
for (const f of runnerFiles.filter((x) => /\.(mjs|cjs)$/.test(x))) {
  const src = readFileSync(path.join(ROOT, 'runner', f), 'utf8');
  for (const m of src.matchAll(/(?:from\s+|import\(|require\()\s*['"]\.\/([^'"]+)['"]/g)) {
    if (!runnerFiles.includes(m[1])) {
      console.error(`runner/${f} needs runner/${m[1]}, which is not in the zip.`);
      process.exit(1);
    }
  }
}

const enc = (s) => new TextEncoder().encode(s);
add(
  'Install QA Forge Runner.cmd',
  enc(
    [
      '@echo off',
      'title Install QA Forge Runner',
      'cd /d "%~dp0"',
      'where node >nul 2>nul',
      'if errorlevel 1 (',
      '  echo Node.js is not installed. Install the LTS version from https://nodejs.org and double-click this file again.',
      '  pause',
      '  exit /b 1',
      ')',
      'node runner\\install.mjs --auto',
      'echo.',
      'echo Back in QA Forge, press Connect on the Setup screen.',
      'pause',
      '',
    ].join('\r\n'),
  ),
);
add('Install QA Forge Runner.command', enc('#!/bin/sh\ncd "$(dirname "$0")"\nnode runner/install.mjs --auto\n'), 0o755);
add(
  'READ ME FIRST.txt',
  enc(
    [
      `QA Forge ${version}`,
      '',
      '1. Keep this folder where it is (Chrome loads QA Forge from here; moving it later means loading it again).',
      '2. Chrome: open chrome://extensions, turn on "Developer mode", click "Load unpacked", choose THIS folder (the one named QA-Forge, with manifest.json inside).',
      '   Updating later: unzip the new zip into the same place (it replaces this QA-Forge folder), then click the reload arrow on QA Forge.',
      '3. Pin QA Forge (puzzle icon) and click it: the side panel opens.',
      '4. Connect GitHub (the panel explains how to make a token for your project repo).',
      '5. Follow the Setup screen. For "Run on this PC" it asks you to install the runner from this folder (needs Node.js 20+ from https://nodejs.org; no admin rights):',
      '   Windows: double-click "Install QA Forge Runner".  macOS: double-click "Install QA Forge Runner.command".',
      '   Linux: open a terminal in this folder and run:  node runner/install.mjs --auto',
      '',
      'Full guide with screenshots: https://github.com/yogeshcodeshare/QA_Forge_Chrome_Extension/blob/main/docs/FOR_QAS.md',
      '',
    ].join('\r\n'),
  ),
);

// Next to the QA-Forge folder (outside it): Windows "Extract All" adds an outer folder, and choosing that outer
// folder in "Load unpacked" gives "Manifest file is missing or unreadable".
files['IMPORTANT - in Chrome choose the QA-Forge folder.txt'] = enc(
  [
    'In Chrome "Load unpacked", choose the folder named QA-Forge that is next to this file,',
    'not the folder this file is in. (Choosing this outer folder shows "Manifest file is missing or unreadable".)',
    '',
    'Then open QA-Forge\\READ ME FIRST.txt.',
    '',
  ].join('\r\n'),
);
const zip = zipSync(files, { level: 9 });
mkdirSync(path.join(ROOT, 'release'), { recursive: true });
const out = path.join(ROOT, 'release', `QA-Forge-${version}.zip`);
writeFileSync(out, zip);
console.log(`${out}  (${Object.keys(files).length} files, ${(zip.length / 1024).toFixed(0)} KB)`);

// Smoke test: unzip what testers get and start its runner the way Chrome does; it must answer "hello".
const check = path.join(tmpdir(), `qa-forge-zipcheck-${Date.now()}`);
for (const [name, data] of Object.entries(unzipSync(zip))) {
  if (name.endsWith('/')) continue;
  mkdirSync(path.dirname(path.join(check, name)), { recursive: true });
  writeFileSync(path.join(check, name), data);
}
const answer = await new Promise((resolve) => {
  const c = spawn(process.execPath, [path.join(check, top, 'runner', 'host.mjs'), 'chrome-extension://zipcheck/'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = Buffer.alloc(0);
  let err = '';
  const finish = (r) => {
    c.kill();
    resolve(r);
  };
  c.stdout.on('data', (d) => {
    out = Buffer.concat([out, d]);
    if (out.length >= 4 && out.length >= 4 + out.readUInt32LE(0)) finish({ ok: true, text: out.subarray(4, 4 + out.readUInt32LE(0)).toString() });
  });
  c.stderr.on('data', (d) => (err += d));
  c.on('exit', () => finish({ ok: false, text: err.trim().split('\n').slice(0, 4).join('\n') || 'exited without answering' }));
  setTimeout(() => finish({ ok: false, text: 'no answer in 10 s' }), 10_000);
  const body = Buffer.from(JSON.stringify({ type: 'hello' }));
  const len = Buffer.alloc(4);
  len.writeUInt32LE(body.length);
  c.stdin.write(Buffer.concat([len, body]));
});
rmSync(check, { recursive: true, force: true });
if (!answer.ok) {
  console.error(`The runner in the zip does not start:\n${answer.text}`);
  rmSync(out, { force: true });
  process.exit(1);
}
console.log(`Runner in the zip starts and answers: ${answer.text.slice(0, 80)}`);
