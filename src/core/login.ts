/**
 * G7 (item 3): a recording that signs in. The sign-in steps (user name / e-mail, password, the sign-in
 * button, and the click that opened the sign-in form) are taken out; the test gets the `@auth` tag
 * (`"login": true`) so it starts signed in with the project's test account, and goes straight to the
 * page the tester was on after signing in. The typed e-mail is never saved as test data.
 */
import type { Draft, Step } from './steps';

// Phase 1.3: the same words as the template's LoginPage (English, Arabic, French, Spanish, Portuguese, German, Hindi)
const USER = /e-?mail|user ?name|user ?id|login|phone|mobile|customer|البريد|الجوال|اسم المستخدم|courriel|identifiant|correo|usuario|benutzer|telefone|ईमेल|मोबाइल/i;
const SUBMIT = /^\s*(sign ?in|log ?in|login|continue|submit|next|verify|تسجيل الدخول|دخول|متابعة|التالي|se connecter|connexion|continuer|suivant|iniciar sesión|entrar|continuar|siguiente|próximo|anmelden|weiter|लॉग इन|जारी रखें|आगे)\s*$/i;
const OPENER = /sign ?in|log ?in|login|my account|account|sign ?up \/ sign ?in|تسجيل الدخول|حسابي|se connecter|mon compte|iniciar sesión|mi cuenta|entrar|minha conta|anmelden|mein konto|लॉग इन|मेरा खाता/i;
/** Same site (two-step sign-in pages and sign-in sub-domains such as login.shop.com / shop.com count). */
const siteOf = (u: string): string => {
  try {
    return new URL(u).hostname.split('.').slice(-2).join('.');
  } catch {
    return u;
  }
};
const sameSite = (a: string, b: string): boolean => siteOf(a) === siteOf(b);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SKIP: Step['type'][] = ['note', 'shot'];

/** The page after signing in, without "?…" / "#…": sign-in redirects carry codes, tokens or even the typed values there. */
export function noQuery(url: string): string {
  try {
    const u = new URL(url);
    return u.origin + u.pathname;
  } catch {
    return url.replace(/[?#].*$/, '');
  }
}

const nameOf = (s: Step): string => s.locator?.name ?? s.locator?.text ?? s.locator?.testId ?? '';

export interface LoginBlock {
  /** Steps taken out of the test. */
  removed: Set<string>;
  /** Where the test continues (the page after signing in). */
  resumeUrl: string;
}

export function findLogin(steps: Step[]): LoginBlock | null {
  const pi = steps.findIndex((s) => s.type === 'fill' && s.masked && !s.secret); // a password, not a card / code
  if (pi < 0) return null;
  const pw = steps[pi];
  const removed = new Set<string>([pw.id]);
  // The user field: a typed value shortly before the password, on the same site (Phase 1.3: two-step sign-in
  // pages, "e-mail → Continue → password", have a different address for each step).
  let ui = -1;
  for (let i = pi - 1; i >= Math.max(0, pi - 8); i--) {
    const s = steps[i];
    if (s.type === 'fill' && !s.masked && sameSite(s.url, pw.url) && (USER.test(nameOf(s)) || EMAIL.test(s.value ?? ''))) {
      ui = i;
      break;
    }
  }
  if (ui < 0) return null; // a password without a user name (e.g. "change password"): not a sign-in
  removed.add(steps[ui].id);
  // Clicks into the sign-in fields (before and between them).
  const intoField = (s: Step): boolean => s.type === 'click' && sameSite(s.url, pw.url) && (!!s.intoField || s.locator?.role === 'textbox' || /password/i.test(nameOf(s)));
  // between the two: clicks into the fields, the first step's "Continue" (or Enter) and where it landed
  const between = (s: Step): boolean => intoField(s) || s.type === 'landed' || (s.type === 'press' && (s.value ?? 'Enter') === 'Enter') || (s.type === 'click' && (SUBMIT.test(nameOf(s)) || s.locator?.role === 'button'));
  for (let i = ui; i <= pi; i++) if (between(steps[i])) removed.add(steps[i].id);
  let start = ui;
  while (start > 0 && (intoField(steps[start - 1]) || SKIP.includes(steps[start - 1].type))) {
    if (intoField(steps[start - 1])) removed.add(steps[start - 1].id);
    start--;
  }
  // The sign-in button (or Enter), within 3 steps after the password.
  let end = pi;
  for (let i = pi + 1; i < Math.min(steps.length, pi + 4); i++) {
    const s = steps[i];
    if (SKIP.includes(s.type)) continue;
    // a known word, or any button that takes the tester to another page (a sign-in button in any language)
    const leaves = steps.slice(i + 1, i + 3).some((x) => x.type === 'landed' && x.url !== pw.url);
    if ((s.type === 'click' && (SUBMIT.test(nameOf(s)) || (s.locator?.role === 'button' && leaves))) || (s.type === 'press' && (s.value ?? 'Enter') === 'Enter')) {
      removed.add(s.id);
      end = i;
      break;
    }
    if (s.type !== 'click' || !s.intoField) break;
  }
  if (end === pi) return null; // never submitted
  // "Landed on My Account" after signing in: the test goes there directly instead.
  let resumeUrl = '';
  for (let i = end + 1; i < steps.length; i++) {
    const s = steps[i];
    if (s.type === 'landed') {
      removed.add(s.id);
      resumeUrl ||= s.url;
      continue;
    }
    if (SKIP.includes(s.type)) continue;
    resumeUrl ||= s.url;
    break;
  }
  // The click that opened the sign-in form (on another page, or a header link), and where it landed.
  for (let i = start - 1; i >= 0; i--) {
    const s = steps[i];
    if (removed.has(s.id) || SKIP.includes(s.type)) continue;
    if (s.type === 'landed' && (s.url === pw.url || s.url === steps[ui].url)) {
      removed.add(s.id);
      continue;
    }
    if (s.type === 'click' && OPENER.test(nameOf(s))) removed.add(s.id);
    if (s.type === 'navigate' && (s.url === pw.url || s.url === steps[ui].url)) removed.add(s.id); // started on the sign-in page itself
    break;
  }
  return { removed, resumeUrl: noQuery(resumeUrl || steps[end].url) };
}

/**
 * The draft as the test sees it: without the sign-in steps, with a "go to" the page after signing in.
 * `login` is true when sign-in steps were found.
 */
export function signedInDraft(d: Draft): { draft: Draft; login: boolean } {
  const block = findLogin(d.steps);
  if (!block) return { draft: d, login: false };
  const steps: Step[] = [];
  let placed = false;
  for (const s of d.steps) {
    if (block.removed.has(s.id)) {
      if (!placed) {
        steps.push({ id: `${s.id}-signed-in`, idx: 0, type: 'navigate', url: block.resumeUrl, ts: s.ts });
        placed = true;
      }
      continue;
    }
    steps.push(s);
  }
  // Two "go to"s in a row (start page, then the page after signing in): keep the second.
  const out = steps.filter((s, i) => !(s.type === 'navigate' && steps[i + 1]?.type === 'navigate' && i + 1 < steps.length && steps[i + 1].id.endsWith('-signed-in')));
  return { draft: { ...d, steps: out.map((s, i) => ({ ...s, idx: i + 1 })) }, login: true };
}
