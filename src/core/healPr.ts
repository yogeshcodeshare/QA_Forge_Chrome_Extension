import type { GitHubClient } from './github';
import type { LocalChanges } from './local';
import type { Project } from './types';

export interface HealPrInput {
  changes: LocalChanges;
  /** Titles of the tests the healer was asked to fix. */
  failedTitles: string[];
  /** The healer's own summary (Claude Code's final message). */
  summary: string;
  now?: Date;
}

export interface HealPrResult {
  url: string;
  number: number;
  branch: string;
  files: string[];
  /** The branch could not start from the folder's commit (not on GitHub): it starts from the default branch. */
  fromDefault: boolean;
}

/** "qa-forge/heal-20261213-1405": always a new branch, never main. */
export function healBranch(now = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `qa-forge/heal-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

export function healPrTitle(failedTitles: string[]): string {
  const ids = failedTitles.map((t) => /^(TC-[A-Z0-9]+-\d+)/.exec(t)?.[1] ?? t).slice(0, 4);
  return `Heal: ${ids.join(', ')}${failedTitles.length > 4 ? ` and ${failedTitles.length - 4} more` : ''}`;
}

export function healPrBody(i: HealPrInput, files: string[], skipped: LocalChanges['skipped'], fromDefault: boolean): string {
  return [
    'Fixes proposed by the **Playwright healer** (Claude Code on the tester’s PC), sent by **QA Forge**.',
    '',
    '**Before merging:** read the diff, and run the suite on this branch. The healer must never weaken a check; if it says the site is broken, that is a bug to report, not a test to change.',
    '',
    '### Tests it was asked to fix',
    ...i.failedTitles.map((t) => `- ${t}`),
    '',
    '### What the healer says',
    '',
    i.summary.trim() ? i.summary.trim().slice(0, 6000) : '_(no summary)_',
    '',
    '### Files',
    ...files.map((f) => `- \`${f}\``),
    ...(skipped.length ? ['', '**Left out (not sent):**', ...skipped.map((s) => `- \`${s.path}\`: ${s.reason}`)] : []),
    ...(fromDefault ? ['', `_The tester’s folder was on commit \`${i.changes.base.slice(0, 7)}\`, which is not on GitHub; this branch starts from the default branch._`] : []),
  ].join('\n');
}

/** Commit the healer's changes to a new branch and open a pull request into the default branch. */
export async function openHealPr(gh: GitHubClient, project: Project, i: HealPrInput): Promise<HealPrResult> {
  const files = i.changes.files;
  if (!files.length) throw new Error('No changed files to send.');
  const branch = healBranch(i.now);
  // Start from the commit the healer worked on, so the PR shows only its changes; if that commit was never pushed,
  // start from the default branch (the PR says so).
  const fromDefault = !(await gh.hasCommit(project.owner, project.repo, i.changes.base));
  const start = fromDefault ? await gh.getHeadSha(project.owner, project.repo, project.defaultBranch) : i.changes.base;
  await gh.createBranch(project.owner, project.repo, branch, start);
  const changes = files.map((f) => (f.content === null ? { path: f.path, content: null } : { path: f.path, content: f.content, encoding: 'base64' as const }));
  const title = healPrTitle(i.failedTitles);
  await gh.commitFiles(project.owner, project.repo, branch, changes, `${title}\n\nChanges by the Playwright healer, sent from QA Forge.`);
  const pr = await gh.createPull(project.owner, project.repo, { title, head: branch, base: project.defaultBranch, body: healPrBody(i, files.map((f) => f.path), i.changes.skipped, fromDefault) });
  return { url: pr.html_url, number: pr.number, branch, files: files.map((f) => f.path), fromDefault };
}
