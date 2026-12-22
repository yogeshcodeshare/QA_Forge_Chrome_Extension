import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { checkPlan, generateSpec } from '../../src/ai/plan';

/** Type-check a small program the way the project's `tsc --noEmit` (strict, resolveJsonModule) does. */
function typeErrors(files: Record<string, string>): string[] {
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, resolveJsonModule: true, esModuleInterop: true, skipLibCheck: true, types: [] };
  const host = ts.createCompilerHost(options);
  const read = host.readFile.bind(host);
  const exists = host.fileExists.bind(host);
  host.readFile = (f) => files[f.replace(/\\/g, '/')] ?? read(f);
  host.fileExists = (f) => f.replace(/\\/g, '/') in files || exists(f);
  host.getSourceFile = ((orig) => (f, lang) => (files[f] !== undefined ? ts.createSourceFile(f, files[f], lang) : orig(f, lang)))(host.getSourceFile.bind(host));
  const program = ts.createProgram(['/p/spec.ts'], options, host);
  return ts.getPreEmitDiagnostics(program).filter((d) => d.file?.fileName.startsWith('/p/')).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

describe('generated specs read test data from data.json', () => {
  it('type-check when data.json also holds a "$comment" text (as the template ships it)', () => {
    // Arrange: the generated data line, and a data.json like a new project's
    const p = checkPlan([{ do: 'open', path: '/', say: 'Open' }, { do: 'fill', field: 'Search', value: '{{keyword}}', say: 'Type the keyword' }]).plan;
    const code = generateSpec({ id: 'TC-SEARCH-009', title: 'T', page: 'search', feature: 'search', priority: 'p1', suites: ['smoke'], section: 'S', scenarioNo: '1.1', plan: p, testData: { keyword: 'Game Boy' } });
    const line = code.split('\n').find((l) => l.includes('const d = '))!.trim();
    // an object literal gets the same type TypeScript gives an imported JSON file
    const json = JSON.stringify({ $comment: 'Project test data. Never put passwords here.', ai: { 'TC-SEARCH-009': { keyword: 'Game Boy' } } });
    const program = (dataLine: string) => `const data = ${json};\nexport function read(): string {\n  ${dataLine}\n  return d.keyword;\n}\n`;
    const oldLine = 'const d = (data as Record<string, Record<string, Record<string, string>>>).ai["TC-SEARCH-009"];';
    // Act
    const errors = typeErrors({ '/p/spec.ts': program(line) });
    const oldErrors = typeErrors({ '/p/spec.ts': program(oldLine) });
    // Assert: the new line compiles; the old one fails exactly like the pull request check did
    expect(errors).toEqual([]);
    expect(oldErrors.join(' ')).toContain('may be a mistake because neither type sufficiently overlaps');
  });
});
