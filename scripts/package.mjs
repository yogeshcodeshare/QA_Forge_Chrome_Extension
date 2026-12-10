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
import { zipSync } from 'fflate';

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

// The runner (only the files it needs; nothing generated on this PC)
for (const f of ['host.mjs', 'agents.mjs', 'setup.mjs', 'extid.mjs', 'reporter.cjs', 'install.mjs', 'doctor.mjs', 'README.md']) {
  add(`runner/${f}`, readFileSync(path.join(ROOT, 'runner', f)));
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
      '2. Chrome: open chrome://extensions, turn on "Developer mode", click "Load unpacked", choose THIS folder.',
      '   Updating later: unzip the new zip into the same place (it replaces this QA-Forge folder), then click the reload arrow on QA Forge.',
      '3. Pin QA Forge (puzzle icon) and click it: the side panel opens.',
      '4. Connect GitHub (the panel explains how to make a token for your project repo).',
      '5. Follow the Setup screen. For "Run on this PC" it asks you to double-click "Install QA Forge Runner" in this folder',
      '   (needs Node.js 20+ from https://nodejs.org; no admin rights).',
      '',
      'Full guide with screenshots: https://github.com/yogeshcodeshare/QA_Forge_Chrome_Extension/blob/main/docs/FOR_QAS.md',
      '',
    ].join('\r\n'),
  ),
);

const zip = zipSync(files, { level: 9 });
mkdirSync(path.join(ROOT, 'release'), { recursive: true });
const out = path.join(ROOT, 'release', `QA-Forge-${version}.zip`);
writeFileSync(out, zip);
console.log(`${out}  (${Object.keys(files).length} files, ${(zip.length / 1024).toFixed(0)} KB)`);
