import { describe, expect, it } from 'vitest';
import { capabilities, chosenAgent, folderProblem, missingRequired, setupSteps, type SetupFacts } from '../../src/core/setup';
import { explainRunnerError } from '../../src/sidepanel/components/localEnv';

const fresh: SetupFacts = {
  github: { signedIn: true, project: true, localProject: false },
  runner: { connected: false },
  folder: { ok: false },
  site: { project: false, allSites: false },
  ai: false,
};

describe('Setup first (plan 1A)', () => {
  it('a new QA: GitHub done, everything else listed in order with what it needs', () => {
    const steps = setupSteps(fresh);
    expect(steps.map((s) => `${s.n} ${s.id} ${s.required ? 'req' : 'opt'} ${s.done ? 'done' : 'todo'}`)).toEqual([
      '1 github req done', '2 sites opt todo', '3 runner req todo', '4 folder req todo', '5 tools req todo', '6 site req todo', '7 ai opt todo', '8 agent opt todo',
    ]);
    expect(steps[3].status).toBe('Needs the runner');
    expect(missingRequired(steps).map((s) => s.n)).toEqual([3, 4, 5, 6]);
    const caps = capabilities(fresh);
    expect(caps.find((c) => c.label === 'Run in GitHub Actions')?.ok).toBe(true);
    expect(caps.find((c) => c.label === 'Run on this PC and watch')).toMatchObject({ ok: false, needs: 'runner and project folder (steps 3–4)' });
  });

  it('everything set up: all required done, every capability works', () => {
    const all: SetupFacts = { ...fresh, sites: [{ name: 'production', baseUrl: 'https://a.example', production: true }, { name: 'qa', baseUrl: 'https://qa.a.example', production: false }], runner: { connected: true, version: '0.13.0', git: true, chrome: true, claude: true }, folder: { ok: true, path: 'C:\\work\\p' }, ffmpeg: true, site: { project: true, allSites: true }, ai: true };
    expect(missingRequired(setupSteps(all))).toEqual([]);
    expect(capabilities(all).every((c) => c.ok)).toBe(true);
  });

  it('a runner from an older copy (folder moved) is not counted as done', () => {
    const steps = setupSteps({ ...fresh, runner: { connected: true, version: '0.8.0', outdated: true } });
    expect(steps[2]).toMatchObject({ done: false, status: 'Runner 0.8.0 is from an older copy: register it again' });
  });

  it('missing ffmpeg is a step to do, but runs still work (without videos)', () => {
    const f = { ...fresh, runner: { connected: true, version: '0.13.0' }, folder: { ok: true }, ffmpeg: false };
    expect(setupSteps(f)[4]).toMatchObject({ done: false, status: 'Video recorder (ffmpeg) missing: tests run without videos' });
    expect(capabilities(f).find((c) => c.label === 'Run on this PC and watch')?.ok).toBe(true);
  });

  it('local-only projects need no GitHub', () => {
    const s = setupSteps({ ...fresh, github: { signedIn: false, project: false, localProject: true } })[0];
    expect(s).toMatchObject({ required: false, done: true, status: 'Local-only project (no GitHub)' });
  });

  it('your sites: production alone is listed with a hint; adding QA / dev completes the step', () => {
    const prod = { name: 'production', baseUrl: 'https://lego.example', production: true };
    const only = setupSteps({ ...fresh, sites: [prod] }).find((s) => s.id === 'sites')!;
    expect(only).toMatchObject({ done: false, status: 'production: add QA / dev if you have them' });
    const more = setupSteps({ ...fresh, sites: [prod, { name: 'qa', baseUrl: 'https://qa.example', production: false }, { name: 'dev', baseUrl: 'https://dev.example', production: false }] }).find((s) => s.id === 'sites')!;
    expect(more).toMatchObject({ done: true, status: 'production · qa · dev' });
    // Local-only projects have no sites step.
    expect(setupSteps({ ...fresh, github: { signedIn: false, project: false, localProject: true } }).map((s) => s.id)).not.toContain('sites');
  });

  it('AI coding agent: the pick is used when installed, otherwise whichever is installed', () => {
    const r = { connected: true, version: '0.13.0' };
    expect(chosenAgent({ ...fresh, runner: { ...r, codex: true } })).toBe('codex');
    expect(chosenAgent({ ...fresh, runner: { ...r, claude: true, codex: true } })).toBe('claude');
    expect(chosenAgent({ ...fresh, runner: { ...r, claude: true, codex: true }, agentCli: 'codex' })).toBe('codex');
    expect(chosenAgent({ ...fresh, runner: { ...r, claude: true }, agentCli: 'codex' })).toBe('claude'); // Codex not installed
    expect(chosenAgent({ ...fresh, runner: r })).toBeNull();
    const s = setupSteps({ ...fresh, runner: { ...r, claude: true, codex: true }, agentCli: 'codex' }).find((x) => x.id === 'agent')!;
    expect(s).toMatchObject({ done: true, status: 'Using Codex · Claude Code also installed' });
  });

  it("explains Chrome's runner errors in plain words", () => {
    expect(explainRunnerError('Specified native messaging host not found.').kind).toBe('not-installed');
    // The folder was moved: the runner is registered for the old copy's extension id.
    expect(explainRunnerError('Access to the specified native messaging host is forbidden.')).toMatchObject({ kind: 'other-copy' });
    expect(explainRunnerError('Native host has exited.').kind).toBe('broken');
  });
});

// A local-only project (no GitHub) has no test code: no project folder or browser tools to set up.
describe('local-only project', () => {
  const local: SetupFacts = { ...fresh, github: { signedIn: false, project: false, localProject: true } };
  it('asks for no project folder or browser tools, and the runner is optional', () => {
    const steps = setupSteps(local);
    expect(steps.map((s) => s.id)).not.toContain('folder');
    expect(steps.map((s) => s.id)).not.toContain('tools');
    expect(steps.find((s) => s.id === 'runner')?.required).toBe(false);
    expect(missingRequired(steps).map((s) => s.id)).toEqual(['site']);
    expect(missingRequired(setupSteps({ ...local, site: { project: true, allSites: true } }))).toEqual([]);
    expect(capabilities(local).find((c) => c.label === 'Run on this PC and watch')?.needs).toMatch(/GitHub project/);
  });
  it('says which folder is wanted when a folder is not a project', () => {
    const r = 'Not a QA Forge project folder (qa-forge.project.json missing). Clone the project repo and point to that folder.';
    expect(folderProblem(r, 'tester/shop-tests')).toMatch(/not a copy of tester\/shop-tests.*not a blank one.*empty one is fine/);
    expect(folderProblem(r, '')).toMatch(/local-only project has no test code/);
    expect(folderProblem('Packages are not installed in this folder yet. In that folder run: npm ci', 'a/b')).toMatch(/npm ci/);
  });
});
