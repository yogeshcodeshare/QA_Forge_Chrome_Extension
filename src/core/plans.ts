import type { GitHubClient } from './github';
import type { Project } from './types';

/**
 * G14 (Phase 3): test plans written by the Playwright planner (specs/*.plan.md). Each scenario is a
 * "#### 1.3 Title" heading; the generator is asked for "specs/search.plan.md 1.3".
 */
export interface PlanItem {
  num: string;
  title: string;
  /** Test case id in the title, if the plan names one (TC-HOME-007). */
  id?: string;
}

export interface PlanFile {
  path: string;
  title: string;
  items: PlanItem[];
  /** Where it was read: GitHub (default branch) or the local folder (just written, not on GitHub yet). */
  from: 'github' | 'local';
}

export const isPlanPath = (p: string): boolean => /^specs\/[^/]+\.plan\.md$/.test(p);

export function parsePlan(path: string, md: string, from: PlanFile['from']): PlanFile {
  const title = /^#\s+(.+)$/m.exec(md)?.[1].trim() ?? path.replace(/^specs\/|\.plan\.md$/g, '');
  const items = [...md.matchAll(/^#{3,4}\s+(\d+\.\d+)\.?\s+(.+?)\s*$/gm)].map((m) => ({ num: m[1], title: m[2], ...(/\b(TC-[A-Z0-9]+-\d+)\b/.exec(m[2]) ? { id: /\b(TC-[A-Z0-9]+-\d+)\b/.exec(m[2])![1] } : {}) }));
  return { path, title, items, from };
}

/** The generator's target for one item. Kept to the runner's allowed characters. */
export function itemTarget(plan: Pick<PlanFile, 'path'>, item: Pick<PlanItem, 'num'>): string {
  return `${plan.path} ${item.num}`;
}

/** What the planner may be asked to plan: plain words, a page path or a URL without query strings. */
export const PLAN_TOPIC = /^[A-Za-z0-9 ._/@:-]{3,160}$/;

export function topicProblem(t: string): string | null {
  if (t.trim().length < 3) return 'Say what to plan, e.g. "the search on the home page".';
  if (!PLAN_TOPIC.test(t.trim())) return 'Use letters, numbers, spaces and . _ / @ : - only (no ? & = or quotes).';
  return null;
}

/** G4: a test case as a planner topic (only the characters the runner accepts, at most 160). */
export function caseTopic(tc: { id: string; title: string; steps: string[] }): string {
  const clean = (s: string): string => s.replace(/[^A-Za-z0-9 ._/@:-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return clean(`${tc.id} ${tc.title}: ${tc.steps.join('. ')}`).slice(0, 160).trim();
}

/** The plans on the default branch on GitHub. */
export async function loadRepoPlans(gh: GitHubClient, p: Project): Promise<PlanFile[]> {
  const head = await gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
  const tree = await gh.getTree(p.owner, p.repo, head);
  const files = tree.filter((t) => t.type === 'blob' && isPlanPath(t.path));
  return Promise.all(files.map(async (f) => parsePlan(f.path, await gh.getBlobText(p.owner, p.repo, f.sha), 'github')));
}

/** base64 (from the runner) → text. */
export function fromBase64(b64: string): string {
  return new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
}
