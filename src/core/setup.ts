/**
 * Setup first (plan item 1A): what a tester must set up before recording or running, in order,
 * and what already works. Pure: the panel gathers the facts, this decides the steps.
 */

export interface SetupFacts {
  /** GitHub sign-in and the chosen project (local-only projects need no GitHub). */
  github: { signedIn: boolean; project: boolean; localProject: boolean };
  /** The project's sites (production first, then QA / dev / …), from qa-forge.project.json. */
  sites?: { name: string; baseUrl: string; production: boolean }[];
  runner: { connected: boolean; version?: string; outdated?: boolean; git?: boolean; chrome?: boolean; claude?: boolean; codex?: boolean };
  folder: { ok: boolean; path?: string };
  /** Playwright's video recorder for this project (undefined: not known yet, e.g. no folder). */
  ffmpeg?: boolean;
  site: { project: boolean; allSites: boolean };
  ai: boolean;
  /** The AI coding agent the tester picked for the healer (empty: not picked yet). */
  agentCli?: 'claude' | 'codex' | '';
}

export type StepId = 'github' | 'sites' | 'runner' | 'folder' | 'tools' | 'site' | 'ai' | 'agent';

export interface SetupStep {
  id: StepId;
  n: number;
  title: string;
  required: boolean;
  done: boolean;
  /** Short status line ("Runner 0.11.0 · Git ✓"), or what is missing. */
  status: string;
  /** Why this step is needed, in one line. */
  why: string;
}

export const AGENT_NAMES = { claude: 'Claude Code', codex: 'Codex' } as const;

/** The agent the healer will use: the tester's pick if installed, else the first one installed. */
export function chosenAgent(f: SetupFacts): 'claude' | 'codex' | null {
  const has = { claude: !!f.runner.claude, codex: !!f.runner.codex };
  if (f.agentCli && has[f.agentCli]) return f.agentCli;
  return has.claude ? 'claude' : has.codex ? 'codex' : null;
}

export function setupSteps(f: SetupFacts): SetupStep[] {
  const gh = f.github.localProject || (f.github.signedIn && f.github.project);
  const runnerOk = f.runner.connected && !f.runner.outdated;
  const sites = f.sites ?? [];
  const others = sites.filter((s) => !s.production);
  const agent = chosenAgent(f);
  const steps: Omit<SetupStep, 'n'>[] = [
    {
      id: 'github', title: 'GitHub and project', required: !f.github.localProject, done: gh,
      status: f.github.localProject ? 'Local-only project (no GitHub)' : !f.github.signedIn ? 'Not connected' : !f.github.project ? 'Connected; choose a project repo' : 'Connected · project chosen',
      why: 'Test cases, code and run results live in the project repo.',
    },
    ...(f.github.localProject
      ? []
      : [{
          id: 'sites' as const, title: 'Your sites (production, QA, dev…)', required: false, done: others.length > 0,
          status: !sites.length ? 'Needs the project (step 1)' : sites.map((s) => s.name).join(' · ') + (others.length ? '' : ': add QA / dev if you have them'),
          why: 'Record on QA or dev and run the same tests on any of these sites. Production keeps the safety rules (no payments).',
        }]),
    {
      // A local-only project has no repo, so no tests to run here: the runner is optional (AI with your plan).
      id: 'runner', title: 'QA Forge Runner on this PC', required: !f.github.localProject, done: runnerOk,
      status: !f.runner.connected ? 'Not installed or not reachable' : f.runner.outdated ? `Runner ${f.runner.version} is from an older copy: register it again` : `Runner ${f.runner.version}${f.runner.git === false ? ' · Git missing (needed to set up the project)' : ''}`,
      why: f.github.localProject
        ? 'Optional for a local-only project: lets AI test cases use your Claude / Codex plan. Running tests needs a GitHub project.'
        : 'Runs tests on this PC (you can watch), sets up the project folder, and runs the healer.',
    },
    ...(f.github.localProject ? [] : [{
      id: 'folder' as const, title: 'Project folder on this PC', required: true, done: f.folder.ok,
      status: f.folder.ok ? (f.folder.path ?? 'Ready') : runnerOk ? 'Not set: set it up with one click, or choose an existing copy' : 'Needs the runner',
      why: 'Local runs use the Playwright code from a copy of the project repo.',
    },
    {
      id: 'tools' as const, title: 'Browser tools', required: true, done: f.ffmpeg === true,
      status: f.ffmpeg === true ? 'Video recorder installed · runs use your installed Chrome' : f.ffmpeg === false ? 'Video recorder (ffmpeg) missing: tests run without videos' : 'Needs the project folder',
      why: 'Records a video of every failed test (one small download).',
    }]),
    {
      id: 'site', title: 'Website access', required: true, done: f.site.project && f.site.allSites,
      status: f.site.project && f.site.allSites ? 'Allowed' : !f.site.project ? 'Not allowed yet' : 'Screenshots need "all sites"',
      why: 'QA Forge can only record on sites you allow; screenshots need access to all sites.',
    },
    {
      id: 'ai', title: 'AI for test cases', required: false, done: f.ai,
      status: f.ai ? 'Connected' : 'Optional: not set',
      why: 'Turns your walkthrough of a feature into test cases: your Claude / Codex subscription on this PC, or a free key (Gemini, Groq).',
    },
    {
      id: 'agent', title: 'AI coding agent', required: false, done: !!agent,
      status: agent
        ? `Using ${AGENT_NAMES[agent]}${f.runner.claude && f.runner.codex ? ` · ${AGENT_NAMES[agent === 'claude' ? 'codex' : 'claude']} also installed` : ''}`
        : f.runner.connected ? 'Optional: install Claude Code or Codex' : 'Checked by the runner',
      why: 'Fixes failing tests (Playwright healer) and writes new ones (planner, generator), with your own Claude or ChatGPT plan.',
    },
  ];
  return steps.map((s, i) => ({ ...s, n: i + 1 }));
}

export interface Capability {
  label: string;
  ok: boolean;
  needs: string;
}

/** What the tester can do right now, and what each missing thing needs. */
export function capabilities(f: SetupFacts): Capability[] {
  const steps = setupSteps(f);
  const n = (id: StepId): number => steps.find((s) => s.id === id)?.n ?? 0;
  const gh = f.github.signedIn && f.github.project && !f.github.localProject;
  const local = f.runner.connected && !f.runner.outdated && f.folder.ok;
  return [
    { label: 'Record a test or a feature', ok: f.site.project, needs: `website access (step ${n('site')})` },
    { label: 'Screenshots while recording', ok: f.site.allSites, needs: `"all sites" access (step ${n('site')})` },
    { label: 'Save test cases and code to GitHub', ok: gh, needs: `GitHub and a project (step ${n('github')})` },
    { label: 'Run in GitHub Actions', ok: gh, needs: `GitHub and a project (step ${n('github')})` },
    { label: 'Run on QA, dev and production', ok: gh && (f.sites ?? []).some((s) => !s.production), needs: `your sites (step ${n('sites')})` },
    { label: 'Run on this PC and watch', ok: local, needs: f.github.localProject ? `a GitHub project (step ${n('github')})` : `runner and project folder (steps ${n('runner')}–${n('folder')})` },
    { label: 'Videos of failed tests (on this PC)', ok: local && f.ffmpeg === true, needs: f.github.localProject ? `a GitHub project (step ${n('github')})` : `browser tools (step ${n('tools')})` },
    { label: 'AI test cases for a whole feature', ok: f.ai, needs: `AI for test cases (step ${n('ai')})` },
    { label: 'Heal failed tests with the Playwright healer', ok: local && !!chosenAgent(f), needs: `an AI coding agent (step ${n('agent')})` },
  ];
}

/**
 * The runner's "not a project folder" answer, said for the tester: which folder is wanted. The project folder is
 * the tester's copy of the project's GitHub repo (it has qa-forge.project.json), never a blank folder.
 */
export function folderProblem(reason: string, repo: string): string {
  if (/qa-forge\.project\.json missing/i.test(reason))
    return repo
      ? `This folder is not a copy of ${repo} (it has no qa-forge.project.json). Choose the folder you cloned from GitHub (it has qa-forge.project.json, tests and package.json), not a blank one. No copy yet? Use "Choose a place and set it up": pick any folder (an empty one is fine) and QA Forge downloads the project into it.`
      : 'This folder is not a QA Forge project (it has no qa-forge.project.json). A local-only project has no test code to run here: connect GitHub and choose a project repo to run tests.';
  return reason;
}

/** Required steps that are not done yet. */
export const missingRequired = (steps: SetupStep[]): SetupStep[] => steps.filter((s) => s.required && !s.done);
