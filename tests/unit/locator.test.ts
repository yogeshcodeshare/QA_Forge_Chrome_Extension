// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { accessibleName, buildLocators, interactiveTarget, roleOf } from '../../src/core/locator';
import { appendStep, attachNote, describeStep, needsReview, type Step } from '../../src/core/steps';

function dom(html: string): Document {
  document.body.innerHTML = html;
  return document;
}

describe('roles and names', () => {
  it('computes implicit roles and accessible names', () => {
    const d = dom(`
      <a href="/x" id="a">Shop <b>now</b></a>
      <button id="b"><img alt="Search"></button>
      <input id="c" type="search" aria-label="Enter Keyword or Item">
      <label for="d">Email</label><input id="d" type="email">
      <input id="e" type="submit" value="Sign in">`);
    expect([roleOf(d.getElementById('a')!), accessibleName(d.getElementById('a')!)]).toEqual(['link', 'Shop now']);
    expect([roleOf(d.getElementById('b')!), accessibleName(d.getElementById('b')!)]).toEqual(['button', 'Search']);
    expect([roleOf(d.getElementById('c')!), accessibleName(d.getElementById('c')!)]).toEqual(['searchbox', 'Enter Keyword or Item']);
    expect(accessibleName(d.getElementById('d')!)).toBe('Email');
    expect([roleOf(d.getElementById('e')!), accessibleName(d.getElementById('e')!)]).toEqual(['button', 'Sign in']);
  });
});

describe('buildLocators', () => {
  it('prefers a unique role+name', () => {
    const d = dom(`<a href="/sale" class="cta">Shop now</a><a href="/new">New</a>`);
    const { primary } = buildLocators(d.querySelector('.cta')!);
    expect(primary).toEqual({ kind: 'role', role: 'link', name: 'Shop now', unique: true });
  });

  it('falls back when role+name is ambiguous (two "Add to Cart" buttons)', () => {
    const d = dom(`
      <ul><li><button data-testid="add-159">Add to Cart</button></li>
          <li><button data-testid="add-759">Add to Cart</button></li></ul>`);
    const { primary, fallbacks } = buildLocators(d.querySelector('[data-testid="add-759"]')!);
    expect(primary).toEqual({ kind: 'testid', testId: 'add-759', unique: true });
    expect(fallbacks[0]).toMatchObject({ kind: 'role', name: 'Add to Cart', unique: false });
  });

  it('uses label for form fields', () => {
    const d = dom(`<label>Mobile <input name="m" type="tel"></label><input type="tel" placeholder="Other">`);
    const { primary } = buildLocators(d.querySelector('[name="m"]')!);
    expect(primary).toMatchObject({ kind: 'role', role: 'textbox', name: 'Mobile', unique: true });
  });

  it('names a control wrapped in its label without the options inside it', () => {
    const d = dom(`<label>Store <select id="s"><option>Riyadh</option><option>Makkah Mall</option></select></label>`);
    expect(buildLocators(d.getElementById('s')!).primary).toMatchObject({ kind: 'role', role: 'combobox', name: 'Store', unique: true });
  });

  it('ends with a CSS path and marks it for review', () => {
    const d = dom(`<div class="grid"><div class="card"></div><div class="card"></div></div>`);
    const { primary } = buildLocators(d.querySelectorAll('.card')[1]);
    expect(primary.kind).toBe('css');
    expect(primary.css).toContain(':nth-of-type(2)');
    expect(primary.unique).toBe(true);
    const step: Step = { id: 's', idx: 1, type: 'click', url: '', locator: primary, ts: 0 };
    expect(needsReview(step)).toBe(true);
  });

  it('ignores hidden elements when checking uniqueness', () => {
    const d = dom(`<button>Close</button><div hidden><button>Close</button></div>`);
    expect(buildLocators(d.querySelector('button')!).primary).toMatchObject({ kind: 'role', unique: true });
  });

  it('targets the interactive ancestor of an inner icon', () => {
    const d = dom(`<a href="/cart" aria-label="Cart"><svg><path id="p"></path></svg></a>`);
    expect(interactiveTarget(d.getElementById('p')!).tagName).toBe('A');
  });
});

describe('step list', () => {
  const role = (name: string) => ({ kind: 'role' as const, role: 'textbox', name, unique: true });
  const s = (p: Partial<Step>): Step => ({ id: Math.random().toString(36), idx: 0, type: 'click', url: 'https://x.test/', ts: 0, ...p });

  it('merges typing into one fill and drops the focusing click', () => {
    let steps: Step[] = [];
    steps = appendStep(steps, s({ type: 'click', locator: role('Search') }));
    steps = appendStep(steps, s({ type: 'fill', locator: role('Search'), value: 'Ga' }));
    steps = appendStep(steps, s({ type: 'fill', locator: role('Search'), value: 'Game Boy' }));
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ type: 'fill', value: 'Game Boy', idx: 1 });
    expect(describeStep(steps[0])).toBe('Type "Game Boy" into textbox "Search"');
  });

  it('skips a navigation to the same URL and never shows passwords', () => {
    let steps: Step[] = [s({ type: 'navigate', url: 'https://x.test/a' })];
    steps = appendStep(steps, s({ type: 'navigate', url: 'https://x.test/a#top' }));
    expect(steps).toHaveLength(1);
    expect(describeStep(s({ type: 'fill', masked: true, locator: role('Password') }))).toBe('Type the password into textbox "Password"');
  });

  it('attaches voice notes to the latest step', () => {
    let steps: Step[] = [s({ type: 'click', locator: role('Shop now') })];
    steps = attachNote(steps, 'should open offers');
    steps = attachNote(steps, 'page');
    expect(steps[0].note).toBe('should open offers page');
    expect(attachNote([], 'start')[0]).toMatchObject({ type: 'note', note: 'start' });
  });
});
