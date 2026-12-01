/**
 * Playwright agents (planner / generator / healer) run through Claude Code, for the QA Forge Runner.
 *
 * The prompt is fixed here; the panel only picks the agent and an optional target (test id / plan item),
 * checked against a strict pattern. Claude may only use the project's playwright-test MCP tools and read/edit
 * files in the project folder (no shell). Nothing is committed or pushed: the tester reviews the change.
 */
import { execFileSync } from 'node:child_process';

export const AGENTS = ['healer', 'planner', 'generator'];
export const TARGET = /^[A-Za-z0-9 ._/@:-]{0,160}$/;

/** The fixed instruction per agent (same requests as the template's .claude/prompts). */
export function agentPrompt(agent, target) {
  const rules =
    'Follow CLAUDE.md. Use the seed tests/seed.spec.ts. Checks shared by generated tests live in src/rules/qa-forge-rules.ts; ' +
    'fix locators in page objects or there, never weaken an assertion to make a test pass, never use waitForTimeout. ' +
    'If the site is really broken, leave the test failing (or test.fixme with a comment) and say so. ' +
    'Inspect the live page with the browser tools; do not create probe or temporary files. ' +
    'End with a short summary: what failed, what you changed and why.';
  if (agent === 'healer') return `Run ${target ? `the tests matching "${target}"` : 'all my tests'} and fix the failing ones. ${rules}`;
  if (agent === 'planner') return `Create a test plan for ${target || 'the main flows of the site'}. Seed file: tests/seed.spec.ts. Save it into specs/ in the planner format. ${rules}`;
  return `Generate tests for the test plan item ${target}. Follow the generator conventions (// spec:, // seed:, numbered step comments), then the template rules in CLAUDE.md (TC id title, tags, visualStep, test-case JSON). ${rules}`;
}

export function agentArgs(agent, target) {
  return [
    '-p', agentPrompt(agent, target),
    '--agent', `playwright-test-${agent}`,
    '--mcp-config', '.mcp.json',
    '--strict-mcp-config',
    '--allowedTools', 'mcp__playwright-test__*', 'Read', 'Glob', 'Grep', 'Edit', 'MultiEdit', 'Write',
    '--permission-mode', 'acceptEdits',
    '--output-format', 'stream-json',
    '--verbose',
  ];
}

/** Full path of the `claude` command (no shell is used to start it). */
export function findClaude() {
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split(/\r?\n/).map((l) => l.trim()).find((l) => l && (process.platform !== 'win32' || /\.exe$/i.test(l))) ?? null;
  } catch {
    return null;
  }
}

/** One stream-json event from Claude Code → a short line for the panel (or null). */
export function agentLine(o) {
  if (o?.type === 'assistant') {
    const parts = (o.message?.content ?? []).map((c) => {
      if (c.type === 'text') return c.text;
      if (c.type === 'tool_use') return `▸ ${String(c.name).replace('mcp__playwright-test__', '')} ${JSON.stringify(c.input ?? {}).slice(0, 160)}`;
      return '';
    });
    return parts.filter(Boolean).join('\n') || null;
  }
  if (o?.type === 'system' && o.subtype === 'init') {
    const n = (o.tools ?? []).filter((t) => String(t).startsWith('mcp__playwright-test__')).length;
    return `Claude Code started (${o.model ?? 'model'}) with ${n} Playwright tools`;
  }
  return null;
}
