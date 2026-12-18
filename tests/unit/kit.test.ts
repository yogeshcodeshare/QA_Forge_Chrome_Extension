import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { addKit, docPdfPath, fetchDocPdf, KIT_FILES, kitChanges, missingKitFiles, withDocScript } from '../../src/core/kit';
import { GitHubClient } from '../../src/core/github';
import type { Project } from '../../src/core/types';
import { fakeFetch, newState } from './fakeGitHub';

const PKG = '{\n  "name": "x",\n  "scripts": {\n    "test": "playwright test",\n    "verify": "tsc"\n  }\n}\n';
const project = { id: 'tester/Lego_QA_Forge', owner: 'tester', repo: 'Lego_QA_Forge', defaultBranch: 'main', name: 'LEGO', baseUrl: 'https://x.com' } as Project;

describe('project kit (Web Automation Document for older projects)', () => {
  it('lists the kit files a repo is missing', () => {
    expect(missingKitFiles([])).toEqual(KIT_FILES.map((f) => f.path));
    expect(missingKitFiles(KIT_FILES.map((f) => f.path))).toEqual([]);
  });

  it('adds the npm script without changing the rest of package.json', () => {
    const out = withDocScript(PKG) as string;
    expect(JSON.parse(out).scripts).toEqual({ aaa: 'tsx scripts/qa-forge/aaa.ts', 'doc:automation': 'tsx scripts/qa-forge/automation-doc.ts', test: 'playwright test', verify: 'tsc' });
    expect(out.replace(/ {4}"(aaa|doc:automation)": "[^"]+",\n/g, '')).toBe(PKG);
    expect(withDocScript(out)).toBeNull(); // already there
    expect(withDocScript('{ broken')).toBeNull(); // never rewrites a broken file
    expect(JSON.parse(withDocScript('{"scripts": {}}') as string).scripts['doc:automation']).toBeTruthy();
  });

  it('never overwrites a file the team has (e.g. their own core.ts)', () => {
    const ch = kitChanges(['scripts/qa-forge/core.ts'], PKG);
    expect(ch.map((c) => c.path)).not.toContain('scripts/qa-forge/core.ts');
    expect(ch.map((c) => c.path)).toContain('package.json');
    expect(kitChanges(KIT_FILES.map((f) => f.path), withDocScript(PKG))).toEqual([]);
  });

  it('finds the built PDF', () => {
    expect(docPdfPath(['a.md', 'docs/automation/LEGO-KSA-Web-Automation-Document.pdf'])).toBe('docs/automation/LEGO-KSA-Web-Automation-Document.pdf');
    expect(docPdfPath(['docs/automation/RULES.md'])).toBeUndefined();
  });

  it('adds the kit to a GitHub repo once, then has nothing to add', async () => {
    const state = newState({ 'qa-forge.project.json': '{}', 'package.json': PKG });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const first = await addKit(gh, project);
    expect(first?.files.sort()).toEqual([...KIT_FILES.map((f) => f.path), 'package.json'].sort());
    const files = state.repos['tester/Lego_QA_Forge'].files;
    expect(files['docs/automation/RULES.md']).toContain('Web Automation Document');
    expect(JSON.parse(files['package.json']).scripts['doc:automation']).toBeTruthy();
    expect(await addKit(gh, project)).toBeUndefined();
  });

  it('downloads the PDF bytes', async () => {
    const state = newState({ 'docs/automation/LEGO-Web-Automation-Document.pdf': '%PDF-1.7 x' });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const pdf = await fetchDocPdf(gh, project);
    expect(pdf?.name).toBe('LEGO-Web-Automation-Document.pdf');
    expect(new TextDecoder().decode(pdf?.bytes)).toBe('%PDF-1.7 x');
    expect(await fetchDocPdf(new GitHubClient(state.token, fakeFetch(newState({})) ), project)).toBeUndefined();
  });

  const root = path.resolve(__dirname, '../..');
  const tpl = path.resolve(root, '../playwright-standard-template');
  it.skipIf(!fs.existsSync(tpl))('kit copies match the template', () => {
    const norm = (s: string): string => s.replace(/\r\n/g, '\n');
    for (const f of KIT_FILES) expect(norm(f.content), f.path).toBe(norm(fs.readFileSync(path.join(tpl, f.path), 'utf8')));
  });
});
