import { describe, expect, it } from 'vitest';
import { environmentFor, environmentsOf, guessEnvironmentName, suiteBlocked, updateManifest, withEditedEnvironment, withEnvironment, withMainAddress, withoutEnvironment } from '../../src/core/environments';
import { GitHubClient } from '../../src/core/github';
import { planRun } from '../../src/core/runs';
import { fakeFetch, newState } from './fakeGitHub';
import type { ProjectManifest } from '../../src/core/types';

const manifest = (environments?: unknown[]) => ({ project: { name: 'LEGO KSA', baseUrl: 'https://lego.saudiblocks.com' }, ...(environments ? { environments } : {}) }) as never;

describe('G9: environments', () => {
  it('without a list: the project website is the one environment, production', () => {
    expect(environmentsOf(manifest(), '')).toEqual([{ name: 'production', baseUrl: 'https://lego.saudiblocks.com', production: true }]);
  });

  it('reads the list; the main website is always production, whatever the file says', () => {
    const envs = environmentsOf(manifest([
      { name: 'live', baseUrl: 'https://lego.saudiblocks.com/', production: false, suites: ['sanity'] },
      { name: 'staging', baseUrl: 'https://uat.saudiblocks.com', production: false },
      { name: 'preprod', baseUrl: 'https://shop2.example.com' }, // no flag, URL looks live → production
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

describe('G7: tests that start signed in', () => {
  it('tells the tester what the test account needs, per place', async () => {
    const { loginNote } = await import('../../src/core/environments');
    expect(loginNote(0, 'cloud', [])).toBe('');
    expect(loginNote(2, 'cloud', ['OTHER'])).toBe('2 tests start signed in with the test account, but the repo has no TEST_USER_EMAIL / TEST_USER_PASSWORD secret: they will be skipped. Add them in GitHub (only you see the value; QA Forge never does).');
    expect(loginNote(1, 'cloud', ['TEST_USER_EMAIL'])).toMatch(/no TEST_USER_PASSWORD secret: .* Add it in GitHub/);
    expect(loginNote(1, 'cloud', ['TEST_USER_EMAIL', 'TEST_USER_PASSWORD'])).toBe('');
    expect(loginNote(1, 'cloud', undefined)).toBe(''); // still looking
    expect(loginNote(1, 'cloud', null)).toMatch(/make sure the repo has the secrets/);
    expect(loginNote(1, 'local', null)).toMatch(/\.env on this PC/);
    expect(loginNote(3, 'tab', [])).toBe('3 tests start signed in with the test account: they run with the runner or on GitHub, not in this Chrome.');
  });

  it('a login case carries @auth, so suites and grep see it', async () => {
    const { tagsOf } = await import('../../src/core/library');
    const tc: import('../../src/core/types').TestCase = { id: 'TC-CART-001', title: 'x', page: 'cart', feature: 'cart', priority: 'p1', suites: ['regression'], automation: 'automated', steps: ['a'], expected: 'b' };
    expect(tagsOf(tc)).not.toContain('@auth');
    expect(tagsOf({ ...tc, login: true })).toContain('@auth');
  });

  it('GitHub: secret names, or null when not allowed', async () => {
    const { GitHubClient } = await import('../../src/core/github');
    const ok = new GitHubClient('t', async () => new Response(JSON.stringify({ total_count: 1, secrets: [{ name: 'TEST_USER_EMAIL' }] }), { status: 200 }));
    expect(await ok.listSecretNames('o', 'r')).toEqual(['TEST_USER_EMAIL']);
    const no = new GitHubClient('t', async () => new Response(JSON.stringify({ message: 'Resource not accessible' }), { status: 403 }));
    expect(await no.listSecretNames('o', 'r')).toBeNull();
  });
});

describe('editing sites (main address, any name, rename)', () => {
  const qaFirst = (): ProjectManifest => ({ project: { name: 'Shop', baseUrl: 'https://elegoqa.me-retail.com/saudi-en' }, environments: [{ name: 'dev', baseUrl: 'https://elegodv.me-retail.com/saudi-en', production: false }] }) as ProjectManifest;

  it('changing the main address to the live site keeps the old (QA) address as a "qa" environment', () => {
    // Arrange: the project was created with the QA address by mistake
    const m = qaFirst();
    // Act
    const next = withMainAddress(m, 'https://www.lego.com/saudi-en/');
    const envs = environmentsOf(next, '');
    // Assert
    expect(next.project.baseUrl).toBe('https://www.lego.com/saudi-en');
    expect(envs.map((e) => [e.name, e.baseUrl, e.production])).toEqual([
      ['production', 'https://www.lego.com/saudi-en', true],
      ['dev', 'https://elegodv.me-retail.com/saudi-en', false],
      ['qa', 'https://elegoqa.me-retail.com/saudi-en', false],
    ]);
  });

  it('any name works (dev1, dev2), and a renamed row replaces the old one', () => {
    // Arrange
    let m = qaFirst();
    // Act
    m = withEnvironment(m, { name: 'dev2', baseUrl: 'https://elegodv2.me-retail.com/saudi-en', production: false });
    m = withEditedEnvironment(m, 'dev', { name: 'dev1', baseUrl: 'https://elegodv.me-retail.com/saudi-en', production: false }, false);
    // Assert
    expect((m.environments ?? []).map((e) => e.name).sort()).toEqual(['dev1', 'dev2']);
  });

  it('the main row can be renamed or moved, and always keeps the safety rules', () => {
    // Arrange
    const m = qaFirst();
    // Act: name the main row "qa" (the tester treats QA as the base for now), then move it to another address
    const named = withEditedEnvironment(m, 'production', { name: 'qa', baseUrl: m.project.baseUrl, production: false }, true);
    const moved = withEditedEnvironment(m, 'production', { name: 'production', baseUrl: 'https://www.lego.com/saudi-en', production: true }, true);
    // Assert
    expect(environmentsOf(named, '')[0]).toMatchObject({ name: 'qa', production: true }); // the main site is never unguarded
    expect(moved.project.baseUrl).toBe('https://www.lego.com/saudi-en');
    expect(environmentsOf(moved, '').map((e) => e.name)).toEqual(['production', 'dev', 'qa']);
  });

  it('guesses a name from the host words, and refuses an address without https://', () => {
    // Arrange
    const urls = ['https://elegoqa.me-retail.com', 'https://uat-shop.example.com', 'https://staging.example.com', 'https://www.example.com'];
    // Act
    const names = urls.map(guessEnvironmentName);
    // Assert
    expect(names).toEqual(['qa', 'uat', 'staging', '']);
    expect(() => withMainAddress(qaFirst(), 'elegoqa.me-retail.com')).toThrow(/https:\/\//);
  });
});

