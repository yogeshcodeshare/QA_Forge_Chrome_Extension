import type { GitHubClient } from './github';
import { idOf } from './caseId';
import type { LocalChanges } from './local';
import type { Project } from './types';

/** Which Playwright agent made the changes (G14 adds the planner and the generator). */
export type AgentKind = 'heal' | 'plan' | 'generate';

export interface HealPrInput {
  /** Default 'heal'. */
  kind?: AgentKind;
  /** Planner: what was planned ("the search"). Generator: the plan item ("specs/search.plan.md 1.3"). */
  target?: string;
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
export function healBranch(now = new Date(), kind: AgentKind = 'heal'): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `qa-forge/${kind === 'heal' ? 'heal' : kind === 'plan' ? 'plan' : 'tests'}-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

export function healPrTitle(failedTitles: string[]): string {
  const ids = failedTitles.map((t) => idOf(t) || t).slice(0, 4);
  return `Heal: ${ids.join(', ')}${failedTitles.length > 4 ? ` and ${failedTitles.length - 4} more` : ''}`;
}

/** The pull request title for any agent. */
export function agentPrTitle(i: Pick<HealPrInput, 'kind' | 'target' | 'failedTitles'>): string {
  if (i.kind === 'plan') return `Test plan: ${i.target || 'main flows'}`;
  if (i.kind === 'generate') return `Tests for ${i.target}`;
  return healPrTitle(i.failedTitles);
}

const WHO = { heal: 'Playwright healer', plan: 'Playwright planner', generate: 'Playwright generator' } as const;

export function healPrBody(i: HealPrInput, files: string[], skipped: LocalChanges['skipped'], fromDefault: boolean): string {
  const kind = i.kind ?? 'heal';
  const intro =
    kind === 'heal'
      ? ['Fixes proposed by the **Playwright healer** (Claude Code on the tester’s PC), sent by **QA Forge**.', '', '**Before merging:** read the diff, and run the suite on this branch. The healer must never weaken a check; if it says the site is broken, that is a bug to report, not a test to change.', '', '### Tests it was asked to fix', ...i.failedTitles.map((t) => `- ${t}`)]
      : kind === 'plan'
        ? ['A test plan written by the **Playwright planner** (Claude Code exploring the live site on the tester’s PC), sent by **QA Forge**.', '', `**Asked for:** a plan for ${i.target || 'the main flows of the site'}.`, '', '**Before merging:** read the scenarios; remove what is wrong or out of scope. Then write the code for an item from QA Forge (Library → Plan & write tests).']
        : ['Tests written by the **Playwright generator** (Claude Code on the tester’s PC, from a plan item), sent by **QA Forge**.', '', `**Plan item:** \`${i.target}\``, '', '**Before merging:** read the test and its test-case JSON, and run it on this branch. A test that fails because the site is broken should stay failing (or be marked as a known bug), not be weakened.'];
  return [
    ...intro,
    '',
    `### What the ${kind === 'heal' ? 'healer' : kind === 'plan' ? 'planner' : 'generator'} says`,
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
  const branch = healBranch(i.now, i.kind);
  // Start from the commit the healer worked on, so the PR shows only its changes; if that commit was never pushed,
  // start from the default branch (the PR says so).
  const fromDefault = !(await gh.hasCommit(project.owner, project.repo, i.changes.base));
  const start = fromDefault ? await gh.getHeadSha(project.owner, project.repo, project.defaultBranch) : i.changes.base;
  await gh.createBranch(project.owner, project.repo, branch, start);
  const changes = files.map((f) => (f.content === null ? { path: f.path, content: null } : { path: f.path, content: f.content, encoding: 'base64' as const }));
  const title = agentPrTitle(i);
  await gh.commitFiles(project.owner, project.repo, branch, changes, `${title}\n\nChanges by the ${WHO[i.kind ?? 'heal']}, sent from QA Forge.`);
  const pr = await gh.createPull(project.owner, project.repo, { title, head: branch, base: project.defaultBranch, body: healPrBody(i, files.map((f) => f.path), i.changes.skipped, fromDefault) });
  return { url: pr.html_url, number: pr.number, branch, files: files.map((f) => f.path), fromDefault };
}
