import { describe, expect, it } from 'vitest';

describe('plan 1E: name cards', () => {
  it('summarize(): counts, automated vs manual, priorities', async () => {
    const { summarize, plural } = await import('../../src/core/library');
    const tc = (id: string, priority: string, automation: string) => ({ id, priority, automation }) as never;
    expect(summarize({ key: 'search', cases: [tc('A', 'p1', 'automated'), tc('B', 'p0', 'automated'), tc('C', 'p1', 'manual')] })).toEqual({ key: 'search', total: 3, automated: 2, manual: 1, priorities: 'p0 1 · p1 2' });
    expect([plural(1, 'case'), plural(12, 'case')]).toEqual(['1 case', '12 cases']);
  });
});
