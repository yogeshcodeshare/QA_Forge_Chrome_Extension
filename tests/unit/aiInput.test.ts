import { describe, expect, it } from 'vitest';
import { featureImages, maxImages } from '../../src/ai/feature';
import { attachNote, type Step } from '../../src/core/steps';

const step = (idx: number, ts: number, extra: Partial<Step> = {}): Step => ({ id: `s${idx}`, idx, type: 'click', url: 'https://shop.test/', ts, ...extra });

describe('screenshots sent to the AI', () => {
  it('spreads them across the pages of a long tour instead of sending the first few', () => {
    // Arrange: 10 home-page shots, then one each on 4 other pages, then 6 more home shots
    const at = (path: string, n: number) => Array.from({ length: n }, (_, k) => ({ url: `https://shop.test${path}`, dataUrl: `${path}#${k}` }));
    const shots = [...at('/', 10), ...at('/themes/architecture', 1), ...at('/product/416', 1), ...at('/wishlist', 1), ...at('/contact', 1), ...at('/', 6)];
    // Act
    const picked = featureImages(shots, 6);
    // Assert: every page is shown once, in step order, and the 6th picture is another home shot
    expect(picked).toHaveLength(6);
    for (const p of ['/#0', '/themes/architecture#0', '/product/416#0', '/wishlist#0', '/contact#0']) expect(picked).toContain(p);
    expect(picked.indexOf('/#0')).toBe(0);
    expect(picked.indexOf('/contact#0')).toBeGreaterThan(picked.indexOf('/wishlist#0'));
  });

  it('spaces the pages evenly when there are more pages than allowed, and sends all when few', () => {
    // Arrange
    const pages = Array.from({ length: 30 }, (_, k) => ({ url: `https://shop.test/p${k}`, dataUrl: `p${k}` }));
    // Act
    const many = featureImages(pages, 6);
    const few = featureImages(pages.slice(0, 3), 6);
    // Assert
    expect(many).toEqual(['p0', 'p6', 'p12', 'p17', 'p23', 'p29']);
    expect(few).toEqual(['p0', 'p1', 'p2']);
  });

  it('allows 16 screenshots with Claude Code / Codex on this PC and 6 with an online AI', () => {
    // Arrange
    const local = true;
    // Act
    const counts = [maxImages(local), maxImages(!local)];
    // Assert
    expect(counts).toEqual([16, 6]);
  });
});

describe('spoken notes land on the step that was on screen when the tester started speaking', () => {
  it('attaches to the earlier step when the words were written out after the next click', () => {
    // Arrange: step 9 at t=1000 (lands on a category page), step 10 at t=5000 (click logo)
    const steps = [step(8, 0), step(9, 1000, { type: 'landed' }), step(10, 5000)];
    // Act: speaking started at t=2000, the text arrived after the click
    const out = attachNote(steps, 'it lands on the category page', 6000, 2000);
    // Assert
    expect(out.find((s) => s.idx === 9)?.note).toBe('it lands on the category page');
    expect(out.find((s) => s.idx === 10)?.note).toBeUndefined();
  });

  it('keeps typed notes (no start time) on the latest step, and a note before any step on the first', () => {
    // Arrange
    const steps = [step(1, 1000), step(2, 2000)];
    // Act
    const typed = attachNote(steps, 'typed note');
    const early = attachNote(steps, 'said before the first step', 3000, 500);
    // Assert
    expect(typed[1].note).toBe('typed note');
    expect(early[0].note).toBe('said before the first step');
  });
});
