import { describe, expect, it } from 'vitest';
import { appendSpoken } from '../../src/sidepanel/components/VoiceTextarea';

describe('speaking into an answer box', () => {
  it('adds what was said after what is typed, with a capital only where a sentence starts', () => {
    // Arrange
    const cases: [string, string][] = [['', 'the sale price is correct'], ['Desktop only', 'and tablet later'], ['It is a bug.', 'the product page is right'], ['Yes ', 'both open vehicles'], ['Typed', '   ']];
    // Act
    const out = cases.map(([typed, said]) => appendSpoken(typed, said));
    // Assert
    expect(out).toEqual(['The sale price is correct', 'Desktop only and tablet later', 'It is a bug. The product page is right', 'Yes both open vehicles', 'Typed']);
  });
});
