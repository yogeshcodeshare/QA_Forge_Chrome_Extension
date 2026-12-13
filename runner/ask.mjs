/**
 * G15 (Phase 3): "Ask" Claude Code or Codex on this PC, with the tester's own subscription (no API key).
 *
 * Used by the panel's AI features (feature flow, write-up) instead of an API. The question goes in on stdin
 * (no shell, no length limit); the program runs in an empty temporary folder with no tools, so it can only
 * answer: Claude Code may only search the web when the step asks for it, Codex runs read-only.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export const ASK_CLIS = ['claude', 'codex'];
const MODEL = /^[A-Za-z0-9._:-]{1,60}$/;

/** Full path of a command (no shell is used to start it). */
export function findCli(name) {
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split(/\r?\n/).map((l) => l.trim()).find((l) => l && (process.platform !== 'win32' || /\.(exe|cmd)$/i.test(l))) ?? null;
  } catch {
    return null;
  }
}

/**
 * How to start an AI program: { cmd, pre } (pre = arguments before ours) or null when it isn't installed.
 * An npm-installed command on Windows is a .cmd file, which can't start without a shell: run its script with Node.
 */
export function askCommand(cli) {
  const found = findCli(cli);
  if (!found) return null;
  if (/\.cmd$/i.test(found)) {
    const script = { codex: path.join(path.dirname(found), 'node_modules', '@openai', 'codex', 'bin', 'codex.js'), claude: path.join(path.dirname(found), 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js') }[cli];
    return script && existsSync(script) ? { cmd: process.execPath, pre: [script] } : null;
  }
  return { cmd: found, pre: [] };
}

/** Checks the request; returns an error text or null. */
export function askProblem(msg) {
  if (!ASK_CLIS.includes(msg.cli)) return 'Unknown AI program.';
  if (typeof msg.system !== 'string' || typeof msg.user !== 'string') return 'Invalid question.';
  if (msg.system.length + msg.user.length > 400_000) return 'The question is too long.';
  if (msg.model && !MODEL.test(String(msg.model))) return 'Invalid model name.';
  return null;
}

/** The prompt sent on stdin. */
export function askInput(msg) {
  const json = msg.json ? '\n\nAnswer with JSON only: no prose, no code fences.' : '';
  // Codex has no separate system prompt: the instructions go first.
  return msg.cli === 'codex' ? `${msg.system}${json}\n\n---\n\n${msg.user}` : `${msg.user}${json}`;
}

/** Program arguments (fixed flags; text only through stdin, the system prompt and the model name). */
export function askArgs(msg, outFile) {
  if (msg.cli === 'claude') {
    return [
      '-p',
      '--system-prompt', msg.system,
      // No file or shell tools; web search only when the step asks for it ("suggested extra checks").
      '--tools', msg.webSearch ? 'WebSearch' : '',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--output-format', 'json',
      ...(msg.model ? ['--model', String(msg.model)] : []),
    ];
  }
  return ['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '--output-last-message', outFile, ...(msg.model ? ['--model', String(msg.model)] : []), '-'];
}

/** Claude Code's JSON result → the answer text (or an error). */
export function claudeAnswer(stdout) {
  let j;
  try {
    j = JSON.parse(stdout.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? '');
  } catch {
    return { error: `Claude Code gave no answer: ${stdout.trim().slice(0, 300) || '(empty)'}` };
  }
  if (j.is_error || j.subtype !== 'success') {
    const t = String(j.result ?? j.error ?? j.subtype ?? 'error');
    return { error: /log ?in|login|auth|credit|limit/i.test(t) ? `Claude Code: ${t}. Open a terminal, run "claude" once and sign in.` : `Claude Code: ${t}` };
  }
  return { text: String(j.result ?? '') };
}

