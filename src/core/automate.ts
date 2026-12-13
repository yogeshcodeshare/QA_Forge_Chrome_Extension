/**
 * G4 step 5: sort planned test cases into "automate now", "later" and "keep manual", each with a reason.
 * Rules decide when no AI is set up; with AI (API key or Claude Code / Codex on this PC) the AI decides
 * from the case text. The tester can change any decision before saving. Saved in the case's "triage";
 * "keep manual" also sets automation to "manual".
 */
import { MANUAL } from './checklist';
import type { FileChange, GitHubClient } from './github';
import type { Project, TestCase } from './types';

export type Decision = 'now' | 'later' | 'manual';
export interface Triage {
  decision: Decision;
  reason: string;
  by: 'rules' | 'ai';
}

export const DECISION_LABEL: Record<Decision, string> = { now: 'Automate now', later: 'Later', manual: 'Keep manual' };

const SETUP = /\b(admin|back ?office|database|db|api|import|export|e-?mail|notification|newsletter|invoice|refund|return|cancel(l)?ation|multiple users|different user|wait \d+|after \d+ (min|hour|day))/i;

/** Without AI: a person's checks stay manual; p0 / sanity / smoke now; checks that need data or back-office setup later. */
export function ruleTriage(tc: Pick<TestCase, 'title' | 'steps' | 'expected' | 'priority' | 'suites'>): Triage {
  const text = `${tc.title}\n${tc.steps.join('\n')}\n${tc.expected}`;
  const manual = MANUAL.exec(text)?.[0];
  if (manual) return { decision: 'manual', reason: `Mentions "${manual}": a person has to do or judge it.`, by: 'rules' };
  const setup = SETUP.exec(text)?.[0];
  if (setup && tc.priority !== 'p0') return { decision: 'later', reason: `Needs "${setup}" set up first.`, by: 'rules' };
  if (tc.priority === 'p0' || tc.suites.some((s) => s === 'sanity' || s === 'smoke')) return { decision: 'now', reason: tc.priority === 'p0' ? 'Critical (p0): run it every day.' : 'In the sanity / smoke suite.', by: 'rules' };
  if (tc.priority === 'p1') return { decision: 'now', reason: 'High priority, plain website steps.', by: 'rules' };
  return { decision: 'later', reason: 'Normal priority: after the critical paths.', by: 'rules' };
}

export const TRIAGE_SYSTEM = 'You are a senior QA automation lead. You decide which manual test cases to automate with Playwright first. Answer with JSON only.';

export function triagePrompt(cases: Pick<TestCase, 'id' | 'title' | 'steps' | 'expected' | 'priority' | 'suites'>[]): string {
  const list = cases.map((c) => ({ id: c.id, title: c.title, steps: c.steps.slice(0, 12), expected: c.expected, priority: c.priority, suites: c.suites }));
  return [
    'Sort these test cases of an e-commerce website into:',
    '- "now": plain website steps a browser test can repeat reliably and that matter (sanity, checkout happy path, search, navigation, p0/p1).',
    '- "later": automatable but needs test data, a back-office / e-mail / API setup, or is low value.',
    '- "manual": needs a person: real OTP, CAPTCHA, real payment, judging looks, physical devices.',
    'Give a short reason (max 15 words) a tester understands. Keep every id exactly.',
    'Return: {"cases":[{"id":"…","decision":"now|later|manual","reason":"…"}]}',
    '',
    JSON.stringify(list),
  ].join('\n');
}

/** The AI's answer → decisions for the given ids (unknown ids and bad values dropped; missing ones fall back to rules). */
export function readTriage(answer: unknown, cases: Pick<TestCase, 'id' | 'title' | 'steps' | 'expected' | 'priority' | 'suites'>[]): Map<string, Triage> {
  const out = new Map<string, Triage>();
  const rows = (answer as { cases?: unknown })?.cases;
  if (Array.isArray(rows)) {
    for (const r of rows as { id?: unknown; decision?: unknown; reason?: unknown }[]) {
      if (typeof r?.id !== 'string' || !['now', 'later', 'manual'].includes(String(r.decision))) continue;
      if (!cases.some((c) => c.id === r.id)) continue;
      out.set(r.id, { decision: r.decision as Decision, reason: String(r.reason ?? '').slice(0, 160) || DECISION_LABEL[r.decision as Decision], by: 'ai' });
    }
  }
  for (const c of cases) if (!out.has(c.id)) out.set(c.id, ruleTriage(c));
  return out;
}

/** The test case after a decision: "keep manual" makes it manual; the others stay planned. */
export function withTriage(tc: TestCase, t: Triage): TestCase {
  const next: TestCase = { ...tc, triage: t };
  if (t.decision === 'manual') next.automation = 'manual';
  else if (tc.automation === 'manual' && tc.triage) next.automation = 'planned'; // un-doing an earlier "keep manual"
  return next;
}

/** Planned cases first by decision (now → later), then by priority. */
export function triageOrder(a: TestCase, b: TestCase): number {
  const rank = (t?: Triage): number => (t?.decision === 'now' ? 0 : t?.decision === 'later' ? 1 : t ? 2 : 3);
  return rank(a.triage) - rank(b.triage) || a.priority.localeCompare(b.priority) || a.id.localeCompare(b.id);
}

// ---- Saving: change only "triage" / "automation" in each case file, as written in the repo ----

export async function triageChanges(gh: GitHubClient, p: Project, decisions: Map<string, Triage>): Promise<FileChange[]> {
  const head = await gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
  const tree = await gh.getTree(p.owner, p.repo, head);
  const changes: FileChange[] = [];
  for (const [id, t] of decisions) {
    const entry = tree.find((e) => e.type === 'blob' && e.path.startsWith('testcases/') && e.path.endsWith(`/${id}.json`));
    if (!entry) throw new Error(`The file of ${id} is not in the repo any more. Reload the project.`);
    const raw = JSON.parse(await gh.getBlobText(p.owner, p.repo, entry.sha)) as TestCase;
    const next = withTriage(raw, t);
    changes.push({ path: entry.path, content: JSON.stringify(next, null, 2) + '\n' });
  }
  return changes;
}
