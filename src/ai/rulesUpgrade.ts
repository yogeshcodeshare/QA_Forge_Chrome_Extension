/**
 * Phase 3.4: upgrading the project's rules library (src/rules/qa-forge-rules.ts) never throws away a tester's
 * edits. A copy that is exactly a version QA Forge shipped is upgraded with the save; an edited copy is left as
 * it is and the upgrade goes to its own pull request, for the team to compare and merge.
 */
import type { GitHubClient } from '../core/github';
import type { Project } from '../core/types';
import { RULES_PATH, RULES_VERSION } from './plan';
import RULES_SOURCE from '../rules-runtime/qa-forge-rules.ts?raw';

/**
 * SHA-256 of every shipped version (line endings and trailing spaces ignored). When the rules file changes,
 * bump its version (first line, and RULES_VERSION in plan.ts) and add the new hash here: a unit test checks it.
 */
export const SHIPPED_RULES: Record<string, number> = {
  '8df45720f046704570f76b52716a3bb1ac09e161f2d60591055914c281c9b456': 1,
  e477900282a23675cfd6067763647b21ea842a95104854c902b38c6d49e54dd2: 2,
  a84f759c96aee99dc4b05c1e55821c18a3ad8b4b28b9eb8d3d4695b511f7a5e2: 3,
  c6c73a631239e481b3b67b2e90270f6caecf9d5ec98690622e2209511b459661: 4,
  '8f679dc12e4b1ff20f5465341d7f0ca00638a11f9faaa87ecb7c26502316ac81': 5,
  '0a2ac42f492803154034513a0f80a7d4424fff21968c0b406404050a6bb9151e': 6,
  // v6 as first copied into the template (without the pattern-length cap), on GitHub for a few hours
  '4a943b8a01731878ce1da514a73951cc72508bc7df079401c3486de902229d58': 6,
  '5d9040512a2386e9dc3b5c575bba913e22fb6e3b5356ff2532b7e1086a3d4d16': 7,
  faedf40ef63e97aead1a6ef87b9822a7fd7f91344526d3571141dd3f0c844ef8: 8,
};

/** The same text whatever the line endings or trailing spaces (Windows checkouts turn LF into CRLF). */
export const normalise = (s: string): string => s.replace(/\r/g, '').replace(/[ \t]+$/gm, '');

export async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalise(text)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export type RulesAction = 'add' | 'upgrade' | 'pr' | 'none';

/** What to do with the project's copy (undefined = the repo has none). */
export async function rulesAction(current: string | undefined): Promise<RulesAction> {
  if (current === undefined) return 'add';
  const ver = Number(/qa-forge-rules v(\d+)/.exec(current)?.[1] ?? 0);
  if (ver >= RULES_VERSION) return 'none'; // same or newer (or edited and bumped by the team): left alone
  return SHIPPED_RULES[await sha256(current)] ? 'upgrade' : 'pr';
}

export { RULES_SOURCE };

/** Open (once) a pull request that upgrades an edited copy; returns its address, or undefined if it exists. */
export async function openRulesPr(gh: GitHubClient, p: Project, headSha: string): Promise<string | undefined> {
  const prefix = `qa-forge/rules-v${RULES_VERSION}`;
  if ((await gh.branchNames(p.owner, p.repo, prefix)).length) return undefined; // already proposed
  const branch = `${prefix}-${Date.now().toString(36)}`;
  await gh.createBranch(p.owner, p.repo, branch, headSha);
  await gh.commitFiles(p.owner, p.repo, branch, [{ path: RULES_PATH, content: RULES_SOURCE }], `Upgrade the QA Forge rules library to v${RULES_VERSION}`);
  const pr = await gh.createPull(p.owner, p.repo, {
    title: `Upgrade the QA Forge rules library to v${RULES_VERSION}`,
    head: branch,
    base: p.defaultBranch,
    body: [
      `Your \`${RULES_PATH}\` was changed in this repository, so QA Forge did not overwrite it.`,
      ``,
      `This pull request has QA Forge's v${RULES_VERSION}. Compare it with your changes ("Files changed"), copy your changes into it if you still need them, then merge.`,
      `Or close it and bump the first line of your file to \`// qa-forge-rules v${RULES_VERSION}\` to keep yours (QA Forge then leaves it alone).`,
    ].join('\n'),
  });
  return pr.html_url;
}
