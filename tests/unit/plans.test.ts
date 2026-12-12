import { readFileSync } from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { GitHubClient } from '../../src/core/github';
import { agentPrTitle, healBranch, healPrBody } from '../../src/core/healPr';
import { fromBase64, itemTarget, loadRepoPlans, parsePlan, topicProblem } from '../../src/core/plans';
import { fakeFetch, newState } from './fakeGitHub';

// The LEGO project's real plan, written by the planner and approved by the tester.
const md = readFileSync(path.resolve(__dirname, '../fixtures/search.plan.md'), 'utf8');

describe('G14: plans from the Playwright planner', () => {
  it('reads the scenarios of a real plan', () => {
    const p = parsePlan('specs/search.plan.md', md, 'github');
    expect(p.title).toBe('search test plan');
    expect(p.items.length).toBe(9);
    expect(p.items[0]).toEqual({ num: '1.1', title: 'TC-HOME-007 Verify Search Icon and Input Box Appearance', id: 'TC-HOME-007' });
    expect(itemTarget(p, p.items[2])).toBe('specs/search.plan.md 1.3');
  });

  it('plans without ids, "### 2.1." headings', () => {
    expect(parsePlan('specs/cart.plan.md', '### 2.1. Add to cart\n#### 2.2 Remove', 'local').items).toEqual([{ num: '2.1', title: 'Add to cart' }, { num: '2.2', title: 'Remove' }]);
    expect(parsePlan('specs/cart.plan.md', 'no headings', 'local').title).toBe('cart');
  });

  it('what to plan: plain words or a page address only', () => {
    expect(topicProblem('the search on https://lego.saudiblocks.com/saudi-en/')).toBeNull();
    expect(topicProblem('ab')).toMatch(/^Say what to plan/);
    expect(topicProblem('search?q=1&x=2')).toMatch(/no \? & =/);
    expect(topicProblem('"; rm -rf /')).toMatch(/no \? & =/);
  });

  it('lists the plans in specs/ on GitHub', async () => {
    const state = newState({ 'specs/search.plan.md': md, 'specs/README.md': '# x', 'specs/old/x.plan.md': '# nested' });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const plans = await loadRepoPlans(gh, { id: 'tester/Lego_QA_Forge', owner: 'tester', repo: 'Lego_QA_Forge', name: 'L', baseUrl: '', defaultBranch: 'main', addedAt: 0 });
    expect(plans.map((p) => [p.path, p.items.length, p.from])).toEqual([['specs/search.plan.md', 9, 'github']]);
  });

  it('pull requests say which agent and what it was asked', () => {
    const now = new Date(2026, 11, 13, 9, 8, 7);
    expect(healBranch(now, 'plan')).toBe('qa-forge/plan-20261213-090807');
    expect(healBranch(now, 'generate')).toBe('qa-forge/tests-20261213-090807');
    expect(agentPrTitle({ kind: 'plan', target: 'the cart', failedTitles: [] })).toBe('Test plan: the cart');
    expect(agentPrTitle({ kind: 'generate', target: 'specs/search.plan.md 1.3', failedTitles: [] })).toBe('Tests for specs/search.plan.md 1.3');
    expect(agentPrTitle({ failedTitles: ['TC-HOME-001 x'] })).toBe('Heal: TC-HOME-001');
    const body = healPrBody({ kind: 'generate', target: 'specs/search.plan.md 1.3', failedTitles: [], summary: 'Wrote tc-home-009.spec.ts', changes: { base: 'abc', branch: 'main', files: [], skipped: [] } }, ['tests/home/tc-home-009.spec.ts'], [], false);
    expect(body).toContain('**Playwright generator**');
    expect(body).toContain('`specs/search.plan.md 1.3`');
    expect(body).toContain('### What the generator says');
  });

  it('decodes the runner file content (UTF-8)', () => {
    expect(fromBase64(Buffer.from('# خطة البحث ✓').toString('base64'))).toBe('# خطة البحث ✓');
  });
});
