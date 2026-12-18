// Phase 5: copies the template's kit files into src/kit-runtime and records the SHA-256 of every version the
// template ever had (git history), so QA Forge can tell an older shipped copy (upgraded) from a copy the team
// changed (never overwritten). Run after changing a kit file in the template:  node scripts/kit-sync.mjs
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const TEMPLATE = process.argv[2] ?? join(process.cwd(), '..', 'playwright-standard-template');
const kit = JSON.parse(readFileSync('src/kit-runtime/kit-files.json', 'utf8'));
const norm = (s) => s.replace(/\r/g, '').replace(/[ \t]+$/gm, '');
const sha = (s) => createHash('sha256').update(norm(s), 'utf8').digest('hex');
const git = (...a) => execFileSync('git', ['-C', TEMPLATE, ...a], { encoding: 'utf8', maxBuffer: 64 << 20 });

const history = {};
for (const f of kit.files) {
  const shas = git('log', '--format=%H', '--', f.path).split('\n').filter(Boolean);
  const hashes = new Set();
  for (const c of shas) {
    try {
      hashes.add(sha(git('show', `${c}:${f.path}`)));
    } catch {
      /* deleted in that commit */
    }
  }
  const now = readFileSync(join(TEMPLATE, f.path), 'utf8');
  hashes.add(sha(now));
  history[f.path] = [...hashes].sort();
  writeFileSync(join('src/kit-runtime', f.copy), norm(now));
}
writeFileSync('src/kit-runtime/kit-history.json', JSON.stringify(history, null, 1) + '\n');
console.log(`✔ ${kit.files.length} kit files copied, ${Object.values(history).flat().length} shipped versions recorded`);
