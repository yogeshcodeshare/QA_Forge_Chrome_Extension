import { explainFailure, shortError } from './failure';
import type { GitHubClient } from './github';
import type { CaseResult, RunRecord } from './runs';
import type { Project, TestCase } from './types';

/**
 * Plan 1G (G6): sort failures. A suggestion comes from the error text (or the healer's verdict); the tester
 * confirms or changes it. A site bug becomes a draft GitHub issue, one per test: a repeat adds a comment.
 */
export type Verdict = 'site-bug' | 'test-update' | 'setup' | 'timing' | 'test-data';

export const VERDICTS: { id: Verdict; label: string; hint: string }[] = [
  { id: 'site-bug', label: 'Site bug', hint: 'The website is wrong: report it to the site team.' },
  { id: 'test-update', label: 'Test needs an update', hint: 'The site changed on purpose: fix the test (healer).' },
  { id: 'setup', label: 'Setup problem', hint: 'This PC or the runner, not the site or the test.' },
  { id: 'timing', label: 'Timing / slow site', hint: 'Passes when run again; maybe a wait is missing.' },
  { id: 'test-data', label: 'Test data', hint: 'The product, store or account the test uses changed.' },
];
export const verdictLabel = (v: Verdict): string => VERDICTS.find((x) => x.id === v)?.label ?? v;

export interface Triage {
  verdict: Verdict;
  /** Who decided: suggested from the error, the healer said so, or the tester chose it. */
  by: 'auto' | 'healer' | 'tester';
  issue?: { number: number; url: string };
}

/** What the healer's summary says about the failure, if it says anything clear. */
export function verdictFromHealer(summary: string): Verdict | undefined {
  const s = summary.toLowerCase();
  if (/(site|application|app|product|real|genuine|functional) (bug|defect|issue)|bug (in|on) the (site|application|app|website)|website is (broken|wrong)|not a test (issue|problem)|marked .*test\.fail|test\.fail\(/.test(s)) return 'site-bug';
  if (/test data|data\.json|product (is )?(no longer|not) (available|in stock|listed)/.test(s)) return 'test-data';
  if (/(updated|fixed|changed|replaced) (the )?(locator|selector|test|spec|wait)/.test(s)) return 'test-update';
  return undefined;
}

/** A first guess from the error text alone. */
export function suggestVerdict(c: Pick<CaseResult, 'error' | 'knownBug' | 'status'>): Verdict | undefined {
  if (c.status !== 'failed') return undefined;
  const e = c.error ?? '';
  const cat = explainFailure(c).category;
  if (cat === 'setup') return 'setup';
  if (cat === 'fixed') return 'test-update';
  if (/test-data|data\.json|out of stock|no longer available/i.test(e)) return 'test-data';
  if (cat === 'network' || /Timeout \d+ms exceeded/.test(e)) return 'timing';
  if (cat === 'different' || cat === 'navigation') return 'site-bug';
  if (cat === 'missing') return 'test-update';
  return undefined;
}

export const BUG_LABEL = 'qa-forge-bug';
export const EVIDENCE_BRANCH = 'qa-forge/bug-evidence';
const bareTitle = (c: Pick<CaseResult, 'id' | 'title'>): string => c.title.replace(new RegExp(`^${c.id}\\s*`), '');

export function bugTitle(c: Pick<CaseResult, 'id' | 'title'>): string {
  return `[${c.id}] ${bareTitle(c)}: site bug`;
}

export interface BugInput {
  c: CaseResult;
  tc?: TestCase;
  run: Pick<RunRecord, 'id' | 'startedAt' | 'baseUrl' | 'environment' | 'mode' | 'suite'> & { results?: { commit?: string } };
  defaultBaseUrl: string;
  /** Image URLs (already uploaded): screen at failure, step before it. */
  shots: { url: string; caption: string }[];
}

const where = (m?: string): string => (m === 'local' ? 'a tester PC (QA Forge Runner)' : m === 'tab' ? 'the tester’s Chrome (QA Forge tab group)' : 'GitHub Actions');

function actual(c: CaseResult): string {
  const why = explainFailure(c);
  return `${why.reason}${c.error ? `\n\n<details><summary>Error from the test</summary>\n\n\`\`\`\n${shortError(c.error).slice(0, 3000)}\n\`\`\`\n</details>` : ''}`;
}

export function bugBody(i: BugInput): string {
  const steps = i.tc?.steps?.length ? i.tc.steps : i.c.steps.map((s) => s.title);
  return [
    `<!-- qa-forge-bug:${i.c.id} -->`,
    '> **Draft from QA Forge.** A tester marked this failure as a site bug. Check it, then share it with the site team (or remove the `draft` label).',
    '',
    `**Website:** ${i.run.baseUrl || i.defaultBaseUrl} (${i.run.environment})`,
    `**Seen:** ${new Date(i.run.startedAt).toUTCString()} · suite \`${i.run.suite}\` · on ${where(i.run.mode)}${i.run.results?.commit ? ` · tests at \`${i.run.results.commit.slice(0, 7)}\`` : ''}`,
    `**Test case:** ${i.c.id} ${bareTitle(i.c)}${i.tc?.priority ? ` (priority ${i.tc.priority})` : ''}`,
    '',
    '### Steps to reproduce',
    ...steps.map((s, n) => `${n + 1}. ${s}`),
    '',
    '### Expected',
    i.tc?.expected ?? '_(see the test case)_',
    '',
    '### Actual',
    actual(i.c),
    ...(i.shots.length ? ['', '### Screenshots', ...i.shots.flatMap((s) => [`**${s.caption}**`, '', `![${s.caption}](${s.url})`, ''])] : []),
  ].join('\n');
}

export function bugComment(i: BugInput): string {
  return [`Seen again: ${new Date(i.run.startedAt).toUTCString()} · suite \`${i.run.suite}\` · on ${where(i.run.mode)}`, '', actual(i.c), ...i.shots.map((s) => `\n![${s.caption}](${s.url})`)].join('\n');
}

/** The open bug issue of each test case, from its title "[TC-…] …". */
export async function openBugIssues(gh: GitHubClient, p: Pick<Project, 'owner' | 'repo'>): Promise<Map<string, { number: number; url: string }>> {
  const list = await gh.listIssues(p.owner, p.repo, { labels: BUG_LABEL, state: 'open' });
  const map = new Map<string, { number: number; url: string }>();
  for (const it of list) {
    const id = /^\[([A-Z0-9-]+)\]/.exec(it.title)?.[1];
    if (id && !map.has(id)) map.set(id, { number: it.number, url: it.html_url });
  }
  return map;
}

const dataUrlParts = (u: string): { ext: string; b64: string } | null => {
  const m = /^data:image\/(png|jpe?g|webp);base64,(.+)$/.exec(u);
  return m ? { ext: m[1] === 'jpeg' ? 'jpg' : m[1], b64: m[2] } : null;
};

/**
 * File the bug: screenshots go to the evidence branch (never main), then a new issue, or a comment on the test's
 * open one. Returns the issue and whether it was new.
 */
export async function fileBug(gh: GitHubClient, p: Pick<Project, 'owner' | 'repo' | 'defaultBranch'>, i: Omit<BugInput, 'shots'>, now = Date.now(), opts: { shots?: boolean } = {}): Promise<{ number: number; url: string; created: boolean }> {
  const c = i.c;
  // Phase 1.7: the tester can leave the screenshots out (a public repo shows them to anyone)
  const withShots = opts.shots !== false;
  const failIdx = c.steps.findIndex((s) => !s.ok);
  const pics = [
    { data: c.failureShot ?? (failIdx >= 0 ? c.steps[failIdx].shot : undefined), caption: 'Screen at the failure', name: 'fail' },
    { data: failIdx > 0 ? c.steps[failIdx - 1].shot : undefined, caption: 'Step before it', name: 'before' },
  ].flatMap((x) => {
    const d = withShots && x.data ? dataUrlParts(x.data) : null;
    return d ? [{ ...x, ...d, path: `bugs/${c.id}/${new Date(now).toISOString().replace(/[:.]/g, '-')}-${x.name}.${d.ext}` }] : [];
  });
  let shots: BugInput['shots'] = [];
  if (pics.length) {
    try {
      await gh.getHeadSha(p.owner, p.repo, EVIDENCE_BRANCH);
    } catch {
      await gh.createBranch(p.owner, p.repo, EVIDENCE_BRANCH, await gh.getHeadSha(p.owner, p.repo, p.defaultBranch));
    }
    await gh.commitFiles(p.owner, p.repo, EVIDENCE_BRANCH, pics.map((x) => ({ path: x.path, content: x.b64, encoding: 'base64' as const })), `Screenshots for ${c.id} (site bug evidence)`);
    shots = pics.map((x) => ({ caption: x.caption, url: `https://github.com/${p.owner}/${p.repo}/blob/${EVIDENCE_BRANCH}/${x.path}?raw=true` }));
  }
  const full: BugInput = { ...i, shots };
  const existing = (await openBugIssues(gh, p)).get(c.id);
  if (existing) {
    await gh.createIssueComment(p.owner, p.repo, existing.number, bugComment(full));
    return { ...existing, created: false };
  }
  await gh.ensureLabel(p.owner, p.repo, BUG_LABEL, 'd73a4a', 'Site bug found by a QA Forge test');
  await gh.ensureLabel(p.owner, p.repo, 'draft', 'fbca04', 'Check before sharing');
  const it = await gh.createIssue(p.owner, p.repo, { title: bugTitle(c), body: bugBody(full), labels: [BUG_LABEL, 'draft'] });
  return { number: it.number, url: it.html_url, created: true };
}
