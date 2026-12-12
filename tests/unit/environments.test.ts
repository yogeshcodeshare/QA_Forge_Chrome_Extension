import { describe, expect, it } from 'vitest';
import { environmentFor, environmentsOf, suiteBlocked, updateManifest, withEnvironment, withoutEnvironment } from '../../src/core/environments';
import { GitHubClient } from '../../src/core/github';
import { planRun } from '../../src/core/runs';
import { fakeFetch, newState } from './fakeGitHub';

const manifest = (environments?: unknown[]) => ({ project: { name: 'LEGO KSA', baseUrl: 'https://lego.saudiblocks.com' }, ...(environments ? { environments } : {}) }) as never;

describe('G9: environments', () => {
  it('without a list: the project website is the one environment, production', () => {
    expect(environmentsOf(manifest(), '')).toEqual([{ name: 'production', baseUrl: 'https://lego.saudiblocks.com', production: true }]);
  });

  it('reads the list; the main website is always production, whatever the file says', () => {
    const envs = environmentsOf(manifest([
      { name: 'live', baseUrl: 'https://lego.saudiblocks.com/', production: false, suites: ['sanity'] },
      { name: 'staging', baseUrl: 'https://uat.saudiblocks.com', production: false },
      { name: 'preprod', baseUrl: 'https://preprod-shop.example.com' }, // no flag, URL looks live → production
      { name: 'bad name!', baseUrl: 'https://x.com' },
      { name: 'nourl', baseUrl: 'ftp://x' },
    ]), '');
    expect(envs.map((e) => [e.name, e.production])).toEqual([['live', true], ['staging', false], ['preprod', true]]);
    // The main website comes first even when listed later.
    expect(environmentsOf(manifest([{ name: 'staging', baseUrl: 'https://uat.saudiblocks.com', production: false }, { name: 'live', baseUrl: 'https://lego.saudiblocks.com' }]), '').map((e) => e.name)).toEqual(['live', 'staging']);
    expect(envs[0]).toMatchObject({ baseUrl: 'https://lego.saudiblocks.com', suites: ['sanity'] });
    expect(environmentFor(envs, 'https://uat.saudiblocks.com/saudi-en/')?.name).toBe('staging');
  });

  it('suites allowed per environment', () => {
    const envs = environmentsOf(manifest([{ name: 'production', baseUrl: 'https://lego.saudiblocks.com', production: true, suites: ['sanity', 'smoke'] }]), '');
    expect(suiteBlocked(envs[0], 'sanity')).toBeNull();
    expect(suiteBlocked(envs[0], 'regression')).toBe('"regression" is not allowed on production. Allowed there: sanity, smoke (qa-forge.project.json → environments).');
    expect(suiteBlocked(undefined, 'regression')).toBeNull();
  });

  it('the run plan follows the environment: on staging everything runs, on production the guards apply', () => {
    const tc = (id: string, tags: string[]) => ({ id, title: id, page: 'checkout', feature: tags[0] ?? 'x', priority: 'p1', suites: ['regression'], automation: 'automated', steps: [], expected: '' }) as never;
    const cases = [tc('TC-1', []), tc('TC-2', ['payment']), tc('TC-3', ['destructive'])];
    const suites = { suites: { regression: { description: '', grep: '@regression' } } };
    // A staging URL that doesn't look like one (no "staging" in it): the environments file says it is a test site.
    expect(planRun(cases, suites, 'regression', 'https://shop2.example.com', false, false)).toMatchObject({ environment: 'test', grepInvert: '' });
    expect(planRun(cases, suites, 'regression', 'https://shop2.example.com', false, true).excluded.map((t) => t.id)).toEqual(['TC-2', 'TC-3']);
    expect(planRun(cases, suites, 'regression', 'https://shop2.example.com').environment).toBe('production'); // no file: guessed, safe default
  });

  it('add / replace / remove, validated', () => {
    const m = withEnvironment(manifest(), { name: 'staging', baseUrl: 'https://uat.saudiblocks.com/saudi-en/', production: false, suites: ['regression'] });
    expect(m.environments).toEqual([{ name: 'staging', baseUrl: 'https://uat.saudiblocks.com/saudi-en', production: false, suites: ['regression'] }]);
    expect(withEnvironment(m, { name: 'STAGING', baseUrl: 'https://uat2.saudiblocks.com', production: false }).environments).toHaveLength(1);
    expect(withoutEnvironment(m, 'staging').environments).toEqual([]);
    expect(() => withEnvironment(m, { name: 'x', baseUrl: 'uat.saudiblocks.com', production: false })).toThrow('starting with https://');
    expect(() => withEnvironment(m, { name: '', baseUrl: 'https://a.com', production: false })).toThrow('Name');
  });

  it('saves qa-forge.project.json in one commit and keeps the rest of the file', async () => {
    const state = newState({ 'qa-forge.project.json': JSON.stringify({ templateVersion: '0.1.0', project: { name: 'LEGO KSA', baseUrl: 'https://lego.saudiblocks.com' }, pages: ['home'] }) });
    const gh = new GitHubClient(state.token, fakeFetch(state));
    const p = { id: 'tester/Lego_QA_Forge', owner: 'tester', repo: 'Lego_QA_Forge', name: 'LEGO', baseUrl: '', defaultBranch: 'main', addedAt: 0 };
    await updateManifest(gh, p, (m) => withEnvironment(m, { name: 'staging', baseUrl: 'https://uat.saudiblocks.com', production: false }), 'Environment "staging"');
    const repo = state.repos['tester/Lego_QA_Forge'];
    const saved = JSON.parse(repo.files['qa-forge.project.json']);
    expect(saved).toMatchObject({ templateVersion: '0.1.0', pages: ['home'], environments: [{ name: 'staging', baseUrl: 'https://uat.saudiblocks.com', production: false }] });
    expect(repo.commits.at(-1)!.message).toBe('Environment "staging"');
  });
});
