import type { ClickContext, PageFacts } from './facts';
import { SECRET_WORDS, type SecretKind } from './sensitive';
/** Recorded steps: the shared shape between recorder, panel, document and (M4) code generator. */

export type LocatorKind = 'role' | 'label' | 'placeholder' | 'text' | 'testid' | 'css';

export interface Locator {
  kind: LocatorKind;
  role?: string;
  name?: string;
  text?: string;
  testId?: string;
  css?: string;
  /** Matches exactly one element when recorded. */
  unique: boolean;
  /** The name carries icon-font glyphs on the page (generated code matches it with or without them). */
  icons?: boolean;
  /**
   * When the name is not unique (e.g. 24 "Shop now" buttons): a text near the clicked one that tells them apart
   * (banner heading, or an image's alt text when withinAlt), and its position among the matches when recorded.
   */
  within?: string;
  withinAlt?: boolean;
  /** Position among the visible matches inside that block (when the block holds several). */
  nthIn?: number;
  nth?: number;
}

export type CheckKind = 'visible' | 'hasText' | 'containsText' | 'hasValue' | 'urlContains' | 'count';

export type StepType = 'navigate' | 'click' | 'fill' | 'select' | 'check' | 'uncheck' | 'press' | 'assert' | 'manual' | 'note' | 'landed' | 'shot';

export interface Step {
  id: string;
  idx: number;
  type: StepType;
  url: string;
  locator?: Locator;
  fallbacks?: Locator[];
  /** Typed text, selected option, key name, or expected value for asserts. */
  value?: string;
  /** Secret fields (password, card, one-time code …): the value is never stored. */
  masked?: boolean;
  /** Phase 1.1: which secret a masked field holds when it is not a password (card, cvc, expiry, otp, pin, id). */
  secret?: Exclude<SecretKind, 'password'>;
  check?: CheckKind;
  /** Voice or typed note from the tester. */
  note?: string;
  /** For clicks: text and images around the clicked element (e.g. the banner of a button). */
  context?: ClickContext;
  /** After a click/Enter that opened a new page: what kind of page it is (category, product…). */
  pageKind?: string;
  /** Free text for manual steps ("Enter the OTP"). */
  instruction?: string;
  screenshotId?: string;
  /** A click into a text box (dropped when the next step types into the same box). */
  intoField?: boolean;
  /** Recorder typing session: later typing in the same session updates this step instead of adding one. */
  typingId?: string;
  ts: number;
}

export interface Draft {
  id: string;
  projectId: string;
  page: string;
  feature: string;
  title: string;
  status: 'recording' | 'review' | 'saved';
  startUrl: string;
  tabId?: number;
  steps: Step[];
  createdAt: number;
  updatedAt: number;
  /** "case" = one test case; "feature" = a whole feature explained for the AI (default: case). */
  mode?: 'case' | 'feature';
  /** Test-case fields the tester filled in on Review (kept with the draft). */
  meta?: {
    title: string;
    scenario?: string;
    description?: string;
    /** Steps as the tester wants them written (defaults to the recorded steps). */
    steps?: string[];
    testData?: Record<string, string>;
    page: string;
    feature: string;
    priority: 'p0' | 'p1' | 'p2';
    suites: ('sanity' | 'smoke' | 'regression')[];
    expected: string;
    preconditions: string[];
  };
  /** Page facts per visited page (latest per URL), for the AI. */
  pageFacts?: PageFacts[];
  /** Everything the tester said (voice) or typed as a note, in order, with the time since recording started. */
  transcript?: { atMs: number; text: string; stepIdx?: number }[];
  /** Whole-feature AI flow state (understanding, answers, checks, proposal, decisions). */
  ai?: import('../ai/feature').AiState;
  /** Optional AI write-up of the document (summary, per-step meaning, conclusion). */
  writeUp?: import('../ai/writeup').WriteUp;
  /** Where this recording was saved in GitHub. */
  saved?: { id: string; mode: 'commit' | 'pr'; commitSha: string; prUrl?: string; files: string[]; at: number };
}

const q = (s: string | undefined, max = 60): string => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return `"${t.length > max ? t.slice(0, max - 1) + '…' : t}"`;
};

/** Short readable target, e.g. `button "Shop now"`. */
export function describeTarget(l?: Locator): string {
  if (!l) return 'element';
  const base = targetBase(l);
  // the same name several times: say which one ("button "Add to Cart" near "Retro Camera"")
  return l.within && !l.unique ? `${base} near ${q(l.within)}${l.nthIn ? ` (${l.nthIn + 1}.)` : ''}` : base;
}

function targetBase(l: Locator): string {
  switch (l.kind) {
    case 'role':
      return `${l.role} ${q(l.name)}`;
    case 'label':
      return `field ${q(l.name)}`;
    case 'placeholder':
      return `field ${q(l.name)}`;
    case 'text':
      return q(l.text);
    case 'testid':
      return `[${l.testId}]`;
    case 'css':
      return `element ${l.css}`;
  }
}

const CHECK_TEXT: Record<CheckKind, string> = {
  visible: 'is visible',
  hasText: 'has text',
  containsText: 'contains',
  hasValue: 'has value',
  urlContains: 'URL contains',
  count: 'count is',
};

/** Human sentence for a step: used in the panel, the Scribe document and test-case steps. */
export function describeStep(s: Step): string {
  const t = describeTarget(s.locator);
  switch (s.type) {
    case 'navigate':
      return `Open ${pathOf(s.url)}`;
    case 'click':
      return `Click ${t}`;
    case 'fill':
      return s.masked ? `Type ${SECRET_WORDS[s.secret ?? 'password']} into ${t}` : `Type ${q(s.value)} into ${t}`;
    case 'select':
      return `Select ${q(s.value)} in ${t}`;
    case 'check':
      return `Tick ${t}`;
    case 'uncheck':
      return `Untick ${t}`;
    case 'press':
      return `Press ${s.value} in ${t}`;
    case 'assert':
      if (s.check === 'urlContains') return `Check: URL contains ${q(s.value)}`;
      if (s.check === 'visible') return `Check: ${t} is visible`;
      return `Check: ${t} ${CHECK_TEXT[s.check ?? 'visible']} ${q(s.value)}`;
    case 'manual':
      return `Manual: ${s.instruction ?? 'tester action'}`;
    case 'note':
      return `Note: ${s.note ?? ''}`;
    case 'shot':
      return 'Screenshot of the page at this moment';
    case 'landed':
      return `Lands on ${s.pageKind && s.pageKind !== 'page' ? `${s.pageKind} page` : 'page'} ${s.value ? q(s.value) : pathOf(s.url)}`;
  }
}

export function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
}

/** Steps that should be reviewed: no unique, stable locator. */
export function needsReview(s: Step): boolean {
  return !!s.locator && ((!s.locator.unique && !s.locator.within) || s.locator.kind === 'css');
}

/**
 * Merge noise from raw events:
 *  - consecutive fills on the same field keep only the last value
 *  - a click immediately followed by a fill on the same field drops the click
 *  - navigations caused by a click/press are kept only when the URL actually changed
 */
export function appendStep(steps: Step[], next: Step): Step[] {
  const last = steps[steps.length - 1];
  const same = (a?: Locator, b?: Locator): boolean => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

  if (last && next.type === 'fill' && last.type === 'fill' && same(last.locator, next.locator)) {
    // Take the newest id so a screenshot attached to `next` lands on the merged step.
    return [...steps.slice(0, -1), { ...last, id: next.id, value: next.value, masked: next.masked, ts: next.ts, screenshotId: next.screenshotId ?? last.screenshotId }];
  }
  if (last && next.type === 'fill' && last.type === 'click' && same(last.locator, next.locator)) {
    return renumber([...steps.slice(0, -1), { ...next, note: last.note ?? next.note }]);
  }
  if (next.type === 'navigate') {
    const lastUrl = [...steps].reverse().find((s) => s.url)?.url;
    if (lastUrl && stripHash(lastUrl) === stripHash(next.url)) return steps;
  }
  return renumber([...steps, next]);
}

const stripHash = (u: string): string => u.split('#')[0];

export function renumber(steps: Step[]): Step[] {
  return steps.map((s, i) => (s.idx === i + 1 ? s : { ...s, idx: i + 1 }));
}

/** Attach a voice/typed note to the latest step (or add a note step when empty). */
/**
 * Attach a spoken or typed note to a step. With `spokenAt` (when the tester STARTED saying it), the note goes on
 * the step that was on screen at that moment, not the latest one: speech is only written out after a pause, by
 * which time the tester may already have clicked on, so the note used to land one step late.
 */
export function attachNote(steps: Step[], note: string, now = Date.now(), spokenAt?: number): Step[] {
  const text = note.trim();
  if (!text) return steps;
  if (!steps.length) return renumber([{ id: `n${now}`, idx: 1, type: 'note', url: '', note: text, ts: now }]);
  let at = steps.length - 1;
  if (spokenAt !== undefined) {
    while (at > 0 && steps[at].ts > spokenAt) at--;
  }
  const target = steps[at];
  return steps.map((s, i) => (i === at ? { ...target, note: target.note ? `${target.note} ${text}` : text } : s));
}
