/**
 * Phase 3.6: starting a run, one function per place it runs, shared by the Run screen's consent box and
 * "Run again" (they had two copies). "On this PC" is startLocal in screens/LocalRun.tsx.
 */
import { GitHubError, type GitHubClient } from '../core/github';
import { startRun, type RunPlan, type RunRecord } from '../core/runs';
import type { SpecCase } from '../core/specPlan';
import type { Project } from '../core/types';
import type { SiteProfile } from '../core/siteProfile';
import { db } from '../shared/db';

export interface TabStart {
  baseUrl: string;
  cases: SpecCase[];
  production: boolean;
  allowDestructive: boolean;
  profile?: SiteProfile;
}

/** In this Chrome: save the run, then the service worker drives the QA Forge tab group. */
export async function startTabRun(rec: RunRecord, t: TabStart): Promise<string> {
  const tabRec: RunRecord = { ...rec, mode: 'tab', tabCases: t.cases, status: 'in_progress', phase: 'Opening the QA Forge tab group' };
  await db.putRun(tabRec);
  const r = (await chrome.runtime
    .sendMessage({ type: 'TAB_RUN_START', runId: tabRec.id, baseUrl: t.baseUrl, cases: t.cases, production: t.production, allowDestructive: t.allowDestructive, profile: t.profile })
    .catch((e: Error) => ({ error: e.message }))) as { error?: string } | undefined;
  if (r?.error) throw new Error(r.error);
  return tabRec.id;
}

/** GitHub Actions: start the workflow, then save the run (it is matched to the workflow run by its label). */
export async function startCloudRun(gh: GitHubClient, p: Project, plan: RunPlan, rec: RunRecord): Promise<string> {
  try {
    await startRun(gh, p, plan, rec.label);
  } catch (e) {
    throw new Error(cloudStartError(e, p));
  }
  await db.putRun(rec);
  return rec.id;
}

export function cloudStartError(e: unknown, p: Pick<Project, 'id' | 'defaultBranch'>): string {
  const m = (e as Error).message;
  if (e instanceof GitHubError && e.status === 422 && /unexpected inputs/i.test(m))
    return `This project's workflow is older than QA Forge's browser choice. Copy .github/workflows/playwright.yml from the QA Forge template into ${p.id}, or run in Desktop Chrome only.`;
  if (e instanceof GitHubError && (e.status === 403 || e.status === 404))
    return `GitHub refused to start the workflow (${e.status}). Check the token has Actions: read & write, and that .github/workflows/playwright.yml exists on ${p.defaultBranch}.`;
  return m;
}
