// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ruleCategoryContainsProduct, words } from '../../src/core/rulesDom';

// Phase 2.2: product and banner words in any language
describe('words in any language', () => {
  it('keeps accented, Cyrillic, Hindi and Arabic words; accents are ignored', () => {
    expect(words('Café Crème')).toEqual(['cafe', 'creme']);
    expect(words('Größe wählen')).toEqual(['grosse', 'wahlen'].map((w) => (w === 'grosse' ? 'große'.normalize('NFD').replace(/\p{M}+/gu, '') : w)));
    expect(words('Детский конструктор')).toEqual(['детскии', 'конструктор']);
    expect(words('बच्चों के खिलौने').length).toBeGreaterThan(0);
    expect(words('ألعاب الأطفال').length).toBe(2);
  });
  it('Chinese / Japanese are compared in pairs of characters', () => {
    expect(words('乐高积木')).toEqual(['乐高', '高积', '积木']);
  });
  it('a listing check never passes just because the name has no comparable words', () => {
    document.body.innerHTML = '<main><div class="product-item"><a class="product-item-link" href="/p/1">Детский конструктор</a></div></main>';
    for (const el of document.querySelectorAll('*')) (el as HTMLElement).getBoundingClientRect = () => ({ width: 100, height: 20, top: 0, left: 0, right: 100, bottom: 20, x: 0, y: 0, toJSON: () => ({}) });
    Object.defineProperty(HTMLElement.prototype, 'innerText', { get() { return this.textContent; }, configurable: true });
    expect(ruleCategoryContainsProduct(document, 'Детский конструктор').ok).toBe(true);
    expect(ruleCategoryContainsProduct(document, 'Игрушечный поезд').ok).toBe(false);
    expect(ruleCategoryContainsProduct(document, '乐高积木').ok).toBe(false);
  });
});
