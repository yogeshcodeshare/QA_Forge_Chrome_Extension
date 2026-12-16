import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS module (the runner ships without a build step)
import { askArgs, askInput, askProblem, claudeAnswer } from '../../runner/ask.mjs';
import { aiReady, AiError, callAi, setLocalAi, type AiRequest } from '../../src/ai/providers';

describe('G15: asking Claude Code / Codex on this PC (the runner side)', () => {
  it('checks the request', () => {
    expect(askProblem({ cli: 'claude', system: 's', user: 'u' })).toBeNull();
    expect(askProblem({ cli: 'bash', system: 's', user: 'u' })).toBe('Unknown AI program.');
    expect(askProblem({ cli: 'codex', system: 's', user: 1 })).toBe('Invalid question.');
    expect(askProblem({ cli: 'claude', system: 's', user: 'x'.repeat(400_001) })).toBe('The question is too long.');
    expect(askProblem({ cli: 'claude', system: 's', user: 'u', model: 'sonnet; rm -rf' })).toBe('Invalid model name.');
  });

  it('Claude Code: QA Forge system prompt, no tools (web search only when asked), no MCP servers', () => {
    const a: string[] = askArgs({ cli: 'claude', system: 'SYS', user: 'U' }, 'out.txt');
    expect(a).toEqual(['-p', '--system-prompt', 'SYS', '--tools', '', '--strict-mcp-config', '--setting-sources', 'project', '--no-session-persistence', '--output-format', 'json']);
    expect(askArgs({ cli: 'claude', system: 'S', user: 'U', webSearch: true, model: 'opus' }, 'o')).toEqual(expect.arrayContaining(['--tools', 'WebSearch', '--model', 'opus']));
    expect(askInput({ cli: 'claude', system: 'SYS', user: 'U', json: true })).toBe('U\n\nAnswer with JSON only: no prose, no code fences.');
  });

  it('Codex: read-only, nothing kept, the answer written to a file; instructions first on stdin', () => {
    expect(askArgs({ cli: 'codex', system: 'S', user: 'U' }, 'C:/t/answer.txt')).toEqual(['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '--output-last-message', 'C:/t/answer.txt', '-']);
    expect(askInput({ cli: 'codex', system: 'SYS', user: 'U' })).toBe('SYS\n\n---\n\nU');
  });

  it("reads Claude Code's JSON result, and explains sign-in problems", () => {
    expect(claudeAnswer('{"type":"result","subtype":"success","is_error":false,"result":"OK"}\n')).toEqual({ text: 'OK' });
    expect(claudeAnswer('{"type":"result","subtype":"success","is_error":true,"result":"Not logged in · Please run /login"}').error).toMatch(/run "claude" once and sign in/);
    expect(claudeAnswer('boom').error).toBe('Claude Code gave no answer: boom');
  });
});

describe('G15: the panel side', () => {
  const req: AiRequest = { system: 'S', user: 'U', images: ['data:image/png;base64,AAAA'], json: true };

  it('a subscription AI needs no key; an API provider still does', () => {
    expect(aiReady({ provider: 'claude-code', key: '' })).toBe(true);
    expect(aiReady({ provider: 'codex', key: '' })).toBe(true);
    expect(aiReady({ provider: 'gemini', key: '' })).toBe(false);
    expect(aiReady({ provider: 'gemini', key: 'k' })).toBe(true);
    expect(aiReady(null)).toBe(false);
  });

  it('goes through the runner, never the network; screenshots go along (runner 0.14.2 saves them as files)', async () => {
    const seen: unknown[] = [];
    setLocalAi(async (cli, r, model) => {
      seen.push([cli, r.images, model]);
      return '{"ok":true}';
    });
    const fetchSpy = async (): Promise<Response> => {
      throw new Error('no network expected');
    };
    expect(await callAi({ provider: 'claude-code', model: 'sonnet', key: '' }, req, fetchSpy)).toEqual({ text: '{"ok":true}' });
    expect(await callAi({ provider: 'codex', model: '', key: '' }, req, fetchSpy)).toEqual({ text: '{"ok":true}' });
    expect(seen).toEqual([['claude', req.images, 'sonnet'], ['codex', req.images, '']]);
  });

  it('runner errors become AI errors with a kind', async () => {
    setLocalAi(async () => {
      throw new Error('Claude Code: Not logged in. Open a terminal, run "claude" once and sign in.');
    });
    await expect(callAi({ provider: 'claude-code', model: '', key: '' }, req)).rejects.toMatchObject({ kind: 'auth', message: expect.stringMatching(/^Claude Code: Not logged in/) });
    setLocalAi(async () => '  ');
    await expect(callAi({ provider: 'codex', model: '', key: '' }, req)).rejects.toBeInstanceOf(AiError);
    setLocalAi(null);
    await expect(callAi({ provider: 'codex', model: '', key: '' }, req)).rejects.toMatchObject({ message: expect.stringContaining('needs the QA Forge Runner') });
  });
});
