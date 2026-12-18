/**
 * The QA Forge project kit (Phase 5): the framework files every project repo needs (document, rules, AAA check,
 * Allure report, components, API helper, data, constants, shared helpers), kept up to date in every project.
 *
 * Each kit file in a repo is one of:
 *   missing   → added;
 *   current   → nothing to do;
 *   outdated  → exactly a version QA Forge shipped before (its hash is in kit-history.json) → upgraded;
 *   changed   → the team edited it → never overwritten, listed in the pull request for them to compare.
 * Missing files alone go straight to the default branch (nothing of the team's changes). Anything else (upgrades,
 * edits to the team's config / workflow / .gitignore) goes into one pull request: "Bring this project up to the
 * QA Forge kit vN".
 *
 * Copies of the template's files live in src/kit-runtime; `node scripts/kit-sync.mjs` refreshes them and the
 * hashes, and a unit test keeps them equal to the template.
 */
import { GitHubError, type FileChange, type GitHubClient } from './github';
import type { Project } from './types';
import KIT_HISTORY from '../kit-runtime/kit-history.json';
import KRULES_MD from '../kit-runtime/RULES.md?raw';
import KAUTOMATION_DOC_TS_TXT from '../kit-runtime/automation-doc.ts.txt?raw';
import KCORE_TS_TXT from '../kit-runtime/core.ts.txt?raw';
import KAAA_TS_TXT from '../kit-runtime/aaa.ts.txt?raw';
import KALLURE_REPORT_TS_TXT from '../kit-runtime/allure-report.ts.txt?raw';
import KALLURERC_MJS_TXT from '../kit-runtime/allurerc.mjs.txt?raw';
import KAUTOMATION_DOC_YML from '../kit-runtime/automation-doc.yml?raw';
import KCOMPONENTS_BASECOMPONENT_TS_TXT from '../kit-runtime/components-BaseComponent.ts.txt?raw';
import KCOMPONENTS_SEARCHBOX_TS_TXT from '../kit-runtime/components-SearchBox.ts.txt?raw';
import KCOMPONENTS_SITEHEADER_TS_TXT from '../kit-runtime/components-SiteHeader.ts.txt?raw';
import KCOMPONENTS_INDEX_TS_TXT from '../kit-runtime/components-index.ts.txt?raw';
import KAPI_APICLIENT_TS_TXT from '../kit-runtime/api-ApiClient.ts.txt?raw';
import KCONSTANTS_INDEX_TS_TXT from '../kit-runtime/constants-index.ts.txt?raw';
import KDATA_FACTORY_TS_TXT from '../kit-runtime/data-factory.ts.txt?raw';
import KDATA_ROWS_TS_TXT from '../kit-runtime/data-rows.ts.txt?raw';
import KUTILS_UI_TS_TXT from '../kit-runtime/utils-ui.ts.txt?raw';
import KUTILS_ERRORS_TS_TXT from '../kit-runtime/utils-errors.ts.txt?raw';
import KUTILS_LOGGER_TS_TXT from '../kit-runtime/utils-logger.ts.txt?raw';

/** Keep in step with src/kit-runtime/kit-files.json (scripts/kit-sync.mjs reads it; a unit test compares). */
export const KIT_FILES: { path: string; content: string }[] = [
  { path: 'docs/automation/RULES.md', content: KRULES_MD },
  { path: 'scripts/qa-forge/automation-doc.ts', content: KAUTOMATION_DOC_TS_TXT },
  { path: 'scripts/qa-forge/core.ts', content: KCORE_TS_TXT },
  { path: 'scripts/qa-forge/aaa.ts', content: KAAA_TS_TXT },
  { path: 'scripts/qa-forge/allure-report.ts', content: KALLURE_REPORT_TS_TXT },
  { path: 'allurerc.mjs', content: KALLURERC_MJS_TXT },
  { path: '.github/workflows/automation-doc.yml', content: KAUTOMATION_DOC_YML },
  { path: 'src/components/BaseComponent.ts', content: KCOMPONENTS_BASECOMPONENT_TS_TXT },
  { path: 'src/components/SearchBox.ts', content: KCOMPONENTS_SEARCHBOX_TS_TXT },
  { path: 'src/components/SiteHeader.ts', content: KCOMPONENTS_SITEHEADER_TS_TXT },
  { path: 'src/components/index.ts', content: KCOMPONENTS_INDEX_TS_TXT },
  { path: 'src/api/ApiClient.ts', content: KAPI_APICLIENT_TS_TXT },
  { path: 'src/constants/index.ts', content: KCONSTANTS_INDEX_TS_TXT },
  { path: 'src/data/factory.ts', content: KDATA_FACTORY_TS_TXT },
  { path: 'src/data/rows.ts', content: KDATA_ROWS_TS_TXT },
  { path: 'src/utils/ui.ts', content: KUTILS_UI_TS_TXT },
  { path: 'src/utils/errors.ts', content: KUTILS_ERRORS_TS_TXT },
  { path: 'src/utils/logger.ts', content: KUTILS_LOGGER_TS_TXT },
];
/** Bump when the kit changes, so every project is checked again. */
export const KIT_VERSION = 3;
export const KIT_MANIFEST = '.qa-forge/kit.json';
export const DOC_SCRIPT_NAME = 'doc:automation';
export const DOC_WORKFLOW_FILE = 'automation-doc.yml';
/** npm scripts the kit adds when missing. */
export const KIT_SCRIPTS: Record<string, string> = {
  aaa: 'tsx scripts/qa-forge/aaa.ts',
  [DOC_SCRIPT_NAME]: 'tsx scripts/qa-forge/automation-doc.ts',
  'report:allure': 'tsx scripts/qa-forge/allure-report.ts',
  'report:allure:pdf': 'tsx scripts/qa-forge/allure-report.ts --pdf',
};

/** The same text whatever the line endings or trailing spaces (Windows checkouts turn LF into CRLF). */
const normalise = (s: string): string => s.replace(/\r/g, '').replace(/[ \t]+$/gm, '');
async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalise(text)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export type FileState = 'missing' | 'current' | 'outdated' | 'changed';

/** The state of one kit file in a repo (current = its text there, undefined when absent). */
export async function fileState(path: string, current: string | undefined): Promise<FileState> {
  if (current === undefined) return 'missing';
  const kit = KIT_FILES.find((f) => f.path === path);
  if (!kit) return 'current';
  if (normalise(current) === normalise(kit.content)) return 'current';
  const shipped = (KIT_HISTORY as Record<string, string[]>)[path] ?? [];
  return shipped.includes(await sha256(current)) ? 'outdated' : 'changed';
}

/** Kit files missing from a repo with these file paths. */
export function missingKitFiles(paths: Iterable<string>): string[] {
  const have = new Set(paths);
  return KIT_FILES.map((f) => f.path).filter((p) => !have.has(p));
}

/** package.json with the kit's missing npm scripts added (text edit, so the file's layout is kept), or null when not needed. */
export function withDocScript(pkg: string): string | null {
  let json: { scripts?: Record<string, string> };
  try {
    json = JSON.parse(pkg) as typeof json;
  } catch {
    return null; // a broken package.json is the team's to fix; never rewrite it
  }
  const add = Object.entries(KIT_SCRIPTS).filter(([k]) => !json.scripts?.[k]);
  if (!add.length) return null;
  const m = pkg.match(/"scripts"\s*:\s*\{(\r?\n?)([ \t]*)/);
  if (!m || m.index === undefined) return null;
  const nl = m[1] || '';
  const indent = m[2] || '';
  const at = m.index + m[0].length;
  const empty = !json.scripts || !Object.keys(json.scripts).length;
  const lines = add.map(([k, v]) => `"${k}": "${v}"`).join(`,${nl || ' '}${indent}`);
  return pkg.slice(0, at) + lines + (empty ? '' : `,${nl || ' '}${indent}`) + pkg.slice(at);
}

/** Text edits of the team's own files: null = nothing to do, false = the expected place was not found (a person does it). */
type Edit = string | null | false;
const endOf = (m: RegExpExecArray): number => m.index + m[0].replace(/\r$/, '').length;

/** playwright.config.ts with the optional Allure reporter. */
export function withAllureReporter(config: string): Edit {
  if (config.includes('allure-playwright')) return null;
  const nl = config.includes('\r\n') ? '\r\n' : '\n';
  const json = /^([ \t]*)\[\s*'json'\s*,[^\n]*\],?[ \t]*\r?$/m.exec(config);
  const anchor = /^(?:const|let) isCI\b[^\n]*\r?$/m.exec(config);
  if (!json || !anchor || anchor.index > json.index) return false;
  const i = json[1];
  const jsonLine = json[0].replace(/\r$/, '').replace(/\],?[ \t]*$/, '],');
  const reporter = `${jsonLine}${nl}${i}// Allure results for \`npm run report:allure\` (HTML) and \`npm run report:allure:pdf\` (PDF)${nl}${i}...(hasAllure ? [['allure-playwright', { resultsDir: 'allure-results', detail: true, suiteTitle: true }] as const] : []),`;
  const block = [
    '',
    '',
    '// Allure results only when allure-playwright is installed (projects made before it still run without it).',
    '// A file check, not require.resolve: it works in ES-module projects too ("type": "module").',
    "const hasAllure = existsSync(join(process.cwd(), 'node_modules', 'allure-playwright', 'package.json'));",
    '// Each test run starts with an empty allure-results: results of earlier runs would show as retries or flaky',
    '// tests in the report. Only in the main process of a real run (not in workers, not for --list).',
    "if (hasAllure && !process.env.TEST_WORKER_INDEX && process.argv.includes('test') && !process.argv.includes('--list')) {",
    "  rmSync(join(process.cwd(), 'allure-results'), { recursive: true, force: true });",
    '}',
  ].join(nl);
  // the reporter line comes after the anchor: edit it first so the anchor's position stays valid
  const out = config.slice(0, json.index) + reporter + config.slice(endOf(json));
  const withBlock = out.slice(0, endOf(anchor)) + block + out.slice(endOf(anchor));
  // add the two imports unless the file already has them (a second import of the same name would not compile)
  const has = (name: string): boolean => new RegExp(`^import[^\\n]*\\b${name}\\b`, 'm').test(config);
  const fsNames = ['existsSync', 'rmSync'].filter((n) => !has(n));
  const imports = [fsNames.length ? `import { ${fsNames.join(', ')} } from 'node:fs';${nl}` : '', has('join') ? '' : `import { join } from 'node:path';${nl}`].join('');
  return imports + withBlock;
}

/** .gitignore with the Allure folders. */
export function withAllureIgnore(text: string): Edit {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const add = ['allure-results/', 'allure-report/'].filter((l) => !lines.includes(l));
  if (!add.length) return null;
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  return text.replace(/\s*$/, '') + nl + add.join(nl) + nl;
}

/** The test workflow building the Allure report and uploading it with the results. */
export function withAllureWorkflow(yml: string): Edit {
  if (yml.includes('report:allure')) return null;
  const nl = yml.includes('\r\n') ? '\r\n' : '\n';
  const ci = [...yml.matchAll(/^([ \t]*)- run: npm ci[ \t]*\r?$/gm)].pop();
  const summ = /^([ \t]*)run: npx tsx scripts\/summarize-results\.ts[^\n]*\r?$/m.exec(yml);
  const upload = /^([ \t]*)test-results\/[ \t]*\r?$/m.exec(yml);
  if (!ci || ci.index === undefined || !summ || !upload) return false;
  const step = summ[1].slice(2); // the "- name:" column (the run: key is two deeper)
  const edits: { at: number; text: string }[] = [
    { at: ci.index + ci[0].replace(/\r$/, '').length, text: `${nl}${ci[1]}# Allure (Phase 4b): projects made before it get the two packages for this run only${nl}${ci[1]}- run: npm ls allure-playwright allure >/dev/null 2>&1 || npm i --no-save allure-playwright@^3.16.0 allure@^3.34.1` },
    { at: endOf(summ), text: `${nl}${nl}${step}# Phase 4b: Allure report (one HTML file) and its PDF, uploaded with the results; QA Forge shows them${nl}${step}- name: Allure report${nl}${step}  if: always()${nl}${step}  run: npm run report:allure:pdf || true` },
    { at: endOf(upload), text: `${nl}${upload[1]}allure-report/` },
  ].sort((a, b) => b.at - a.at);
  let out = yml;
  for (const e of edits) out = out.slice(0, e.at) + e.text + out.slice(e.at);
  return out;
}

export interface KitPlan {
  missing: FileChange[];
  upgrades: FileChange[];
  /** Kit files the team changed: not touched, listed for them. */
  changed: string[];
  /** Edits of the team's own files (config, workflow, .gitignore, package.json scripts). */
  edits: FileChange[];
  /** Edits QA Forge could not make (the expected place was not found): a person does them. */
  manual: string[];
}

const EDITS: { path: string; edit: (s: string) => Edit; manual: string }[] = [
  { path: 'playwright.config.ts', edit: withAllureReporter, manual: "playwright.config.ts: add the reporter ['allure-playwright', { resultsDir: 'allure-results' }]" },
  { path: '.gitignore', edit: withAllureIgnore, manual: '.gitignore: add allure-results/ and allure-report/' },
  { path: '.github/workflows/playwright.yml', edit: withAllureWorkflow, manual: 'playwright.yml: run `npm run report:allure:pdf` after the tests and upload allure-report/' },
];

/** What the repo needs to match the kit. `read` gives a file's text, or undefined when it is not in the repo. */
export async function kitPlan(read: (path: string) => Promise<string | undefined>): Promise<KitPlan> {
  const plan: KitPlan = { missing: [], upgrades: [], changed: [], edits: [], manual: [] };
  for (const f of KIT_FILES) {
    const cur = await read(f.path);
    const st = await fileState(f.path, cur);
    if (st === 'missing') plan.missing.push({ path: f.path, content: f.content });
    else if (st === 'outdated') plan.upgrades.push({ path: f.path, content: f.content });
    else if (st === 'changed') plan.changed.push(f.path);
  }
  const pkg = await read('package.json');
  const pkgNext = pkg === undefined ? null : withDocScript(pkg);
  if (pkgNext) plan.edits.push({ path: 'package.json', content: pkgNext });
  for (const e of EDITS) {
    const cur = await read(e.path);
    if (cur === undefined) continue;
    const next = e.edit(cur);
    if (next === false) plan.manual.push(e.manual);
    else if (next) plan.edits.push({ path: e.path, content: next });
  }
  return plan;
}

/** Only new files (and npm scripts): safe to put straight on the default branch. */
export const onlyAdds = (p: KitPlan): boolean => !p.upgrades.length && !p.changed.length && !p.manual.length && p.edits.every((e) => e.path === 'package.json');
/**
 * Nothing left to bring. "Do by hand" items count only until the project has this kit version's kit.json: after
 * that they stay true for good (the usual place is not in that file), and would open the same pull request again.
 */
export const isComplete = (p: KitPlan, hasManifest = false): boolean =>
  !p.missing.length && !p.upgrades.length && !p.edits.length && (hasManifest || !p.manual.length);

/** The project's kit.json already says this kit version. */
export function manifestIsCurrent(text: string | undefined): boolean {
  try {
    return !!text && (JSON.parse(text) as { kit?: number }).kit === KIT_VERSION;
  } catch {
    return false;
  }
}

/** .qa-forge/kit.json: which kit version the project was brought up to (for people and for the document). */
async function manifest(p: KitPlan): Promise<FileChange> {
  const files: Record<string, string> = {};
  for (const f of KIT_FILES) if (!p.changed.includes(f.path)) files[f.path] = (await sha256(f.content)).slice(0, 12);
  return { path: KIT_MANIFEST, content: JSON.stringify({ kit: KIT_VERSION, by: 'QA Forge', changedByTeam: p.changed, files }, null, 2) + '\n' };
}

export function prBody(p: KitPlan): string {
  const list = (xs: string[]): string[] => xs.map((x) => `- \`${x}\``);
  return [
    `QA Forge keeps every project on the same framework (kit v${KIT_VERSION}): the Web Automation Document, the rules, the AAA check, the Allure report, components, the API helper, test data and shared helpers.`,
    '',
    ...(p.missing.length ? ['**Added** (new files):', ...list(p.missing.map((f) => f.path)), ''] : []),
    ...(p.upgrades.length ? ['**Upgraded** (they were exactly an older QA Forge version, nothing of yours is lost):', ...list(p.upgrades.map((f) => f.path)), ''] : []),
    ...(p.edits.length ? ['**Small edits to your files** (see "Files changed"):', ...list(p.edits.map((f) => f.path)), ''] : []),
    ...(p.changed.length ? ['**Not touched: you changed these**, compare them with the template when you have time:', ...list(p.changed), ''] : []),
    ...(p.manual.length ? ['**Please do by hand** (QA Forge could not find the usual place):', ...p.manual.map((m) => `- ${m}`), ''] : []),
    'Allure: GitHub installs it for each run. To build the report on your PC too, run `npm i -D allure allure-playwright` once (Node 22.18 or newer).',
    '',
    'Merge when the checks pass. QA Forge will not open this again for the same kit version.',
  ].join('\n');
}

export type KitResult = { kind: 'added'; sha: string; files: string[] } | { kind: 'pr'; url: string; plan: KitPlan } | { kind: 'proposed' } | undefined;

/**
 * Brings the project up to the kit. Only missing files → one commit on the default branch. Anything else → one
 * pull request (once per kit version). Returns undefined when the project already matches.
 */
export async function addKit(gh: GitHubClient, p: Project): Promise<KitResult> {
  const head = await gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
  const tree = await gh.getTree(p.owner, p.repo, head);
  const blobs = new Map(tree.filter((t) => t.type === 'blob').map((t) => [t.path, t.sha]));
  const read = async (path: string): Promise<string | undefined> => {
    const sha = blobs.get(path);
    return sha ? gh.getBlobText(p.owner, p.repo, sha) : undefined;
  };
  const plan = await kitPlan(read);
  if (isComplete(plan, manifestIsCurrent(await read(KIT_MANIFEST)))) return undefined;
  const changes = [...plan.missing, ...plan.upgrades, ...plan.edits, await manifest(plan)];
  if (onlyAdds(plan)) {
    try {
      const sha = await gh.commitFiles(p.owner, p.repo, p.defaultBranch, changes, `Add the QA Forge project kit v${KIT_VERSION}\n\nOnly new files${plan.edits.length ? ' and npm scripts' : ''}; nothing of yours was changed. Rules: docs/automation/RULES.md.`);
      return { kind: 'added', sha, files: changes.map((c) => c.path) };
    } catch (e) {
      // A protected default branch (changes only through pull requests) refuses the commit: propose it instead.
      if (!(e instanceof GitHubError) || ![403, 409, 422].includes(e.status)) throw e;
    }
  }
  const prefix = `qa-forge/kit-v${KIT_VERSION}`;
  if ((await gh.branchNames(p.owner, p.repo, prefix)).length) return { kind: 'proposed' };
  const branch = `${prefix}-${Date.now().toString(36)}`;
  await gh.createBranch(p.owner, p.repo, branch, head);
  await gh.commitFiles(p.owner, p.repo, branch, changes, `Bring this project up to the QA Forge kit v${KIT_VERSION}`);
  const pr = await gh.createPull(p.owner, p.repo, { title: `Bring this project up to the QA Forge kit v${KIT_VERSION}`, head: branch, base: p.defaultBranch, body: prBody(plan) });
  return { kind: 'pr', url: pr.html_url, plan };
}

/** The project's Web Automation Document PDF in the repo, if it has been built. */
export function docPdfPath(paths: Iterable<string>): string | undefined {
  return [...paths].find((p) => /^docs\/automation\/[^/]+-Web-Automation-Document\.pdf$/.test(p));
}

/** The document PDF as bytes, for the Download button. */
export async function fetchDocPdf(gh: GitHubClient, p: Project): Promise<{ name: string; bytes: Uint8Array } | undefined> {
  const head = await gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
  const tree = await gh.getTree(p.owner, p.repo, head);
  const path = docPdfPath(tree.filter((t) => t.type === 'blob').map((t) => t.path));
  const entry = path ? tree.find((t) => t.path === path) : undefined;
  if (!path || !entry) return undefined;
  return { name: path.split('/').pop() as string, bytes: await gh.getBlobBytes(p.owner, p.repo, entry.sha) };
}
