import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { addKit, docPdfPath, fetchDocPdf, fileState, isComplete, KIT_FILES, kitPlan, manifestIsCurrent, onlyAdds, withAllureIgnore, withAllureReporter, withAllureWorkflow, withDocScript } from '../../src/core/kit';
import { GitHubClient, GitHubError, type FileChange } from '../../src/core/github';
import type { Project } from '../../src/core/types';
import { fakeFetch, KIT_STUBS, newState } from './fakeGitHub';

const PKG = '{\n  "name": "x",\n  "scripts": {\n    "test": "playwright test",\n    "verify": "tsc"\n  }\n}\n';
const project = { id: 'tester/Lego_QA_Forge', owner: 'tester', repo: 'Lego_QA_Forge', defaultBranch: 'main', name: 'LEGO', baseUrl: 'https://x.com' } as Project;
const root = path.resolve(__dirname, '../..');
const fixture = (f: string): string => fs.readFileSync(path.join(root, 'tests/fixtures', f), 'utf8');
const tpl = path.resolve(root, '../playwright-standard-template');
const norm = (s: string): string => s.replace(/\r\n/g, '\n');
const reader = (files: Record<string, string>) => async (p: string): Promise<string | undefined> => files[p];

describe('project kit (Phase 5)', () => {
  it('tells missing, current, outdated (shipped before) and changed (by the team) files apart', async () => {
    // Arrange
    const core = KIT_FILES.find((f) => f.path === 'scripts/qa-forge/core.ts')!;
    // Act
    const states = await Promise.all([
      fileState(core.path, undefined),
      fileState(core.path, core.content.replace(/\n/g, '\r\n')), // a Windows checkout is the same file
      fileState(core.path, fixture('kit-core-v1.ts.txt')), // the template's first core.ts
      fileState(core.path, core.content + '\n// our own helper\n'),
    ]);
    // Assert
    expect(states).toEqual(['missing', 'current', 'outdated', 'changed']);
  });

  it('adds the npm scripts without changing the rest of package.json', () => {
    // Arrange / Act
    const out = withDocScript(PKG) as string;
    // Assert
    expect(Object.keys(JSON.parse(out).scripts).sort()).toEqual(['aaa', 'doc:automation', 'report:allure', 'report:allure:pdf', 'test', 'verify']);
    expect(out.replace(/ {4}"(aaa|doc:automation|report:allure|report:allure:pdf)": "[^"]+",\n/g, '')).toBe(PKG);
    expect(withDocScript(out)).toBeNull(); // already there
    expect(withDocScript('{ broken')).toBeNull(); // never rewrites a broken file
  });

  it.skipIf(!fs.existsSync(tpl))("the Allure edits turn the template's files from before Allure into today's files", () => {
    // Arrange
    const now = (f: string): string => norm(fs.readFileSync(path.join(tpl, f), 'utf8'));
    // Act
    const config = withAllureReporter(fixture('kit-before-allure.config.txt'));
    const yml = withAllureWorkflow(fixture('kit-before-allure.yml.txt'));
    const ignore = withAllureIgnore(fixture('kit-before-allure.gitignore.txt'));
    // Assert
    expect(norm(config as string)).toBe(now('playwright.config.ts'));
    expect(norm(yml as string)).toBe(now('.github/workflows/playwright.yml'));
    expect(ignore).toContain('allure-results/\nallure-report/');
    expect([withAllureReporter(now('playwright.config.ts')), withAllureWorkflow(now('.github/workflows/playwright.yml')), withAllureIgnore(now('.gitignore'))]).toEqual([null, null, null]);
  });

  it('keeps CRLF files CRLF, and leaves an unusual file to a person', () => {
    // Arrange
    const crlf = fixture('kit-before-allure.config.txt').replace(/\r?\n/g, '\r\n');
    // Act
    const out = withAllureReporter(crlf) as string;
    // Assert
    expect(out.replace(/\r\n/g, '')).not.toContain('\n');
    expect(withAllureReporter('export default {};\n')).toBe(false);
    expect(withAllureWorkflow('on: push\n')).toBe(false);
  });

  it('plans: only new files can go straight in; outdated, changed and config edits make a pull request', async () => {
    // Arrange
    const fresh = await kitPlan(reader({ 'package.json': PKG }));
    const older = await kitPlan(reader({ ...KIT_STUBS, 'scripts/qa-forge/core.ts': fixture('kit-core-v1.ts.txt'), 'docs/automation/RULES.md': '# our rules\n', 'playwright.config.ts': fixture('kit-before-allure.config.txt') }));
    // Assert
    expect(fresh.missing).toHaveLength(KIT_FILES.length);
    expect(onlyAdds(fresh)).toBe(true);
    expect(older.upgrades.map((f) => f.path)).toEqual(['scripts/qa-forge/core.ts']);
    expect(older.changed).toEqual(['docs/automation/RULES.md']);
    expect(older.edits.map((f) => f.path)).toEqual(['playwright.config.ts']);
    expect(onlyAdds(older)).toBe(false);
  });

  it('a project with no kit gets it in one commit, then has nothing to add', async () => {
    // Arrange
    const state = newState({ 'qa-forge.project.json': '{}', 'package.json': PKG });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    // Act
    const first = await addKit(gh, project);
    const again = await addKit(gh, project);
    // Assert
    expect(first?.kind).toBe('added');
    const files = state.repos['tester/Lego_QA_Forge'].files;
    for (const f of KIT_FILES) expect(files[f.path], f.path).toBe(f.content);
    expect(JSON.parse(files['.qa-forge/kit.json']).kit).toBe(3);
    expect(JSON.parse(files['package.json']).scripts['report:allure:pdf']).toBeTruthy();
    expect(again).toBeUndefined();
  });

  it('an older project gets one pull request (once), and files the team changed are never overwritten', async () => {
    // Arrange
    const ours = '# our rules\n';
    const state = newState({ ...KIT_STUBS, 'scripts/qa-forge/core.ts': fixture('kit-core-v1.ts.txt'), 'docs/automation/RULES.md': ours, 'package.json': PKG });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const repo = state.repos['tester/Lego_QA_Forge'];
    const mainBefore = repo.commits.length;
    // Act
    const r = await addKit(gh, project);
    const again = await addKit(gh, project);
    // Assert
    expect(r?.kind).toBe('pr');
    expect(again?.kind).toBe('proposed');
    expect(state.pulls).toHaveLength(1);
    expect(state.pulls![0].body).toContain('`scripts/qa-forge/core.ts`');
    expect(state.pulls![0].body).toMatch(/Not touched: you changed these[\s\S]*docs\/automation\/RULES\.md/);
    expect(repo.commits.length).toBe(mainBefore); // main itself is untouched
    expect(repo.files['docs/automation/RULES.md']).toBe(ours);
    const branch = Object.keys(repo.branches ?? {}).find((b) => b.startsWith('qa-forge/kit-v3'));
    expect(state.pulls![0].head).toBe(branch);
    const onBranch = await gh.getTree(project.owner, project.repo, repo.branches![branch!]);
    const read = async (p: string): Promise<string> => gh.getBlobText(project.owner, project.repo, onBranch.find((t) => t.path === p)!.sha);
    expect(await read('docs/automation/RULES.md')).toBe(ours);
    expect(await read('scripts/qa-forge/core.ts')).toBe(KIT_FILES.find((f) => f.path === 'scripts/qa-forge/core.ts')!.content);
  });

  it('a protected default branch gets the kit as a pull request instead of a refused commit', async () => {
    // Arrange: main only takes changes through pull requests
    const state = newState({ 'package.json': PKG });
    class Protected extends GitHubClient {
      override commitFiles(owner: string, repo: string, branch: string, changes: FileChange[], message: string): Promise<string> {
        if (branch === 'main') return Promise.reject(new GitHubError(422, 'Changes must be made through a pull request.', 'GH_HTTP'));
        return super.commitFiles(owner, repo, branch, changes, message);
      }
    }
    const gh = new Protected(state.token, fakeFetch(state));
    // Act
    const r = await addKit(gh, project);
    // Assert
    expect(r?.kind).toBe('pr');
    expect(state.pulls).toHaveLength(1);
  });

  it('"do by hand" items open no new pull request once the project has this kit version', async () => {
    // Arrange: a plan where only a person can finish the config (the usual place was not found)
    const plan = { missing: [], upgrades: [], changed: [], edits: [], manual: ['Add the Allure reporter to playwright.config.ts'] };
    // Act
    const before = isComplete(plan, manifestIsCurrent(undefined));
    const after = isComplete(plan, manifestIsCurrent('{ "kit": 3 }'));
    // Assert
    expect(before).toBe(false); // first time: the pull request lists what to do by hand
    expect(after).toBe(true); // afterwards: nothing to open again
    expect(manifestIsCurrent('{ "kit": 2 }')).toBe(false);
  });

  it('finds and downloads the built PDF', async () => {
    // Arrange
    const state = newState({ 'docs/automation/LEGO-Web-Automation-Document.pdf': '%PDF-1.7 x' });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    // Act
    const pdf = await fetchDocPdf(gh, project);
    // Assert
    expect(docPdfPath(['a.md', 'docs/automation/LEGO-KSA-Web-Automation-Document.pdf'])).toBe('docs/automation/LEGO-KSA-Web-Automation-Document.pdf');
    expect(docPdfPath(['docs/automation/RULES.md'])).toBeUndefined();
    expect(pdf?.name).toBe('LEGO-Web-Automation-Document.pdf');
    expect(new TextDecoder().decode(pdf?.bytes)).toBe('%PDF-1.7 x');
  });

  it.skipIf(!fs.existsSync(tpl))('kit copies match the template, and the list matches kit-files.json', () => {
    // Arrange
    const list = JSON.parse(fs.readFileSync(path.join(root, 'src/kit-runtime/kit-files.json'), 'utf8')).files.map((f: { path: string }) => f.path);
    // Assert
    expect(KIT_FILES.map((f) => f.path)).toEqual(list);
    for (const f of KIT_FILES) expect(norm(f.content), f.path).toBe(norm(fs.readFileSync(path.join(tpl, f.path), 'utf8')));
  });
});
