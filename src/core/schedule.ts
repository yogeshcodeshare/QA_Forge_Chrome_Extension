/**
 * G3: the nightly schedule and the deployment watcher, edited from the panel.
 *
 * Both live in the project's workflow files as cron lines (GitHub runs them in UTC):
 *   .github/workflows/playwright.yml    schedule → the nightly run
 *   .github/workflows/deploy-watch.yml  schedule → checks the site for a new deployment (off by default)
 * The panel understands the simple form "M H * * days" and shows it in the tester's local time.
 * Anything more complex is shown as-is and left alone (edit it on GitHub).
 */
import type { GitHubClient } from './github';
import type { Project } from './types';

export const NIGHTLY_FILE = '.github/workflows/playwright.yml';
export const WATCH_FILE = '.github/workflows/deploy-watch.yml';

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export interface Simple {
  days: number[]; // 0 = Sunday … 6 = Saturday (local)
  hour: number; // local
  minute: number;
}

/** The schedule block of a workflow: its cron lines, or "off" when commented out / missing. */
export function readCrons(yaml: string): string[] | null {
  const m = yaml.replace(/\r\n/g, '\n').match(/^ {2}schedule:\n((?: {4}- cron: .*\n?)+)/m);
  if (!m) return null;
  return [...m[1].matchAll(/- cron: ['"]([^'"]+)['"]/g)].map((x) => x[1]);
}

/** Replace (or turn off, with null) the schedule block. Keeps the file's line endings. */
export function writeCrons(yaml: string, crons: string[] | null, comment: string): string {
  const crlf = yaml.includes('\r\n');
  let s = yaml.replace(/\r\n/g, '\n');
  const block = crons?.length ? `  schedule:\n${crons.map((c) => `    - cron: '${c}' # ${comment}`).join('\n')}\n` : '  # schedule: off (turn on in QA Forge → Settings → Schedule)\n';
  const on = /^ {2}schedule:\n(?: {4}- cron: .*\n?)+/m;
  const off = /^ {2}# schedule: off.*\n/m;
  if (on.test(s)) s = s.replace(on, block);
  else if (off.test(s)) s = s.replace(off, block);
  else throw new Error('The workflow has no schedule section QA Forge can edit. Update it from the template, or edit it on GitHub.');
  return crlf ? s.replace(/\n/g, '\r\n') : s;
}

function expandDays(field: string): number[] | null {
  if (field === '*') return [0, 1, 2, 3, 4, 5, 6];
  const out = new Set<number>();
  for (const part of field.split(',')) {
    const r = part.match(/^(\d)(?:-(\d))?$/);
    if (!r) return null;
    const a = Number(r[1]) % 7;
    const b = r[2] === undefined ? a : Number(r[2]) % 7;
    if (b < a) return null;
    for (let d = a; d <= b; d++) out.add(d);
  }
  return [...out].sort();
}

/** "0,1,2" → "0-2"; keeps cron short and readable. */
export function compactDays(days: number[]): string {
  const d = [...new Set(days)].sort();
  if (d.length === 7) return '*';
  const parts: string[] = [];
  for (let i = 0; i < d.length; i++) {
    let j = i;
    while (j + 1 < d.length && d[j + 1] === d[j] + 1) j++;
    parts.push(j - i >= 2 ? `${d[i]}-${d[j]}` : d.slice(i, j + 1).join(','));
    i = j;
  }
  return parts.join(',');
}

/** offsetMin: local minus UTC in minutes (IST = 330). */
export function fromCron(cron: string, offsetMin: number): Simple | null {
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5 || f[2] !== '*' || f[3] !== '*' || !/^\d+$/.test(f[0]) || !/^\d+$/.test(f[1])) return null;
  const days = expandDays(f[4]);
  if (!days) return null;
  let t = Number(f[1]) * 60 + Number(f[0]) + offsetMin;
  const shift = Math.floor(t / 1440);
  t -= shift * 1440;
  return { days: days.map((d) => (((d + shift) % 7) + 7) % 7).sort(), hour: Math.floor(t / 60), minute: t % 60 };
}

export function toCron(s: Simple, offsetMin: number): string {
  let t = s.hour * 60 + s.minute - offsetMin;
  const shift = Math.floor(t / 1440);
  t -= shift * 1440;
  const days = s.days.map((d) => (((d + shift) % 7) + 7) % 7);
  return `${t % 60} ${Math.floor(t / 60)} * * ${compactDays(days)}`;
}

export function describe(s: Simple): string {
  const d = [...s.days].sort();
  const days = d.length === 7 ? 'every day' : compactDays(d) === '1-5' ? 'Mon–Fri' : d.map((x) => DAY_NAMES[x]).join(', ');
  return `${String(s.hour).padStart(2, '0')}:${String(s.minute).padStart(2, '0')}, ${days}`;
}

/** Watcher: "every N hours between H1 and H2 local, on days" ↔ "M H1-H2/N * * days" (UTC, same day only). */
export interface Watch {
  days: number[];
  from: number; // local hour
  to: number; // local hour (inclusive)
  every: number; // hours
}

export function watchToCron(w: Watch, offsetMin: number): string {
  const m = (((-offsetMin % 60) + 60) % 60);
  const startUtc = w.from * 60 - offsetMin;
  const shift = Math.floor(startUtc / 1440);
  const h1 = Math.floor((startUtc - shift * 1440) / 60);
  const h2 = Math.min(23, h1 + (w.to - w.from));
  const days = w.days.map((d) => (((d + shift) % 7) + 7) % 7);
  return `${m} ${h1}-${h2}${w.every > 1 ? `/${w.every}` : ''} * * ${compactDays(days)}`;
}

export function watchFromCron(cron: string, offsetMin: number): Watch | null {
  const f = cron.trim().split(/\s+/);
  const h = f[1]?.match(/^(\d+)-(\d+)(?:\/(\d+))?$/);
  if (f.length !== 5 || !h || !/^\d+$/.test(f[0])) return null;
  const days = expandDays(f[4]);
  if (!days) return null;
  const start = Number(h[1]) * 60 + Number(f[0]) + offsetMin;
  const shift = Math.floor(start / 1440);
  const from = Math.floor((start - shift * 1440) / 60);
  return { days: days.map((d) => (((d + shift) % 7) + 7) % 7).sort(), from, to: from + (Number(h[2]) - Number(h[1])), every: Number(h[3] ?? 1) };
}

/** Checks a month for a watcher (Mon–Fri ≈ 22 days): GitHub counts each check as 1 minute. */
export function watchMinutesPerMonth(w: Watch): number {
  const perDay = Math.floor((w.to - w.from) / w.every) + 1;
  return Math.round(perDay * w.days.length * (30 / 7));
}

/** The curl command for the site team's deploy pipeline. */
export function deployCommand(owner: string, repo: string, suite: string): string {
  return [
    'curl -X POST -H "Authorization: Bearer $QA_TESTS_TOKEN" -H "Accept: application/vnd.github+json" \\',
    `  https://api.github.com/repos/${owner}/${repo}/dispatches \\`,
    `  -d '{"event_type":"deployed","client_payload":{"suite":"${suite}"}}'`,
  ].join('\n');
}

// ---- Reading and saving through GitHub ----

async function readFile(gh: GitHubClient, p: Project, path: string): Promise<string | null> {
  const head = await gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
  const entry = (await gh.getTree(p.owner, p.repo, head)).find((t) => t.path === path);
  return entry ? gh.getBlobText(p.owner, p.repo, entry.sha) : null;
}

export interface ScheduleState {
  nightly: string[] | null; // cron lines, null = off
  watch: string[] | null; // null = off
  watchFile: boolean; // false: the project has no deploy-watch.yml yet (older template)
  nightlyFile: boolean;
}

export async function loadSchedule(gh: GitHubClient, p: Project): Promise<ScheduleState> {
  const [n, w] = await Promise.all([readFile(gh, p, NIGHTLY_FILE), readFile(gh, p, WATCH_FILE)]);
  return { nightly: n ? readCrons(n) : null, watch: w ? readCrons(w) : null, nightlyFile: !!n, watchFile: !!w };
}

/** Save the cron lines of one workflow (null = off) and, optionally, the suite in qa-forge.project.json — one commit. */
export async function saveSchedule(gh: GitHubClient, p: Project, file: string, crons: string[] | null, comment: string, manifestChange?: (m: Record<string, unknown>) => Record<string, unknown>): Promise<void> {
  const yaml = await readFile(gh, p, file);
  if (yaml === null) throw new Error(`${file} is not in the repo. Update the project from the template first.`);
  const changes = [{ path: file, content: writeCrons(yaml, crons, comment) }];
  if (manifestChange) {
    const m = await readFile(gh, p, 'qa-forge.project.json');
    if (m === null) throw new Error('qa-forge.project.json not found in the repo.');
    changes.push({ path: 'qa-forge.project.json', content: JSON.stringify(manifestChange(JSON.parse(m) as Record<string, unknown>), null, 2) + '\n' });
  }
  const what = file === WATCH_FILE ? (crons ? `Deployment watcher on: ${comment}` : 'Deployment watcher off') : crons ? `Nightly run: ${comment}` : 'Nightly run off';
  await gh.commitFiles(p.owner, p.repo, p.defaultBranch, changes, `${what} (QA Forge)`);
}
