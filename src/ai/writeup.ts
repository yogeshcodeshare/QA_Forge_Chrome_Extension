import { narrationByStep } from '../core/narration';
import { describeStep, type Draft } from '../core/steps';
import { redact } from './feature';
import { callAi, parseJson, type AiConfig } from './providers';

/**
 * Optional: the AI rewrites the recording document in plain words: a summary, what the tester means at each
 * step, and a conclusion. Only the steps (as text) and what the tester said are sent (emails/phones masked);
 * never screenshots or passwords.
 */
export interface WriteUp {
  summary: string;
  /** step id → what the tester wants to convey at that step */
  steps: Record<string, string>;
  conclusion: string;
  provider: string;
  at: number;
}

export function writeUpPrompt(d: Draft): { text: string; ids: string[] } {
  const said = narrationByStep(d);
  const steps = d.steps.filter((s) => s.type !== 'note');
  const lines = steps.map((s, i) => `${i + 1}. ${describeStep(s)}${said.get(s.id) ? `\n   tester said: "${said.get(s.id)}"` : ''}`);
  const text = redact(`A manual tester recorded this flow on a website (page: ${d.page}, feature: ${d.feature}) while explaining it out loud.
Speech recognition made the words messy. Write a clear test document from it.

STEPS:
${lines.join('\n')}

Return JSON: {"summary":"2-4 sentences: what was tested and the rules the tester explained",
"steps":[{"n":1,"text":"what the tester wants to convey at this step, 1-2 plain sentences; empty string if they said nothing relevant"}],
"conclusion":"1-3 sentences: the expected result / what must be true for this to pass, from the tester's words and checks"}
Use only what is in the steps and the tester's words. Don't invent rules. Plain English, no filler.`);
  return { text, ids: steps.map((s) => s.id) };
}

export function checkWriteUp(raw: unknown, ids: string[], provider: string): WriteUp {
  const o = raw as { summary?: unknown; steps?: unknown; conclusion?: unknown };
  if (!o || typeof o.summary !== 'string') throw new Error('The AI answer had no summary. Try again.');
  const steps: Record<string, string> = {};
  for (const x of Array.isArray(o.steps) ? o.steps : []) {
    const n = Number((x as { n?: unknown }).n);
    const t = String((x as { text?: unknown }).text ?? '').trim().slice(0, 600);
    if (Number.isInteger(n) && n >= 1 && n <= ids.length && t) steps[ids[n - 1]] = t;
  }
  return { summary: o.summary.trim().slice(0, 1200), steps, conclusion: String(o.conclusion ?? '').trim().slice(0, 800), provider, at: Date.now() };
}

export async function aiWriteUp(cfg: AiConfig, d: Draft, fetchImpl?: typeof fetch): Promise<WriteUp> {
  const { text, ids } = writeUpPrompt(d);
  const r = await callAi(cfg, { system: 'You write clear, short QA test documentation.', user: text, json: true, maxTokens: 4000 }, fetchImpl);
  return checkWriteUp(parseJson(r.text), ids, cfg.provider);
}
