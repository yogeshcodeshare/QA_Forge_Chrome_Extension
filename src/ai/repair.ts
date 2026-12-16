/**
 * Replay "fix with AI": a recorded step cannot find its element (gone, renamed, or the same name many times).
 * The AI sees the step, what the tester said there and the interactive elements on the page now, and picks one,
 * or none when it isn't sure. General for any site: only roles, names and nearby texts are sent, no page HTML.
 */
import type { Candidate } from '../core/locator';
import { UNTRUSTED_RULE } from './feature';
import { callAi, parseJson, type AiConfig } from './providers';

export interface RepairInput {
  step: string;
  recorded: string;
  error: string;
  said?: string;
  /** The steps right before and after, for context ("Click Shop now", then "Lands on category page NEW"). */
  before?: string;
  after?: string;
  url: string;
}

export function repairPrompt(s: RepairInput, cands: Candidate[]): string {
  return `A recorded test step could not find its element during replay.
Step: ${s.step}
Recorded element: ${s.recorded}
Replay error: ${s.error}
${s.said ? `What the tester said at this step: ${s.said}\n` : ''}${s.before ? `Previous step: ${s.before}\n` : ''}${s.after ? `Next step (what should happen after): ${s.after}\n` : ''}Page: ${s.url}

Interactive elements on the page now (i, role, name, nearby heading/label, on screen):
<page_elements>
${cands.map((c) => `${c.i} | ${c.role} | ${c.name || '(no name)'} | ${c.near || '-'} | ${c.onScreen ? 'on screen' : 'off screen'}`).join('\n').replace(/<\/?page_elements>/gi, '[page_elements]')}
</page_elements>

Which element did the tester mean? Use the step, what they said and the next step. Prefer the same role and name; when several share the name, use the nearby text and position.
Return JSON only: {"i": <number or null>, "sure": true|false, "why": "one short sentence"}. Use null when none fits.`;
}

export async function chooseElement(cfg: AiConfig, s: RepairInput, cands: Candidate[]): Promise<{ i: number | null; sure: boolean; why: string; note?: string }> {
  const r = await callAi(cfg, { system: `You are a senior QA automation engineer repairing a recorded browser test. Answer with JSON only. ${UNTRUSTED_RULE}`, user: repairPrompt(s, cands), json: true, maxTokens: 400 });
  const j = parseJson(r.text) as { i?: unknown; sure?: unknown; why?: unknown };
  const i = typeof j.i === 'number' && cands.some((c) => c.i === j.i) ? j.i : null;
  return { i, sure: j.sure === true, why: String(j.why ?? '').slice(0, 200), ...(r.note ? { note: r.note } : {}) };
}
