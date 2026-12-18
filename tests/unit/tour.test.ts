import { describe, expect, it } from 'vitest';
import type { Draft, Locator, Step } from '../../src/core/steps';
import { buildTour, TOUR_AREAS, tourAreaOf, tourFeature, tourProgress } from '../../src/core/tour';

const loc = (name: string, role = 'button'): Locator => ({ kind: 'role', role, name, unique: true });
let n = 0;
const step = (type: Step['type'], extra: Partial<Step> = {}): Step => ({ id: `s${++n}`, idx: n, type, url: 'https://shop.example.com/', ts: n, ...extra });
const draft = (area: string, steps: Step[], extra: Partial<Draft> = {}): Draft => ({
  id: `d-${area}-${++n}`, projectId: 'p', page: area, feature: tourFeature(area), title: area, status: 'review', startUrl: 'https://shop.example.com/', steps, createdAt: n, updatedAt: n, mode: 'feature', ...extra,
});
const search = loc('Search', 'combobox');

describe('site tour (Phase 6)', () => {
  it('knows each area by its feature, and only finished recordings count (the latest one)', () => {
    // Arrange
    const older = draft('home', [step('click', { locator: loc('Old') })], { updatedAt: 1 });
    const newer = draft('home', [step('click', { locator: loc('New') })], { updatedAt: 9 });
    const live = draft('cart', [step('click', { locator: loc('Cart') })], { status: 'recording' });
    const other = { ...draft('x', [step('click', { locator: loc('X') })]), feature: 'banner' };
    // Act
    const p = tourProgress([newer, older, live, other]);
    // Assert
    expect(tourAreaOf(newer)).toBe('home');
    expect([...p.keys()]).toEqual(['home']);
    expect(p.get('home')).toBe(newer);
    expect(TOUR_AREAS.find((a) => a.id === 'checkout')!.hint).toMatch(/never place an order/);
  });

  it('builds a page object per area, a shared component, the site profile and planner prompts', () => {
    // Arrange
    const home = draft('home', [step('navigate'), step('fill', { locator: search, value: 'lego' }), step('click', { locator: loc('Shop now', 'link'), fallbacks: [{ kind: 'testid', testId: 'hero-cta', unique: true }] }), step('note', { note: 'the banner must open a category' })]);
    const product = draft('product', [step('fill', { locator: search, value: 'car' }), step('click', { locator: loc('Add to cart') })], { startUrl: 'https://shop.example.com/en/p/123?x=1' });
    // Act
    const { files } = buildTour([home, product], ['https://shop.example.com/en/']);
    const file = (p: string): string => files.find((f) => f.path === p)!.content;
    // Assert
    expect(files.map((f) => f.path).sort()).toEqual(['.claude/prompts/tour-home.md', '.claude/prompts/tour-product.md', '.qa-forge/tour.json', 'src/components/TourShared.ts', 'src/pages/tour/TourHomePage.ts', 'src/pages/tour/TourProductPage.ts']);
    const homePo = file('src/pages/tour/TourHomePage.ts');
    expect(homePo).toContain('export class TourHomePage extends BasePage');
    expect(homePo).toContain(".or(page.locator('[data-testid=\"hero-cta\"]"); // recorded backup kept
    expect(homePo).not.toContain('Search'); // shared: lives in the component
    expect(homePo).toContain('this.shared = new TourShared(page);');
    expect(file('src/pages/tour/TourProductPage.ts')).toContain("readonly path = '/p/123?x=1';");
    expect(file('src/components/TourShared.ts')).toMatch(/Search \(in: home, product\)/);
    const profile = JSON.parse(file('.qa-forge/tour.json'));
    expect(Object.keys(profile.areas)).toEqual(['home', 'product']);
    expect(profile.shared).toEqual(['Search']);
    expect(file('.claude/prompts/tour-home.md')).toMatch(/positive scenarios only[\s\S]*Arrange \/ Act \/ Assert[\s\S]*note: the banner must open a category/);
  });

  it('never puts a secret field into a page object, and gives repeated names their own property', () => {
    // Arrange
    const login = draft('login', [step('fill', { locator: loc('Password', 'textbox'), masked: true }), step('click', { locator: loc('Go') }), step('click', { locator: { ...loc('Go'), role: 'link' } })]);
    // Act
    const po = buildTour([login], ['https://shop.example.com']).files.find((f) => f.kind === 'page')!.content;
    // Assert
    expect(po).not.toMatch(/Password/);
    expect(po).toContain('goButton');
    expect(po).toContain('goLink');
  });

  it('never gives an element a name the class already has, or the same name twice (the file must compile)', () => {
    // Arrange: elements whose names would clash with BasePage ("page", "log"), the class ("path") or each other
    const tid = (t: string): Locator => ({ kind: 'testid', testId: t, unique: true });
    const home = draft('home', ['search', 'search2', 'page', 'path', 'log', 'open'].map((t) => step('click', { locator: tid(t) })));
    home.steps.splice(1, 0, step('click', { locator: { kind: 'testid', testId: 'search', unique: false, nth: 1 } as Locator }));
    // Act
    const { files } = buildTour([home], ['https://shop.example.com/']);
    const po = files.find((f) => f.path === 'src/pages/tour/TourHomePage.ts')!.content;
    // Assert
    const names = [...po.matchAll(/^\s+readonly (\w+)/gm)].map((m) => m[1]);
    expect(new Set(names).size).toBe(names.length);
    for (const taken of ['page', 'log', 'open']) expect(names).not.toContain(taken);
    expect(names.filter((x) => x === 'path')).toHaveLength(1); // only the class's own path
  });

  it("does not count a tester's own feature that only starts with tour- as a tour area", () => {
    // Arrange
    const booking = { ...draft('home', [step('click', { locator: loc('Book') })]), feature: 'tour-booking' };
    // Act
    const p = tourProgress([booking]);
    // Assert
    expect(tourAreaOf(booking)).toBeUndefined();
    expect(p.size).toBe(0);
  });
});
