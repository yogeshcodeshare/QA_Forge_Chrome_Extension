/**
 * GAP-12 (the team's rule): every test is laid out as Arrange / Act / Assert.
 *  - Arrange: what the test needs before the user acts (open the page, close the cookie banner, sign-in by fixture).
 *  - Act: the user's actions. A check the flow needs before it can go on (a "guard") stays here, marked.
 *  - Assert: the checks after the last action.
 * Used by both code generators (recorded and AI-planned) and by the test-case validator in project repos.
 */
export type StepPhase = 'setup' | 'action' | 'check';
export type AaaSection = 'Arrange' | 'Act' | 'Assert';

export function aaaSections(raw: StepPhase[]): { section: AaaSection; guard: boolean }[] {
  const first = raw.indexOf('action');
  // opening another page after the first action is part of what the user does
  const phases = raw.map((p, i) => (p === 'setup' && first >= 0 && i > first ? 'action' : p));
  const firstAction = first;
  const lastAction = phases.reduce((last, p, i) => (p === 'action' ? i : last), -1);
  return phases.map((p, i) => {
    if (firstAction === -1) {
      // nothing but opening pages and checks: opening the page is what the test does
      const lastSetup = phases.reduce((last, q, j) => (q === 'setup' ? j : last), -1);
      return { section: i <= lastSetup ? 'Act' : 'Assert', guard: p === 'check' && i < lastSetup };
    }
    if (i < firstAction) return { section: 'Arrange', guard: p === 'check' };
    if (i <= lastAction) return { section: 'Act', guard: p === 'check' };
    return { section: 'Assert', guard: false };
  });
}

/** The comment lines to put before step i (section headers when the section changes, guard marks). */
export function aaaComments(sections: { section: AaaSection; guard: boolean }[], i: number, indent: string, arrangeNote = ''): string[] {
  const out: string[] = [];
  const cur = sections[i];
  const prev = i ? sections[i - 1].section : null;
  if (i === 0 && cur.section !== 'Arrange') out.push(`${indent}// Arrange: ${arrangeNote || 'a fresh page from the fixtures'}`);
  if (i === 0 && cur.section === 'Assert') out.push(`${indent}// Act: none`);
  if (cur.section !== prev) out.push(`${indent}// ${cur.section}${cur.section === 'Arrange' && arrangeNote ? `: ${arrangeNote}` : ''}`);
  if (cur.guard) out.push(`${indent}// guard check: must hold before the next action`);
  return out;
}

/** The closing comment when a test has no Assert section (no check yet). */
export function aaaTail(sections: { section: AaaSection }[], indent: string): string[] {
  if (!sections.length) return [`${indent}// Arrange: a fresh page from the fixtures`, `${indent}// Act: none`, `${indent}// Assert: no check yet`];
  return sections.at(-1)!.section === 'Assert' ? [] : [`${indent}// Assert: no check recorded yet`];
}

/** True when the code has // Arrange, // Act and // Assert, in that order. */
export function hasAaa(code: string): boolean {
  const a = code.search(/\/\/ Arrange\b/);
  const b = code.search(/\/\/ Act\b/);
  const c = code.search(/\/\/ Assert\b/);
  return a >= 0 && b > a && c > b;
}
