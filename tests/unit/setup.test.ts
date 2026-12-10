import { describe, expect, it } from 'vitest';
import { capabilities, missingRequired, setupSteps, type SetupFacts } from '../../src/core/setup';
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
      '1 github req done', '2 runner req todo', '3 folder req todo', '4 tools req todo', '5 site req todo', '6 ai opt todo', '7 claude opt todo',
    ]);
    expect(steps[2].status).toBe('Needs the runner (step 2)');
    expect(missingRequired(steps).map((s) => s.n)).toEqual([2, 3, 4, 5]);
    const caps = capabilities(fresh);
    expect(caps.find((c) => c.label === 'Run in GitHub Actions')?.ok).toBe(true);
    expect(caps.find((c) => c.label === 'Run on this PC and watch')).toMatchObject({ ok: false, needs: 'runner and project folder (steps 2–3)' });
  });

  it('everything set up: all required done, every capability works', () => {
    const all: SetupFacts = { ...fresh, runner: { connected: true, version: '0.10.0', git: true, chrome: true, claude: true }, folder: { ok: true, path: 'C:\\work\\p' }, ffmpeg: true, site: { project: true, allSites: true }, ai: true };
    expect(missingRequired(setupSteps(all))).toEqual([]);
    expect(capabilities(all).every((c) => c.ok)).toBe(true);
  });

  it('a runner from an older copy (folder moved) is not counted as done', () => {
    const steps = setupSteps({ ...fresh, runner: { connected: true, version: '0.8.0', outdated: true } });
    expect(steps[1]).toMatchObject({ done: false, status: 'Runner 0.8.0 is from an older copy: register it again' });
  });

  it('missing ffmpeg is a step to do, but runs still work (without videos)', () => {
    const f = { ...fresh, runner: { connected: true, version: '0.10.0' }, folder: { ok: true }, ffmpeg: false };
    expect(setupSteps(f)[3]).toMatchObject({ done: false, status: 'Video recorder (ffmpeg) missing: tests run without videos' });
    expect(capabilities(f).find((c) => c.label === 'Run on this PC and watch')?.ok).toBe(true);
  });

  it('local-only projects need no GitHub', () => {
    const s = setupSteps({ ...fresh, github: { signedIn: false, project: false, localProject: true } })[0];
    expect(s).toMatchObject({ required: false, done: true, status: 'Local-only project (no GitHub)' });
  });

  it("explains Chrome's runner errors in plain words", () => {
    expect(explainRunnerError('Specified native messaging host not found.').kind).toBe('not-installed');
    // The folder was moved: the runner is registered for the old copy's extension id.
    expect(explainRunnerError('Access to the specified native messaging host is forbidden.')).toMatchObject({ kind: 'other-copy' });
    expect(explainRunnerError('Native host has exited.').kind).toBe('broken');
  });
});
