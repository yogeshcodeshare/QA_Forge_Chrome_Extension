import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RULES_PATH, RULES_VERSION } from '../../src/ai/plan';
import { normalise, rulesAction, sha256, SHIPPED_RULES } from '../../src/ai/rulesUpgrade';
import { saveFeature } from '../../src/ai/saveFeature';
import { checkProposal, emptyAiState } from '../../src/ai/feature';
import { GitHubClient } from '../../src/core/github';
import type { Draft } from '../../src/core/steps';
import type { Project } from '../../src/core/types';
import { fakeFetch, newState } from './fakeGitHub.ts';

const root = path.resolve(__dirname, '../..');
const SOURCE = fs.readFileSync(path.join(root, 'src/rules-runtime/qa-forge-rules.ts'), 'utf8');

// Phase 3.4
describe('rules library upgrade', () => {
  it('the shipped list knows the current version (bump + add the hash when the file changes)', async () => {
    expect(new RegExp(`^// qa-forge-rules v${RULES_VERSION}\\b`).test(SOURCE)).toBe(true);
    expect(SHIPPED_RULES[await sha256(SOURCE)]).toBe(RULES_VERSION);
  });
  it('line endings do not count as an edit', async () => {
    expect(await sha256(SOURCE.replace(/\n/g, '\r\n'))).toBe(await sha256(SOURCE));
    expect(normalise('a  \r\nb\t\r\n')).toBe('a\nb\n');
  });
  it('none → add; same or newer → none; edited old copy → pull request', async () => {
    expect(await rulesAction(undefined)).toBe('add');
    expect(await rulesAction(SOURCE)).toBe('none');
    expect(await rulesAction('// qa-forge-rules v99\n')).toBe('none');
    expect(await rulesAction('// qa-forge-rules v2\n// our own change\n')).toBe('pr');
  });
  it('an untouched older copy is upgraded in place', async () => {
    let old: string;
    try {
      const c = execSync('git log --format=%h -- src/rules-runtime/qa-forge-rules.ts', { cwd: root, encoding: 'utf8' }).trim().split('\n')[1];
      old = execSync(`git show ${c}:src/rules-runtime/qa-forge-rules.ts`, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 24 });
    } catch {
      return; // no git history here
    }
    expect(await rulesAction(old)).toBe('upgrade');
  });

  it('saving AI test cases next to an edited old copy leaves it alone and opens one upgrade pull request', async () => {
    const project: Project = { id: 'tester/Lego_QA_Forge', owner: 'tester', repo: 'Lego_QA_Forge', name: 'X', baseUrl: 'https://lego.test', defaultBranch: 'main', addedAt: 0 };
    const draft = { id: 'd1', page: 'home', feature: 'banner', startUrl: 'https://lego.test/', createdAt: 0, steps: [], mode: 'feature' } as unknown as Draft;
    const ai = { ...emptyAiState(), stage: 'proposed' as const, understanding: { summary: 's', rules: [], questions: [] } };
    const cases = checkProposal({ testCases: [{ title: 'Results show', page: 'home', feature: 'banner', steps: ['Look'], expected: 'Results', automation: 'automated', plan: [{ do: 'open', path: '/', say: 'Open' }, { do: 'visible', text: 'Results', say: 'Results show' }] }] }, { page: 'home', feature: 'banner' });
    const edited = '// qa-forge-rules v2\n// our own change\n';
    const state = newState({ [RULES_PATH]: edited, 'testcases/testcase.schema.json': '{}' });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const r = await saveFeature(gh, project, { draft: { ...draft, ai }, approved: cases, saveDoc: false, shots: {} }, 'commit');
    const repo = state.repos['tester/Lego_QA_Forge'];
    expect(repo.files[RULES_PATH]).toBe(edited);
    expect(r.rulesPrUrl).toBeTruthy();
    expect(Object.keys(repo.branches ?? {}).some((b) => b.startsWith(`qa-forge/rules-v${RULES_VERSION}`))).toBe(true);
    // a second save does not open another one
    const r2 = await saveFeature(gh, project, { draft: { ...draft, ai }, approved: cases, saveDoc: false, shots: {} }, 'commit');
    expect(r2.rulesPrUrl).toBeUndefined();
  });
});

// Phase 3.4: the copies in the template and in a project must match the extension's (normalised)
describe('copies match', () => {
  const pairs: [string, string][] = [
    ['src/rules-runtime/qa-forge-rules.ts', 'src/rules/qa-forge-rules.ts'],
    ['src/core/netGuard.ts', 'src/fixtures/production-guard.ts'],
  ];
  for (const repo of ['../playwright-standard-template', '../projects/Lego_QA_Forge']) {
    const dir = path.resolve(root, repo);
    it.skipIf(!fs.existsSync(dir))(`${path.basename(dir)} has the same shared files`, async () => {
      for (const [ours, theirs] of pairs) {
        const a = fs.readFileSync(path.join(root, ours), 'utf8');
        const b = fs.readFileSync(path.join(dir, theirs), 'utf8');
        expect(await sha256(b), `${repo}/${theirs} differs from ${ours}`).toBe(await sha256(a));
      }
    });
  }
  it('the pop-up words are the same in the template fixture and the in-page engine', async () => {
    const dir = path.resolve(root, '../playwright-standard-template/src/fixtures/popups.ts');
    if (!fs.existsSync(dir)) return;
    const tpl = fs.readFileSync(dir, 'utf8');
    const dom = fs.readFileSync(path.join(root, 'src/core/rulesDom.ts'), 'utf8');
    for (const name of ['PROMO_WORDS', 'CLOSE_WORDS']) {
      const re = new RegExp(`export const ${name} =\\s*\\n\\s*(.+);`);
      expect(re.exec(dom)?.[1], name).toBe(re.exec(tpl)?.[1]);
    }
  });
});
