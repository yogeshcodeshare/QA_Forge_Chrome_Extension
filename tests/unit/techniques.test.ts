import { describe, expect, it } from 'vitest';
import { checkProposal, coverageByRule, TECHNIQUES } from '../../src/ai/feature';

const base = { title: 't', steps: ['s'], expected: 'e', priority: 'p1', suites: ['regression'], automation: 'manual' };

describe('test-design techniques — GAP-1', () => {
  it('keeps a known technique on each proposed case, drops unknown ones', () => {
    // Arrange
    const raw = { testCases: [{ ...base, technique: 'boundary' }, { ...base, technique: 'magic' }, { ...base }] };
    // Act
    const cases = checkProposal(raw, { page: 'home', feature: 'f' });
    // Assert
    expect(cases.map((c) => c.technique)).toEqual(['boundary', undefined, undefined]);
    expect(TECHNIQUES).toEqual(['positive', 'negative', 'boundary', 'equivalence', 'state', 'error']);
  });

  it('shows which techniques cover each rule, and rules with only a happy path', () => {
    // Arrange
    const cases = checkProposal({ testCases: [
      { ...base, covers: ['R1'], technique: 'positive' },
      { ...base, covers: ['R1'], technique: 'negative' },
      { ...base, covers: ['R2'], technique: 'positive' },
    ] }, { page: 'home', feature: 'f' });
    // Act
    const cov = coverageByRule(cases, [{ id: 'R1', text: 'a' }, { id: 'R2', text: 'b' }, { id: 'R3', text: 'c' }]);
    // Assert
    expect(cov).toEqual([
      { rule: 'R1', text: 'a', techniques: ['positive', 'negative'], gap: false },
      { rule: 'R2', text: 'b', techniques: ['positive'], gap: true },
      { rule: 'R3', text: 'c', techniques: [], gap: true },
    ]);
  });
});
