import { describeStep, pathOf, type Draft, type Step } from './steps';

/**
 * Turning what the tester SAID into a readable document (no timestamps: there's no video to sync to).
 *  - cleanSpeech: drop fillers ("uh", "okay so") and stutters ("if if", "it needed to it needed"), fix case/stop.
 *  - narrationByStep: each spoken sentence belongs to the step it explains. Testers say what they're about to
 *    do, then do it, so speech goes to the NEXT action (within 20 s), else to the step just before.
 *  - docOverview: summary + conclusion built from the steps and checks (no AI needed).
 * With an AI key, aiWriteUp (src/ai/writeup.ts) can rewrite the same sections in better words.
 */

const FILLER = /\b(?:u+h+|u+m+|h+m+|e+r+|a+h+|okay so|ok so|so okay|you know|i mean|basically|actually|just see|see i'?m|okay|ok)\b[,.]?/gi;

export function cleanSpeech(raw: string): string {
  let s = ` ${raw} `.replace(FILLER, ' ');
  // Stutters: "if if", "user need to click user need to", "it needed to it needed" (repeat of 1-5 words).
  for (let i = 0; i < 3; i++) s = s.replace(/\b((?:\w+\s+){0,4}\w+)\s+\1\b/gi, '$1');
  s = s.replace(/\s+([,.?!])/g, '$1').replace(/([,.?!]){2,}/g, '$1').replace(/\s+/g, ' ').trim();
  s = s.replace(/^[,.\s]+|[,\s]+$/g, '');
  if (!s) return '';
  s = s[0].toUpperCase() + s.slice(1);
  if (!/[.?!]$/.test(s)) s += '.';
  return s;
}

const actionStep = (s: Step): boolean => s.type !== 'note';

/** step id → what the tester said about it (clean text). */
export function narrationByStep(d: Draft): Map<string, string> {
  const out = new Map<string, string[]>();
  const steps = d.steps.filter(actionStep);
  for (const t of d.transcript ?? []) {
    const text = cleanSpeech(t.text);
    if (!text || !steps.length) continue;
    const at = d.createdAt + t.atMs;
    const next = steps.find((s) => s.ts >= at && s.ts - at <= 20_000 && s.type !== 'landed');
    const prev = [...steps].reverse().find((s) => s.ts <= at);
    const target = next ?? prev ?? steps[0];
    out.set(target.id, [...(out.get(target.id) ?? []), text]);
  }
  return new Map([...out].map(([k, v]) => [k, v.join(' ')]));
}

/** What to show under each step: the AI write-up if there is one, else the cleaned speech, else the typed note. */
export function stepTexts(d: Draft): Map<string, string> {
  const said = narrationByStep(d);
  const out = new Map<string, string>();
  for (const s of d.steps) {
    const t = d.writeUp?.steps[s.id] ?? said.get(s.id) ?? (d.transcript?.length ? undefined : s.note);
    if (t) out.set(s.id, t);
  }
  return out;
}

/** Summary + conclusion: the AI write-up if there is one, else built from the recording. */
export function overviewOf(d: Draft): Overview {
  const o = docOverview(d);
  return d.writeUp ? { ...o, summary: d.writeUp.summary || o.summary, conclusion: d.writeUp.conclusion || o.conclusion } : o;
}

export interface Overview {
  summary: string;
  /** Everything the tester said, as clean paragraphs. */
  said: string[];
  conclusion: string;
}

/** A short summary and conclusion from the recording itself. */
export function docOverview(d: Draft): Overview {
  const steps = d.steps.filter(actionStep);
  const checks = steps.filter((s) => s.type === 'assert');
  const pages = [...new Set(steps.filter((s) => s.type === 'navigate' || s.type === 'landed').map((s) => (s.type === 'landed' && s.value ? s.value : pathOf(s.url))))];
  const typed = steps.filter((s) => s.type === 'fill' && !s.masked && s.value).map((s) => `"${s.value}"`);
  const manual = steps.filter((s) => s.type === 'manual');
  const parts = [
    `Recorded on the ${d.page} page (feature: ${d.feature || 'not set'}), starting at ${pathOf(d.startUrl)}.`,
    `${steps.length} steps${checks.length ? `, ${checks.length} check${checks.length > 1 ? 's' : ''}` : ''}${manual.length ? `, ${manual.length} manual` : ''}.`,
    pages.length > 1 ? `Pages: ${pages.join(' → ')}.` : '',
    typed.length ? `Values entered: ${[...new Set(typed)].join(', ')}.` : '',
  ];
  const said = (d.transcript ?? []).map((t) => cleanSpeech(t.text)).filter(Boolean);
  const last = [...steps].reverse().find((s) => s.type === 'landed');
  const conclusion = checks.length
    ? `The flow passes when: ${checks.map((c) => describeStep(c).replace(/^Check: /, '')).join('; ')}.`
    : last
      ? `The flow ends on ${describeStep(last).replace(/^Lands on /, '')}. No check was added: add one (Alt+C) so a test can tell pass from fail.`
      : 'No check was added: add one (Alt+C) so a test can tell pass from fail.';
  return { summary: parts.filter(Boolean).join(' '), said: mergeShort(said), conclusion };
}

/** Speech recognition splits sentences into small pieces: join pieces into readable paragraphs. */
function mergeShort(items: string[]): string[] {
  const out: string[] = [];
  for (const s of items) {
    const prev = out.at(-1);
    const lower = /^I\b/.test(s) ? s : `${s[0].toLowerCase()}${s.slice(1)}`;
    if (prev && (prev.length < 140 || s.length < 40)) out[out.length - 1] = `${prev.replace(/\.$/, '')} ${lower}`;
    else out.push(s);
  }
  return out;
}
