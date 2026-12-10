/**
 * Setup first (plan item 1A): what a tester must set up before recording or running, in order,
 * and what already works. Pure: the panel gathers the facts, this decides the steps.
 */

export interface SetupFacts {
  /** GitHub sign-in and the chosen project (local-only projects need no GitHub). */
  github: { signedIn: boolean; project: boolean; localProject: boolean };
  runner: { connected: boolean; version?: string; outdated?: boolean; git?: boolean; chrome?: boolean; claude?: boolean };
  folder: { ok: boolean; path?: string };
  /** Playwright's video recorder for this project (undefined: not known yet, e.g. no folder). */
  ffmpeg?: boolean;
  site: { project: boolean; allSites: boolean };
  ai: boolean;
}

export type StepId = 'github' | 'runner' | 'folder' | 'tools' | 'site' | 'ai' | 'claude';

export interface SetupStep {
  id: StepId;
  n: number;
  title: string;
  required: boolean;
  done: boolean;
  /** Short status line ("Runner 0.10.0 · Git ✓"), or what is missing. */
  status: string;
  /** Why this step is needed, in one line. */
  why: string;
}

export function setupSteps(f: SetupFacts): SetupStep[] {
  const gh = f.github.localProject || (f.github.signedIn && f.github.project);
  const runnerOk = f.runner.connected && !f.runner.outdated;
  return [
    {
      id: 'github', n: 1, title: 'GitHub and project', required: !f.github.localProject, done: gh,
      status: f.github.localProject ? 'Local-only project (no GitHub)' : !f.github.signedIn ? 'Not connected' : !f.github.project ? 'Connected; choose a project repo' : 'Connected · project chosen',
      why: 'Test cases, code and run results live in the project repo.',
    },
    {
      id: 'runner', n: 2, title: 'QA Forge Runner on this PC', required: true, done: runnerOk,
      status: !f.runner.connected ? 'Not installed or not reachable' : f.runner.outdated ? `Runner ${f.runner.version} is from an older copy: register it again` : `Runner ${f.runner.version}${f.runner.git === false ? ' · Git missing (needed to set up the project)' : ''}`,
      why: 'Runs tests on this PC (you can watch), sets up the project folder, and runs the healer.',
    },
    {
      id: 'folder', n: 3, title: 'Project folder on this PC', required: true, done: f.folder.ok,
      status: f.folder.ok ? (f.folder.path ?? 'Ready') : runnerOk ? 'Not set: set it up with one click, or browse to an existing copy' : 'Needs the runner (step 2)',
      why: 'Local runs use the Playwright code from a copy of the project repo.',
    },
    {
      id: 'tools', n: 4, title: 'Browser tools', required: true, done: f.ffmpeg === true,
      status: f.ffmpeg === true ? 'Video recorder installed · runs use your installed Chrome' : f.ffmpeg === false ? 'Video recorder (ffmpeg) missing: tests run without videos' : 'Needs the project folder (step 3)',
      why: 'Records a video of every failed test (one small download).',
    },
    {
      id: 'site', n: 5, title: 'Website access', required: true, done: f.site.project && f.site.allSites,
      status: f.site.project && f.site.allSites ? 'Allowed' : !f.site.project ? 'Not allowed yet' : 'Screenshots need "all sites"',
      why: 'QA Forge can only record on sites you allow; screenshots need access to all sites.',
    },
    {
      id: 'ai', n: 6, title: 'AI key', required: false, done: f.ai,
      status: f.ai ? 'Connected' : 'Optional: not set',
      why: 'Only for "A whole feature": the AI turns your walkthrough into test cases (Gemini and Groq are free).',
    },
    {
      id: 'claude', n: 7, title: 'Claude Code', required: false, done: !!f.runner.claude,
      status: f.runner.claude ? 'Installed' : f.runner.connected ? 'Optional: not installed' : 'Checked by the runner (step 2)',
      why: 'Only for "Heal with Playwright healer".',
    },
  ];
}

export interface Capability {
  label: string;
  ok: boolean;
  needs: string;
}

/** What the tester can do right now, and what each missing thing needs. */
export function capabilities(f: SetupFacts): Capability[] {
  const gh = f.github.signedIn && f.github.project && !f.github.localProject;
  const local = f.runner.connected && !f.runner.outdated && f.folder.ok;
  return [
    { label: 'Record a test or a feature', ok: f.site.project, needs: 'website access (step 5)' },
    { label: 'Screenshots while recording', ok: f.site.allSites, needs: '"all sites" access (step 5)' },
    { label: 'Save test cases and code to GitHub', ok: gh, needs: 'GitHub and a project (step 1)' },
    { label: 'Run in GitHub Actions', ok: gh, needs: 'GitHub and a project (step 1)' },
    { label: 'Run on this PC and watch', ok: local, needs: 'runner and project folder (steps 2–3)' },
    { label: 'Videos of failed tests (on this PC)', ok: local && f.ffmpeg === true, needs: 'browser tools (step 4)' },
    { label: 'AI test cases for a whole feature', ok: f.ai, needs: 'an AI key (step 6)' },
    { label: 'Heal failed tests with the Playwright healer', ok: local && !!f.runner.claude, needs: 'Claude Code (step 7)' },
  ];
}

/** Required steps that are not done yet. */
export const missingRequired = (steps: SetupStep[]): SetupStep[] => steps.filter((s) => s.required && !s.done);
