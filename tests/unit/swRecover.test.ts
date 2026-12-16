import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunRecord } from '../../src/core/runs';

// Phase 2.8: runs cut off by a background restart are shown stopped, never "running" forever
const store = new Map<string, RunRecord>();
vi.mock('../../src/shared/db', () => ({
  db: {
    allRuns: async () => [...store.values()],
    putRun: async (r: RunRecord) => void store.set(r.id, r),
    getRun: async (id: string) => store.get(id),
  },
}));
vi.mock('../../src/sw/live', () => ({}));
vi.mock('../../src/sw/netWatch', () => ({}));

const run = (id: string, over: Partial<RunRecord>): RunRecord => ({ id, projectId: 'p', suite: 's', grep: '', grepInvert: '', baseUrl: 'https://x.test', environment: 'test', expectedCases: 1, label: '', startedAt: 0, status: 'in_progress', ...over }) as RunRecord;

describe('after a background restart', () => {
  beforeEach(() => store.clear());
  it('marks tab runs that were going on as stopped; GitHub / PC runs are left alone', async () => {
    vi.useFakeTimers();
    store.set('a', run('a', { mode: 'tab' }));
    store.set('b', run('b', { mode: 'cloud' }));
    store.set('c', run('c', { mode: 'tab', status: 'completed', conclusion: 'success' }));
    const { recoverInterruptedRuns } = await import('../../src/sw/tabRun');
    const p = recoverInterruptedRuns();
    await vi.advanceTimersByTimeAsync(2000);
    expect(await p).toBe(1);
    vi.useRealTimers();
    expect(store.get('a')).toMatchObject({ status: 'completed', conclusion: 'cancelled' });
    expect(store.get('a')!.error).toMatch(/restarted/);
    expect(store.get('b')!.status).toBe('in_progress');
    expect(store.get('c')!.conclusion).toBe('success');
  });
});
