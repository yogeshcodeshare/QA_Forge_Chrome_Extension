/**
 * Phase 3.1: screenshots of "In this Chrome" runs are kept once in the screenshots store; the run record holds a
 * short reference ("qfshot:<id>"). The run record used to carry every picture and was rewritten after each test,
 * which grew memory and IndexedDB work with every step. Old runs with data URLs still show as before.
 */
import type { CaseResult, RunRecord } from '../core/runs';
import { db } from './db';

const REF = 'qfshot:';
export const isShotRef = (s: string | undefined): s is string => !!s && s.startsWith(REF);
const owner = (runId: string): string => `run:${runId}`;

/** Store one screenshot of a run; returns the reference to put in the run record. */
export async function keepRunShot(runId: string, n: number, dataUrl: string | undefined): Promise<string | undefined> {
  if (!dataUrl) return undefined;
  const id = `run-${runId}-${n}`;
  await db.putShot({ id, draftId: owner(runId), dataUrl, w: 0, h: 0 });
  return `${REF}${id}`;
}

/** The picture itself (data URL) for a reference; data URLs are returned as they are. */
export async function resolveShot(s: string | undefined): Promise<string | undefined> {
  if (!isShotRef(s)) return s;
  return (await db.getShot(s.slice(REF.length)))?.dataUrl;
}

/** A case with its pictures filled in (for the PDF report and bug reports). */
export async function withPictures(c: CaseResult): Promise<CaseResult> {
  return {
    ...c,
    failureShot: await resolveShot(c.failureShot),
    steps: await Promise.all(c.steps.map(async (s) => ({ ...s, shot: await resolveShot(s.shot) }))),
  };
}

export async function runWithPictures(r: RunRecord): Promise<RunRecord> {
  if (!r.results) return r;
  return { ...r, results: { ...r.results, cases: await Promise.all(r.results.cases.map(withPictures)) } };
}

/** Delete the screenshots of runs that are gone. */
export const deleteRunShots = (runId: string): Promise<void> => db.deleteShotsOf(owner(runId));
