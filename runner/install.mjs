/**
 * Registers the QA Forge Runner with Chrome (and Edge/Chromium) for the current user.
 *   node runner/install.mjs <extension-id>          install
 *   node runner/install.mjs --uninstall             remove
 * The extension id is shown in QA Forge → Run → Local → "Install the runner".
 * Nothing needs admin rights: per-user registry key (Windows) or per-user folder (macOS/Linux).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const NAME = 'com.qaforge.runner';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const host = path.join(HERE, 'host.mjs');
const [arg] = process.argv.slice(2);

const browsers = {
  win32: ['HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts', 'HKCU\\Software\\Chromium\\NativeMessagingHosts', 'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts'],
  darwin: ['Library/Application Support/Google/Chrome/NativeMessagingHosts', 'Library/Application Support/Chromium/NativeMessagingHosts', 'Library/Application Support/Microsoft Edge/NativeMessagingHosts'],
  linux: ['.config/google-chrome/NativeMessagingHosts', '.config/chromium/NativeMessagingHosts', '.config/microsoft-edge/NativeMessagingHosts'],
};

if (arg === '--uninstall') {
  if (process.platform === 'win32') {
    for (const key of browsers.win32) {
      try {
        execFileSync('reg', ['delete', `${key}\\${NAME}`, '/f'], { stdio: 'ignore' });
      } catch {
        /* not there */
      }
    }
    rmSync(path.join(HERE, `${NAME}.json`), { force: true });
    rmSync(path.join(HERE, 'qa-forge-runner.cmd'), { force: true });
  } else {
    for (const dir of browsers[process.platform] ?? []) rmSync(path.join(homedir(), dir, `${NAME}.json`), { force: true });
  }
  console.log('QA Forge Runner removed.');
  process.exit(0);
}

if (!arg || !/^[a-p]{32}$/.test(arg)) {
  console.error('Usage: node runner/install.mjs <extension-id>   (32 letters a–p, shown in QA Forge)');
  process.exit(1);
}

// Chrome starts the host directly; on Windows that must be an .exe/.bat/.cmd, so wrap node.
let launcher = host;
if (process.platform === 'win32') {
  launcher = path.join(HERE, 'qa-forge-runner.cmd');
  writeFileSync(launcher, `@echo off\r\n"${process.execPath}" "${host}" %*\r\n`);
} else {
  launcher = path.join(HERE, 'qa-forge-runner.sh');
  writeFileSync(launcher, `#!/bin/sh\nexec "${process.execPath}" "${host}" "$@"\n`, { mode: 0o755 });
}

const manifest = {
  name: NAME,
  description: 'QA Forge Runner: runs Playwright tests on this computer for the QA Forge extension',
  path: launcher,
  type: 'stdio',
  allowed_origins: [`chrome-extension://${arg}/`],
};

if (process.platform === 'win32') {
  const file = path.join(HERE, `${NAME}.json`);
  writeFileSync(file, JSON.stringify(manifest, null, 2));
  for (const key of browsers.win32) execFileSync('reg', ['add', `${key}\\${NAME}`, '/ve', '/t', 'REG_SZ', '/d', file, '/f'], { stdio: 'ignore' });
} else {
  for (const dir of browsers[process.platform] ?? []) {
    const d = path.join(homedir(), dir);
    if (!existsSync(path.dirname(d))) continue; // that browser isn't installed
    mkdirSync(d, { recursive: true });
    writeFileSync(path.join(d, `${NAME}.json`), JSON.stringify(manifest, null, 2));
  }
}
console.log(`QA Forge Runner installed for extension ${arg}.`);
console.log('Reload the extension (chrome://extensions) and open QA Forge → Run → Local.');
