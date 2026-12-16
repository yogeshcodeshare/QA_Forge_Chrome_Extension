import { describe, expect, it, vi } from 'vitest';
import type { RunRecord } from '../../src/core/runs';

// Phase 3.1: run screenshots stored once, the run keeps a reference
const shots = new Map<string, { id: string; draftId: string; dataUrl: string }>();
vi.mock('../../src/shared/db', () => ({
  db: {
    putShot: async (s: { id: string; draftId: string; dataUrl: string }) => void shots.set(s.id, s),
    getShot: async (id: string) => shots.get(id),
    deleteShotsOf: async (owner: string) => [...shots.values()].filter((s) => s.draftId === owner).forEach((s) => shots.delete(s.id)),
  },
}));

describe('run screenshots by reference', () => {
  it('stores the picture once and fills it back in for reports; old data URLs still work', async () => {
    const { keepRunShot, runWithPictures, deleteRunShots, isShotRef } = await import('../../src/shared/runShots');
    const ref = await keepRunShot('r1', 1, 'data:image/jpeg;base64,AAAA');
    expect(isShotRef(ref)).toBe(true);
    expect(ref!.length).toBeLessThan(40);
    expect(await keepRunShot('r1', 2, undefined)).toBeUndefined();
    const run = { id: 'r1', results: { totals: { total: 1, passed: 0, failed: 1, flaky: 0, skipped: 0 }, cases: [{ id: 'TC-A-001', title: 't', project: 'p', tags: [], status: 'failed', durationMs: 1, failureShot: ref, steps: [{ title: 's', ok: false, shot: ref }, { title: 'old', ok: true, shot: 'data:image/png;base64,BBBB' }] }] } } as unknown as RunRecord;
    const full = await runWithPictures(run);
    expect(full.results!.cases[0].failureShot).toBe('data:image/jpeg;base64,AAAA');
    expect(full.results!.cases[0].steps.map((s) => s.shot)).toEqual(['data:image/jpeg;base64,AAAA', 'data:image/png;base64,BBBB']);
    expect(run.results!.cases[0].failureShot).toBe(ref); // the stored run is not changed
    await deleteRunShots('r1');
    expect(shots.size).toBe(0);
  });
});
