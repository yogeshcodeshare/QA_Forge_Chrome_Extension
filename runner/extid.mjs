/**
 * Where the QA Forge extension is on this PC, and the id Chrome gives it there.
 * An unpacked extension's id is derived from its folder path (sha256 of the path, UTF-16 on Windows,
 * first 32 hex digits mapped to the letters a–p), so the runner can be registered without typing the id.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';

export function unpackedId(dir) {
  const h = createHash('sha256').update(Buffer.from(dir, process.platform === 'win32' ? 'utf16le' : 'utf8')).digest('hex').slice(0, 32);
  return [...h].map((x) => String.fromCharCode(97 + parseInt(x, 16))).join('');
}

/**
 * The folder you "Load unpacked" in Chrome, seen from the runner folder:
 *  - ready-made zip: the runner sits inside the extension folder (…/QA-Forge-x.y.z/runner)
 *  - source checkout: the extension is built into ../dist
 */
export function extensionFolder(runnerDir) {
  const zip = path.resolve(runnerDir, '..');
  if (existsSync(path.join(zip, 'manifest.json'))) return zip;
  const dist = path.resolve(runnerDir, '..', 'dist');
  if (existsSync(path.join(dist, 'manifest.json'))) return dist;
  return null;
}
