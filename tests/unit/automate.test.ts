import { describe, expect, it } from 'vitest';
import { readTriage, ruleTriage, triagePrompt, triageOrder, withTriage } from '../../src/core/automate';
import type { TestCase } from '../../src/core/types';

const tc = (id: string, o: Partial<TestCase> = {}): TestCase => ({ id, title: 'Search shows products', page: 'search', feature: 'search', priority: 'p1', suites: ['regression'], automation: 'planned', steps: ['Type "car" in search', 'Press Enter'], expected: 'Products are listed', ...o });

describe('G4 step 5: sort planned cases', () => {
  it('rules: a person\'s check stays manual; p0 / sanity now; setup-heavy or p2 later', () => {
    expect(ruleTriage(tc('A', { steps: ['Enter the OTP from SMS'] }))).toMatchObject({ decision: 'manual', reason: expect.stringContaining('"OTP"') });
    expect(ruleTriage(tc('B', { priority: 'p0' })).decision).toBe('now');
    expect(ruleTriage(tc('C', { priority: 'p2', suites: ['sanity', 'regression'] })).decision).toBe('now');
    expect(ruleTriage(tc('D', { steps: ['Create a coupon in the admin panel', 'Apply it in the cart'] }))).toMatchObject({ decision: 'later', reason: 'Needs "admin" set up first.' });
    expect(ruleTriage(tc('E', { priority: 'p2' })).decision).toBe('later');
    expect(ruleTriage(tc('F')).decision).toBe('now');
  });

  it('AI answer: bad rows dropped, unknown ids ignored, missing ones fall back to rules', () => {
    const cases = [tc('TC-1'), tc('TC-2', { priority: 'p2' }), tc('TC-3')];
    const m = readTriage({ cases: [{ id: 'TC-1', decision: 'later', reason: 'Needs a product with stock' }, { id: 'TC-9', decision: 'now', reason: 'x' }, { id: 'TC-3', decision: 'maybe', reason: 'x' }] }, cases);
    expect(m.get('TC-1')).toEqual({ decision: 'later', reason: 'Needs a product with stock', by: 'ai' });
    expect(m.get('TC-2')).toMatchObject({ decision: 'later', by: 'rules' });
    expect(m.get('TC-3')).toMatchObject({ decision: 'now', by: 'rules' });
    expect(m.has('TC-9')).toBe(false);
    expect(readTriage('nonsense', cases).size).toBe(3);
    expect(triagePrompt(cases)).toContain('"id":"TC-2"');
  });

  it('saving: keep manual → automation manual; changing it back → planned again; order now → later', () => {
    const m = withTriage(tc('A'), { decision: 'manual', reason: 'r', by: 'ai' });
    expect([m.automation, m.triage?.decision]).toEqual(['manual', 'manual']);
    expect(withTriage(m, { decision: 'now', reason: 'r', by: 'rules' }).automation).toBe('planned');
    expect(withTriage(tc('B', { automation: 'manual' }), { decision: 'now', reason: 'r', by: 'rules' }).automation).toBe('manual'); // a manual case nobody sorted stays manual
    const list = [tc('L', { triage: { decision: 'later', reason: '', by: 'rules' } }), tc('X'), tc('N', { triage: { decision: 'now', reason: '', by: 'rules' } })];
    expect(list.sort(triageOrder).map((c) => c.id)).toEqual(['N', 'L', 'X']);
  });
});
