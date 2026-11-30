import { spawn } from 'child_process';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS module (the runner ships without a build step)
import { checkProject, createDecoder, encode, slimResults } from '../../runner/host.mjs';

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
    expect(await s.next((m) => m.type === 'hello')).toMatchObject({ version: '0.6.0' });
    s.send({ type: 'rm -rf' });
    expect(await s.next((m) => m.type === 'error')).toMatchObject({ message: 'Unknown message.' });
    s.send({ type: 'run', projectPath: 'C:/Windows', grep: 'x' });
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
