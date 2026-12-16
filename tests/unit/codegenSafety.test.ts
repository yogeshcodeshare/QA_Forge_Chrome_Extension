import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { checkPlan, generateSpec } from '../../src/ai/plan';
import { generate } from '../../src/core/codegen';
import type { Draft, Locator, Step } from '../../src/core/steps';
import { draftToTestCase } from '../../src/core/testcase';

// Phase 0.7: page text and AI output can hold CR, LINE SEPARATOR or PARAGRAPH SEPARATOR (each ends a line in
// JavaScript). A name must never end a comment or a string and become code in a generated test.
const EVIL = ['\r', ' ', ' ', '\n'].map((t) => `Shop${t}globalThis.PWNED();//`);

/** Fails if the code does not compile, or if PWNED() is called anywhere (outside string literals). */
function assertSafe(code: string, name: string): void {
  const out = ts.transpileModule(code, { reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
  expect(out.diagnostics?.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')) ?? [], `${name}: compiles`).toEqual([]);
  const sf = ts.createSourceFile('x.ts', code, ts.ScriptTarget.ES2022, true);
  let called = false;
  const walk = (n: ts.Node): void => {
    const callee = ts.isCallExpression(n) ? n.expression : null;
    if (callee && ((ts.isIdentifier(callee) && callee.text === 'PWNED') || (ts.isPropertyAccessExpression(callee) && callee.name.text === 'PWNED'))) called = true;
    ts.forEachChild(n, walk);
  };
  walk(sf);
  expect(called, `${name}: no injected call`).toBe(false);
}

describe('generated code is safe from hostile page text', () => {
  it('plan specs (AI-written step texts, titles, known bugs)', () => {
    for (const [i, evil] of EVIL.entries()) {
      const { plan } = checkPlan([
        { do: 'open', path: '/', say: evil },
        { do: 'click', text: evil, say: evil },
        { do: 'visible', text: evil, say: 'Visible' },
      ]);
      const code = generateSpec({ id: 'TC-HOME-GEN-001', title: evil, page: 'home', feature: 'gen', priority: 'p1', suites: ['regression'], section: evil, scenarioNo: '1.1', plan, knownBug: evil });
      assertSafe(code, `plan #${i}`);
    }
  });

  it('recordings (names, notes, test ids, icon names, nearby text)', () => {
    for (const [i, evil] of EVIL.entries()) {
      let n = 0;
      const st = (p: Partial<Step>): Step => ({ id: `s${++n}`, idx: n, type: 'click', url: 'https://shop.com/', ts: n, ...p });
      const loc = (p: Partial<Locator>): Locator => ({ kind: 'role', role: 'button', name: evil, unique: true, ...p });
      const draft: Draft = {
        id: 'd', projectId: 'o/r', page: 'home', feature: 'gen', title: evil, status: 'review', startUrl: 'https://shop.com/', createdAt: 0, updatedAt: 0,
        steps: [
          st({ type: 'navigate' }),
          st({ locator: loc({}), note: evil }),
          st({ locator: loc({ icons: true }) }),
          st({ locator: loc({ kind: 'testid', testId: `a"]${evil}` }) }),
          st({ locator: loc({ kind: 'text', text: evil, unique: false, within: evil, withinAlt: true }) }),
          st({ type: 'fill', locator: loc({ kind: 'placeholder', name: evil, role: undefined }), value: evil }),
          st({ type: 'assert', check: 'containsText', locator: loc({ role: 'heading' }), value: evil }),
        ],
      };
      const tc = draftToTestCase(draft, { title: evil, page: 'home', feature: 'gen', priority: 'p1', suites: ['regression'], expected: evil, preconditions: [] }, 'TC-HOME-GEN-001');
      for (const f of generate(draft, tc, 'https://shop.com').files.filter((x) => x.path.endsWith('.ts'))) assertSafe(f.content, `recording #${i} ${f.path}`);
    }
  });
});
