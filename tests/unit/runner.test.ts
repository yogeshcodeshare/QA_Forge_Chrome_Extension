import { spawn } from 'child_process';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS module (the runner ships without a build step)
import { checkProject, createDecoder, encode, slimResults } from '../../runner/host.mjs';
// @ts-expect-error plain JS module
import { agentArgs, agentLine, agentPrompt, TARGET } from '../../runner/agents.mjs';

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
    expect(await s.next((m) => m.type === 'hello')).toMatchObject({ version: '0.8.0' });
    s.send({ type: 'rm -rf' });
    expect(await s.next((m) => m.type === 'error')).toMatchObject({ message: 'Unknown message.' });
    s.send({ type: 'run', projectPath: 'C:/Windows', grep: 'x' });
    expect(await s.next((m) => m.type === 'error' && String(m.message).includes('Not a QA Forge project'))).toBeTruthy();
    s.send({ type: 'agent', projectPath: 'C:/Windows', agent: 'healer' });
    expect(await s.next((m) => m.type === 'error' && String(m.message).includes('Not a QA Forge project'))).toBeTruthy();
    s.close();
  });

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
