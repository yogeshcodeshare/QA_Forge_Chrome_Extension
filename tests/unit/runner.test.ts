import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS module (the runner ships without a build step)
import { checkProject, createDecoder, encode, envKeys, runAccount, slimResults } from '../../runner/host.mjs';
// @ts-expect-error plain JS module
import { agentArgs, agentLine, agentPrompt, codexAgentArgs, codexAgentInput, codexLine, TARGET } from '../../runner/agents.mjs';

const HOST = path.resolve(__dirname, '../../runner/host.mjs');

describe('runner: native messaging framing', () => {
  it('round-trips messages split across chunks', () => {
    const got: unknown[] = [];
    const feed = createDecoder((m: unknown) => got.push(m));
    const both = Buffer.concat([encode({ type: 'hello' }), encode({ type: 'run', grep: 'العربية @smoke' })]);
    feed(both.subarray(0, 3));
    feed(both.subarray(3, 20));
    feed(both.subarray(20));
    expect(got).toEqual([{ type: 'hello' }, { type: 'run', grep: 'العربية @smoke' }]);
  });

  it('rejects folders that are not QA Forge projects', () => {
    expect(checkProject('relative/path')).toMatchObject({ ok: false });
    expect(checkProject(path.resolve(__dirname))).toMatchObject({ ok: false, reason: expect.stringMatching(/qa-forge\.project\.json/) });
  });

  it('strips embedded screenshots so results fit in one Chrome message', () => {
    const r = slimResults({ suites: [{ specs: [{ tests: [{ results: [{ attachments: [{ name: 'step: x', contentType: 'image/png', body: 'AAAA' }] }] }] }] }] });
    expect(r.suites[0].specs[0].tests[0].results[0].attachments[0]).toEqual({ name: 'step: x', contentType: 'image/png' });
  });
});

/** Talk to the real host process like Chrome does. */
function session(): { send: (m: object) => void; next: (pred: (m: Record<string, unknown>) => boolean, ms?: number) => Promise<Record<string, unknown>>; all: Record<string, unknown>[]; close: () => void } {
  const p = spawn(process.execPath, [HOST], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, QA_FORGE_RUNNER_DEBUG: process.env.QA_FORGE_RUNNER_DEBUG ?? '' } });
  const all: Record<string, unknown>[] = [];
  const waiters: { pred: (m: Record<string, unknown>) => boolean; res: (m: Record<string, unknown>) => void }[] = [];
  p.stdout.on(
    'data',
    createDecoder((m: Record<string, unknown>) => {
      all.push(m);
      for (const w of [...waiters]) if (w.pred(m)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.res(m);
      }
    }),
  );
  return {
    send: (m) => p.stdin.write(encode(m)),
    next: (pred, ms = 20_000) =>
      new Promise((res, rej) => {
        const found = all.find(pred);
        if (found) return res(found);
        const t = setTimeout(() => rej(new Error('timeout waiting for runner message')), ms);
        waiters.push({ pred, res: (m) => (clearTimeout(t), res(m)) });
      }),
    all,
    close: () => p.stdin.end(),
  };
}

describe('runner: host process', () => {
  it('answers hello and refuses unknown or invalid requests', async () => {
    const s = session();
    s.send({ type: 'hello' });
    expect(await s.next((m) => m.type === 'hello')).toMatchObject({ version: '0.14.6', git: true });
    s.send({ type: 'rm -rf' });
    expect(await s.next((m) => m.type === 'error')).toMatchObject({ message: 'Unknown message.' });
    s.send({ type: 'run', projectPath: 'C:/Windows', grep: 'x' });
    expect(await s.next((m) => m.type === 'error' && String(m.message).includes('Not a QA Forge project'))).toBeTruthy();
    s.send({ type: 'agent', projectPath: 'C:/Windows', agent: 'healer' });
    expect(await s.next((m) => m.type === 'error' && String(m.message).includes('Not a QA Forge project'))).toBeTruthy();
    s.close();
  }, 30_000); // starts the real runner, which checks git, Chrome and Claude Code: slow when the suite runs in parallel

  // Real Playwright run in a QA Forge project folder (set QA_FORGE_RUNNER_PROJECT to a cloned, installed project).
  it.runIf(!!process.env.QA_FORGE_RUNNER_PROJECT)(
    'runs a real test and streams events',
    async () => {
      const s = session();
      s.send({ type: 'check', projectPath: process.env.QA_FORGE_RUNNER_PROJECT });
      expect(await s.next((m) => m.type === 'check')).toMatchObject({ ok: true, name: 'LEGO KSA' });
      s.send({ type: 'run', projectPath: process.env.QA_FORGE_RUNNER_PROJECT, grep: '\\b(TC-HOME-001)\\b', headed: process.env.QA_FORGE_RUNNER_HEADED === '1' });
      const done = await s.next((m) => m.type === 'done', 150_000);
      const events = s.all.filter((m) => m.type === 'event');
      expect(events.map((e) => e.ev)).toEqual(expect.arrayContaining(['begin', 'testBegin', 'step', 'testEnd', 'end']));
      expect(events.find((e) => e.ev === 'begin')).toMatchObject({ total: 1 });
      expect(events.filter((e) => e.ev === 'step').map((e) => e.step)).toEqual(['Home page is open', 'URL uses HTTPS and title names the store']);
      expect(events.find((e) => e.ev === 'testEnd')).toMatchObject({ title: 'TC-HOME-001 Home page loads over HTTPS', outcome: 'expected' });
      expect(done.code).toBe(0);
      expect(JSON.stringify(done.results).length).toBeLessThan(1024 * 1024);
      s.close();
    },
    180_000,
  );

  it.runIf(!!process.env.QA_FORGE_RUNNER_PROJECT)(
    'G11: runs the same test in Safari and on an iPhone',
    async () => {
      const s = session();
      s.send({ type: 'run', projectPath: process.env.QA_FORGE_RUNNER_PROJECT, grep: '\\b(TC-HOME-001)\\b', headed: false, browsers: 'webkit,mobile-safari' });
      const done = await s.next((m) => m.type === 'done', 240_000);
      expect(done.code).toBe(0);
      const ends = s.all.filter((m) => m.type === 'event' && m.ev === 'testEnd');
      expect(ends).toHaveLength(2);
      const projects = JSON.stringify(done.results).match(/"projectName":"[a-z-]+"/g) ?? [];
      expect(new Set(projects)).toEqual(new Set(['"projectName":"webkit"', '"projectName":"mobile-safari"']));
      s.send({ type: 'run', projectPath: process.env.QA_FORGE_RUNNER_PROJECT, grep: 'x', browsers: 'opera' });
      expect(await s.next((m) => m.type === 'error')).toMatchObject({ message: expect.stringMatching(/^Unknown browser: opera/) });
      s.close();
    },
    300_000,
  );
});

describe('runner: Playwright agents through Claude Code', () => {
  it('starts the named project agent with a fixed prompt and only Playwright MCP + file tools', () => {
    const args: string[] = agentArgs('healer', 'TC-HOME-902');
    expect(args.slice(0, 2)).toEqual(['-p', expect.stringContaining('Run the tests matching "TC-HOME-902" and fix the failing ones.')]);
    expect(args[1]).toContain('never weaken an assertion');
    expect(args).toEqual(expect.arrayContaining(['--agent', 'playwright-test-healer', '--mcp-config', '.mcp.json', '--strict-mcp-config', '--permission-mode', 'acceptEdits', '--output-format', 'stream-json']));
    const tools = args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--permission-mode'));
    expect(tools).toEqual(['mcp__playwright-test__*', 'Read', 'Glob', 'Grep', 'Edit', 'MultiEdit', 'Write']);
    expect(tools).not.toContain('Bash');
    expect(agentPrompt('healer', '')).toMatch(/^Run all my tests/);
    expect(agentPrompt('planner', '')).toContain('specs/');
  });

  it('accepts only plain targets', () => {
    expect(TARGET.test('TC-HOME-001 TC-HOME-002')).toBe(true);
    expect(TARGET.test('specs/banner.plan.md 1.2')).toBe(true);
    expect(TARGET.test('x"; rm -rf /')).toBe(false);
    expect(TARGET.test('a\nb')).toBe(false);
  });

  it('turns Claude Code stream events into short panel lines', () => {
    expect(agentLine({ type: 'system', subtype: 'init', model: 'claude-x', tools: ['Read', 'mcp__playwright-test__test_run', 'mcp__playwright-test__test_debug'] })).toBe('Claude Code started (claude-x) with 2 Playwright tools');
    expect(agentLine({ type: 'assistant', message: { content: [{ type: 'text', text: 'Running the test' }, { type: 'tool_use', name: 'mcp__playwright-test__test_run', input: { grep: 'TC-HOME-902' } }] } })).toBe('Running the test\n▸ test_run {"grep":"TC-HOME-902"}');
    expect(agentLine({ type: 'user' })).toBeNull();
  });
});

describe('runner: setting up a PC (browser tools, folder, clone)', () => {
  it('finds which Playwright downloads a project needs and whether they are on this PC', async () => {
    // @ts-expect-error plain JS module
    const { playwrightTools } = await import('../../runner/setup.mjs');
    const fs = await import('fs');
    const os = await import('os');
    const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'qf-proj-'));
    const pw = fs.mkdtempSync(path.join(os.tmpdir(), 'qf-pw-'));
    fs.mkdirSync(path.join(proj, 'node_modules', 'playwright-core'), { recursive: true });
    fs.writeFileSync(path.join(proj, 'node_modules', 'playwright-core', 'browsers.json'), JSON.stringify({ browsers: [{ name: 'chromium', revision: '1255' }, { name: 'ffmpeg', revision: '1013' }, { name: 'webkit', revision: '1' }] }));
    fs.mkdirSync(path.join(pw, 'chromium-1255'));
    // Like the tester's PC: Chrome-for-testing present, ffmpeg missing → every test failed "requires ffmpeg".
    expect(playwrightTools(proj, pw)).toEqual({ chromium: { revision: '1255', installed: true }, ffmpeg: { revision: '1013', installed: false }, webkit: { revision: '1', installed: false } });
  });

  it('G11: reads the chosen browsers and the downloads they need', async () => {
    // @ts-expect-error plain JS module
    const { parseBrowsers } = await import('../../runner/setup.mjs');
    expect(parseBrowsers('')).toEqual({ list: [], engines: ['chromium'] });
    expect(parseBrowsers(undefined)).toEqual({ list: [], engines: ['chromium'] });
    expect(parseBrowsers('webkit, mobile-safari,webkit')).toEqual({ list: ['webkit', 'mobile-safari'], engines: ['webkit'] });
    expect(parseBrowsers('mobile-chrome,firefox')).toEqual({ list: ['mobile-chrome', 'firefox'], engines: ['chromium', 'firefox'] });
    expect(parseBrowsers('chromium;rm -rf').error).toMatch(/^Unknown browser: chromium;rm -rf/);
  });

  it('clones with fixed commands only and rejects odd repo names', async () => {
    // @ts-expect-error plain JS module
    const { REPO, cloneSteps } = await import('../../runner/setup.mjs');
    expect(REPO.test('yogesh/Lego_QA_Forge')).toBe(true);
    expect(REPO.test('a/b; rm -rf /')).toBe(false);
    expect(REPO.test('https://evil.example/x')).toBe(false);
    const { target, steps } = cloneSteps(path.resolve('/work'), 'owner/project-tests');
    expect(target).toBe(path.join(path.resolve('/work'), 'project-tests'));
    expect(steps[0]).toMatchObject({ cmd: 'git', args: ['clone', 'https://github.com/owner/project-tests.git', target] });
    expect(steps.at(-1).args.slice(-2)).toEqual(['install', 'ffmpeg']);
  });

  it('recognises setup failures (so the panel offers "Install browser tools", not the healer)', async () => {
    const { SETUP_ERROR } = await import('../../src/sidepanel/screens/LocalRun');
    expect(SETUP_ERROR.test("Error: browserContext.newPage: Executable doesn't exist at C:/Users/x/ms-playwright/ffmpeg-1013/ffmpeg-win64.exe")).toBe(true);
    expect(SETUP_ERROR.test('Error: browserType.launch: Executable doesn\'t exist at chrome-headless-shell.exe')).toBe(true);
    expect(SETUP_ERROR.test('expect(locator).toBeVisible() failed')).toBe(false);
  });
});

describe('runner: installing without typing the extension id (ready-made zip)', () => {
  it.runIf(process.platform === 'win32')('works out the id Chrome gives an unpacked extension from its folder', async () => {
    // @ts-expect-error plain JS module
    const { unpackedId } = await import('../../runner/extid.mjs');
    // Real pair seen on 2026-12-01: this folder showed this id in chrome://extensions.
    expect(unpackedId('C:\\Yogesh - personal\\Claude\\Chrome Extension Project\\QA-Forge\\qa-forge-extension\\dist')).toBe('dmpchlodlclmhfpgibhdnnmnmkhepnne');
  });

  it('finds the extension folder: runner inside it (zip) or ../dist (source checkout)', async () => {
    // @ts-expect-error plain JS module
    const { extensionFolder } = await import('../../runner/extid.mjs');
    const fs = await import('fs');
    const os = await import('os');
    const zip = fs.mkdtempSync(path.join(os.tmpdir(), 'qf-zip-'));
    fs.mkdirSync(path.join(zip, 'runner'));
    fs.writeFileSync(path.join(zip, 'manifest.json'), '{}');
    expect(extensionFolder(path.join(zip, 'runner'))).toBe(zip);
    const src = fs.mkdtempSync(path.join(os.tmpdir(), 'qf-src-'));
    fs.mkdirSync(path.join(src, 'runner'));
    fs.mkdirSync(path.join(src, 'dist'));
    fs.writeFileSync(path.join(src, 'dist', 'manifest.json'), '{}');
    expect(extensionFolder(path.join(src, 'runner'))).toBe(path.join(src, 'dist'));
    expect(extensionFolder(fs.mkdtempSync(path.join(os.tmpdir(), 'qf-none-')))).toBeNull();
  });
});

describe('Playwright agents through Codex (Setup → AI coding agent)', () => {
  it('the prompt is the agent instructions (no front matter) + the fixed request; fixed flags only', async () => {
    const input = codexAgentInput('---\nname: playwright-test-healer\ntools: x\n---\n\nYou are the healer.', 'healer', 'TC-HOME-001');
    expect(input.startsWith('You are the healer.')).toBe(true);
    expect(input).not.toContain('name: playwright-test-healer');
    expect(input).toContain('Run the tests matching "TC-HOME-001" and fix the failing ones.');
    expect(input).toContain('do not commit, push or install anything');
    const args = codexAgentArgs();
    expect(args.slice(0, 2)).toEqual(['exec', '--json']);
    expect(args).toContain('workspace-write');
    expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
    expect(args.at(-1)).toBe('-'); // the prompt goes in on stdin
    // Events → panel lines (from a real Codex run).
    expect(codexLine({ type: 'item.started', item: { type: 'mcp_tool_call', tool: 'test_run', arguments: { locations: ['home/home.spec.ts:15'] } } })).toBe('▸ test_run {"locations":["home/home.spec.ts:15"]}');
    expect(codexLine({ type: 'item.completed', item: { type: 'agent_message', text: 'TC-HOME-001 passed' } })).toBe('TC-HOME-001 passed');
    expect(codexLine({ type: 'turn.completed', usage: {} })).toBeNull();
  });
});

describe('runner: a whole local run (Phase 0.1)', () => {
  it('a finished run reports "done" with its results, and the runner keeps running (no crash in the close handler)', async () => {
    const fs = await import('fs');
    const os = await import('os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qaf-run-'));
    fs.writeFileSync(path.join(dir, 'qa-forge.project.json'), '{"project":{"name":"T"}}');
    const cliDir = path.join(dir, 'node_modules', '@playwright', 'test');
    fs.mkdirSync(cliDir, { recursive: true });
    // a fake Playwright: writes a results file and exits
    fs.writeFileSync(path.join(cliDir, 'cli.js'), "require('fs').writeFileSync(process.env.PLAYWRIGHT_JSON_OUTPUT_NAME, JSON.stringify({ suites: [], stats: { expected: 1 } })); console.log('1 passed');");
    const s = session();
    try {
      s.send({ type: 'run', projectPath: dir, grep: '@sanity', headed: false, pull: true });
      const done = await s.next((m) => m.type === 'done' || m.type === 'error', 30_000);
      expect(done.type).toBe('done');
      expect(done.code).toBe(0);
      expect(done.stale).toBe(true); // not a git checkout: "could not pull" is reported, not a crash
      s.send({ type: 'hello' });
      expect((await s.next((m) => m.type === 'hello')).type).toBe('hello');
    } finally {
      s.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 40_000);

  it('the healer may only change tests and page objects', async () => {
    // @ts-expect-error plain JS module
    const { PROTECTED } = await import('../../runner/host.mjs');
    for (const f of ['.github/workflows/playwright.yml', 'playwright.config.ts', 'package.json', 'src/rules/qa-forge-rules.ts', 'src/fixtures/test-base.ts', '.env']) expect(PROTECTED.test(f), f).toBe(true);
    for (const f of ['tests/home/tc-home-gen-001.spec.ts', 'src/pages/HomePage.ts', 'specs/home.plan.md']) expect(PROTECTED.test(f), f).toBe(false);
  });

  it('heal changes that touch CI / config or remove a @payment tag never reach a pull request', async () => {
    // @ts-expect-error plain JS module
    const { readChanges } = await import('../../runner/host.mjs');
    const fs = await import('fs');
    const os = await import('os');
    const { execFileSync } = await import('child_process');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qaf-heal-'));
    const git = (...a: string[]): string => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
    try {
      git('init', '-q');
      git('config', 'user.email', 't@t');
      git('config', 'user.name', 't');
      fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
      fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'tests', 'pay.spec.ts'), "test('TC-1 pay', { tag: ['@payment'] }, async () => {});\n");
      fs.writeFileSync(path.join(dir, 'tests', 'home.spec.ts'), "test('TC-2 home', async () => {});\n");
      fs.writeFileSync(path.join(dir, '.github', 'workflows', 'playwright.yml'), 'on: push\n');
      git('add', '.');
      git('commit', '-qm', 'base');
      // what a prompt-injected healer might do, next to a normal fix
      fs.writeFileSync(path.join(dir, 'tests', 'pay.spec.ts'), "test('TC-1 pay', { tag: [] }, async () => {});\n");
      fs.writeFileSync(path.join(dir, '.github', 'workflows', 'playwright.yml'), 'on: push\n# changed\n');
      fs.writeFileSync(path.join(dir, 'tests', 'home.spec.ts'), "test('TC-2 home', async () => { /* fixed */ });\n");
      const r = readChanges(dir);
      expect(r.files.map((f: { path: string }) => f.path)).toEqual(['tests/home.spec.ts']);
      const why = Object.fromEntries(r.skipped.map((x: { path: string; reason: string }) => [x.path, x.reason]));
      expect(why['tests/pay.spec.ts']).toMatch(/@payment/);
      expect(why['.github/workflows/playwright.yml']).toMatch(/protected/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('test account for a PC run (runner 0.14.6)', () => {
  it('reports which TEST_ names .env has a value for, never the values', async () => {
    // Arrange
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qaf-env-'));
    fs.writeFileSync(path.join(dir, '.env'), 'BASE_URL=https://x.test\nTEST_USER_EMAIL="qa@x.test"\nTEST_USER_PASSWORD=\n# TEST_OTP=1\nexport TEST_USER_EMAIL_QA=a@b.test # note\nTEST_CARD_NUMBER=""\n');
    // Act
    const keys = envKeys(dir);
    // Assert
    expect(keys).toEqual(['TEST_USER_EMAIL', 'TEST_USER_EMAIL_QA']);
    expect(JSON.stringify(keys)).not.toContain('@');
    expect(envKeys(path.join(dir, 'missing'))).toEqual([]);
  });

  it('accepts only a plain email + password pair', async () => {
    // Arrange
    // Act + Assert
    expect(runAccount({ email: ' qa@x.test ', password: 'p w' })).toEqual({ email: 'qa@x.test', password: 'p w' });
    expect(runAccount({ email: 'qa@x.test', password: '' })).toBeNull();
    expect(runAccount({ email: 'qa@x.test\nEVIL=1', password: 'x' })).toBeNull();
    expect(runAccount('qa@x.test')).toBeNull();
    expect(runAccount(undefined)).toBeNull();
  });
});
