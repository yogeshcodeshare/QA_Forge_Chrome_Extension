import { describe, expect, it } from 'vitest';
import { generate } from '../../src/core/codegen';
import { findLogin, signedInDraft } from '../../src/core/login';
import type { Draft, Step } from '../../src/core/steps';
import { defaultMeta, draftToTestCase, SIGNED_IN } from '../../src/core/testcase';

const HOME = 'https://lego.saudiblocks.com/saudi-en/';
const LOGIN = 'https://lego.saudiblocks.com/saudi-en/customer/account/login/';
const ACCOUNT = 'https://lego.saudiblocks.com/saudi-en/customer/account/';
let n = 0;
const st = (p: Partial<Step>): Step => ({ id: `s${++n}`, idx: n, type: 'click', url: HOME, ts: n, ...p });
const role = (r: string, name: string) => ({ kind: 'role' as const, role: r, name, unique: true });

function recording(): Draft {
  n = 0;
  const steps: Step[] = [
    st({ type: 'navigate', url: HOME }),
    st({ type: 'click', locator: role('link', 'Sign In') }),
    st({ type: 'landed', url: LOGIN, value: 'Customer Login' }),
    st({ type: 'click', url: LOGIN, locator: role('textbox', 'Email'), intoField: true }),
    st({ type: 'fill', url: LOGIN, locator: role('textbox', 'Email'), value: 'qa.person@company.example' }),
    st({ type: 'fill', url: LOGIN, locator: { kind: 'label', name: 'Password', unique: true }, masked: true }),
    st({ type: 'click', url: LOGIN, locator: role('button', 'Sign In') }),
    st({ type: 'landed', url: ACCOUNT, value: 'My Account' }),
    st({ type: 'click', url: ACCOUNT, locator: role('link', 'My Wish List') }),
    st({ type: 'assert', url: ACCOUNT, check: 'visible', locator: role('heading', 'My Wish List') }),
  ];
  return { id: 'd1', projectId: 'o/r', page: 'account', feature: 'wishlist', title: 'Wish list', status: 'review', startUrl: HOME, steps, createdAt: Date.UTC(2026, 11, 13), updatedAt: 0 };
}

describe('G7 item 3: a recording that signs in', () => {
  it('finds the sign-in steps, the link that opened the form, and where the test continues', () => {
    const b = findLogin(recording().steps)!;
    expect([...b.removed].sort()).toEqual(['s2', 's3', 's4', 's5', 's6', 's7', 's8']);
    expect(b.resumeUrl).toBe(ACCOUNT);
  });

  it('the test starts signed in on the page after signing in; the typed e-mail is not test data', () => {
    const { draft, login } = signedInDraft(recording());
    expect(login).toBe(true);
    expect(draft.steps.map((s) => `${s.idx} ${s.type} ${s.type === 'navigate' ? s.url : s.locator?.name}`)).toEqual([`1 navigate ${ACCOUNT}`, '2 click My Wish List', '3 assert My Wish List']);
    const meta = defaultMeta(recording());
    expect(meta.testData).toEqual({});
    expect(meta.preconditions).toEqual([SIGNED_IN]);
    expect(JSON.stringify(meta)).not.toContain('qa.person');
  });

  it('the generated test: @auth, login true, no sign-in code, no password, no e-mail', () => {
    const d = recording();
    const tc = draftToTestCase(d, defaultMeta(d), 'TC-ACCOUNT-001');
    expect(tc.login).toBe(true);
    const out = generate(d, tc, 'https://lego.saudiblocks.com');
    const spec = out.files.find((f) => f.kind === 'spec')!.content;
    expect(spec).toContain("'@auth'");
    expect(spec).toContain("await page.goto('/saudi-en/customer/account/');");
    expect(spec).not.toMatch(/password|Sign In|Email/);
    expect(JSON.parse(out.files.find((f) => f.kind === 'testcase')!.content).login).toBe(true);
    expect(out.files.some((f) => f.kind === 'data')).toBe(false);
    expect(out.files.map((f) => f.content).join('\n')).not.toContain('qa.person');
  });

  it('not a sign-in: a password without a user name, or never submitted', () => {
    const d = recording();
    expect(findLogin(d.steps.filter((s) => s.id !== 's5'))).toBeNull(); // "change password" form
    expect(findLogin(d.steps.filter((s) => s.id !== 's7'))).toBeNull(); // typed but never signed in
    expect(signedInDraft({ ...d, steps: d.steps.slice(0, 2) }).login).toBe(false);
  });

  it('started on the sign-in page and pressed Enter', () => {
    n = 0;
    const steps = [
      st({ type: 'navigate', url: LOGIN }),
      st({ type: 'fill', url: LOGIN, locator: { kind: 'placeholder', name: 'Mobile number', unique: true }, value: '0500000000' }),
      st({ type: 'fill', url: LOGIN, locator: { kind: 'label', name: 'Password', unique: true }, masked: true }),
      st({ type: 'press', url: LOGIN, value: 'Enter', locator: { kind: 'label', name: 'Password', unique: true } }),
      st({ type: 'click', url: ACCOUNT, locator: role('link', 'Orders') }),
    ];
    const { draft } = signedInDraft({ ...recording(), steps, startUrl: LOGIN });
    expect(draft.steps.map((s) => s.type + ' ' + (s.type === 'navigate' ? s.url : s.locator?.name))).toEqual([`navigate ${ACCOUNT}`, 'click Orders']);
  });
});

describe('G7: the page after signing in is opened without its query', () => {
  it('drops ?code=… / ?u=…&p=… and #…', async () => {
    const { noQuery } = await import('../../src/core/login');
    expect(noQuery('https://shop.example/account?u=a%40b.c&p=secret#top')).toBe('https://shop.example/account');
    expect(noQuery('/account?code=xyz')).toBe('/account');
  });
});

describe('Saved documents hide what was typed to sign in', () => {
  it('e-mails (also %40 in addresses), passwords and tokens in addresses', async () => {
    const { redact } = await import('../../src/ai/feature');
    expect(redact('Type "qa.person@company.example" into Email')).toBe('Type "<email>" into Email');
    expect(redact('/account?u=qa.person%40company.example&password=secret-123&page=2')).toBe('/account?u=<email>&password=<hidden>&page=2');
    expect(redact('/cb?code=abc123&state=x')).toBe('/cb?code=<hidden>&state=x');
    expect(redact('/catalog?p=2')).toBe('/catalog?p=2'); // page numbers stay
  });
});

describe('Environments: a recording on dev / QA runs on any site', () => {
  it('addresses of every project site become paths; another site stays as it is, with a warning', async () => {
    const { generate } = await import('../../src/core/codegen');
    n = 0;
    const QA = 'https://elegoqa.me-retail.com';
    const steps: Step[] = [
      st({ type: 'navigate', url: `${QA}/saudi-en/` }),
      st({ type: 'click', url: `${QA}/saudi-en/`, locator: role('link', 'Technic') }),
      st({ type: 'navigate', url: 'https://other.example.com/page' }),
      st({ type: 'assert', url: `${QA}/saudi-en/technic`, check: 'visible', locator: role('heading', 'Technic') }),
    ];
    const d: Draft = { ...recording(), steps };
    const tc = draftToTestCase(d, defaultMeta(d), 'TC-HOME-050');
    const out = generate(d, tc, ['https://lego.saudiblocks.com', QA, 'https://elegodv.me-retail.com']);
    const spec = out.files.find((f) => f.kind === 'spec')!.content;
    expect(spec).toContain("await page.goto('/saudi-en/');");
    expect(spec).not.toContain('elegoqa');
    expect(spec).toContain("await page.goto('https://other.example.com/page');");
    expect(out.warnings.join('\n')).toContain('Opens other.example.com, which is not one of this project\'s sites');
    // Only production known (the old behaviour): the QA address stays and is flagged.
    const old = generate(d, tc, 'https://lego.saudiblocks.com');
    expect(old.warnings.join('\n')).toContain('Opens elegoqa.me-retail.com');
  });
});

describe('sign-in detection on any site (Phase 1.3)', () => {
  const S = 'https://shop.example.de/';
  const L1 = 'https://login.example.de/identifier';
  const L2 = 'https://login.example.de/password';
  const ACC = 'https://shop.example.de/konto';
  it('a German two-step sign-in (e-mail → Weiter → password → Anmelden) is taken out', () => {
    n = 0;
    const steps: Step[] = [
      st({ type: 'navigate', url: S }),
      st({ type: 'click', url: S, locator: role('link', 'Anmelden') }),
      st({ type: 'landed', url: L1 }),
      st({ type: 'fill', url: L1, locator: role('textbox', 'E-Mail-Adresse'), value: 'qa@firma.example' }),
      st({ type: 'click', url: L1, locator: role('button', 'Weiter') }),
      st({ type: 'landed', url: L2 }),
      st({ type: 'fill', url: L2, locator: { kind: 'label', name: 'Passwort', unique: true }, masked: true }),
      st({ type: 'click', url: L2, locator: role('button', 'Anmelden') }),
      st({ type: 'landed', url: ACC }),
      st({ type: 'click', url: ACC, locator: role('link', 'Bestellungen') }),
    ];
    const d: Draft = { ...recording(), steps };
    const { draft, login } = signedInDraft(d);
    expect(login).toBe(true);
    expect(JSON.stringify(draft.steps)).not.toContain('qa@firma.example');
    expect(draft.steps.map((s) => s.type)).toEqual(['navigate', 'click']);
    expect(draft.steps[0].url).toBe(ACC);
  });
  it('a sign-in button in any language counts when it leads to another page', () => {
    n = 0;
    const steps: Step[] = [
      st({ type: 'navigate', url: L1 }),
      st({ type: 'fill', url: L1, locator: role('textbox', 'メールアドレス'), value: 'qa@x.example' }),
      st({ type: 'fill', url: L1, locator: { kind: 'label', name: 'パスワード', unique: true }, masked: true }),
      st({ type: 'click', url: L1, locator: role('button', 'ログイン') }),
      st({ type: 'landed', url: ACC }),
    ];
    expect(findLogin(steps)).not.toBeNull();
  });
  it('a card number is not a password: no sign-in found', () => {
    n = 0;
    const steps: Step[] = [
      st({ type: 'fill', url: S, locator: role('textbox', 'Email'), value: 'qa@x.example' }),
      st({ type: 'fill', url: S, locator: role('textbox', 'Card number'), masked: true, secret: 'card' }),
      st({ type: 'click', url: S, locator: role('button', 'Continue') }),
    ];
    expect(findLogin(steps)).toBeNull();
  });
});
