import { signedInDraft } from './login';
import { suggestRisk, type Risk } from './risk';
import { dataEntries } from './codegen';
import { describeStep, pathOf, type Draft } from './steps';
import type { Priority, SuiteTag, TestCase } from './types';

/**
 * The test-case fields the tester fills in (QA standard):
 * Title | Scenario | Description | Priority | Test steps | Test data | Expected result
 * plus page / feature / suites / preconditions for the repo.
 */
export interface CaseMeta {
  title: string;
  scenario: string;
  description: string;
  page: string;
  feature: string;
  priority: Priority;
  suites: SuiteTag[];
  /** Steps as written in the test case (default: the recorded steps in plain English). */
  steps: string[];
  /** Key → value (default: values typed/chosen while recording; edits are used by the generated test). */
  testData: Record<string, string>;
  expected: string;
  preconditions: string[];
  /** G1: the tester's choice; empty = what the rules suggest. */
  risk?: Risk | 'none';
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** One id part: letters and digits only, upper case, at most 12 (e.g. "add-to-cart" → "ADDTOCART"). */
export const idPart = (s: string | undefined, fallback: string): string => slug(s ?? '').replace(/-/g, '').toUpperCase().slice(0, 12) || fallback;

/**
 * Next free id: TC-<PAGE>-<FEATURE>-<NNN>, numbered per page + feature, e.g. TC-HOME-SEARCH-003.
 * No feature (or "na" / "general", or the page's own name) → GEN. Old ids (TC-HOME-007) stay valid; see core/caseId.ts.
 */
export function nextCaseId(page: string, existing: string[], feature?: string): string {
  const pg = idPart(page, 'CASE');
  const f0 = idPart(/^(na|n-a|none|general|misc)?$/i.test((feature ?? '').trim()) ? '' : feature, 'GEN');
  const f = f0 === pg ? 'GEN' : f0; // feature named like the page adds nothing: TC-SEARCH-GEN-001, not TC-SEARCH-SEARCH-001
  const prefix = `TC-${pg}-${f}-`;
  const used = existing.filter((id) => id.startsWith(prefix)).map((id) => Number(id.slice(prefix.length))).filter((n) => Number.isFinite(n) && n > 0);
  return `${prefix}${String((used.length ? Math.max(...used) : 0) + 1).padStart(3, '0')}`;
}

/** Precondition of a case recorded with a sign-in (G7): the test starts signed in. */
export const SIGNED_IN = 'Signed in as the test user (GitHub secrets TEST_USER_EMAIL / TEST_USER_PASSWORD)';

/** The recorded steps in plain English (notes in brackets), as test-case steps. */
export function recordedSteps(d: Draft): string[] {
  return signedInDraft(d).draft.steps.filter((s) => s.type !== 'note').map((s) => (s.note ? `${describeStep(s)} (${s.note})` : describeStep(s)));
}

/** A first guess at title and expected result from what was recorded (the tester edits both). */
export function suggestMeta(recorded: Draft): Pick<CaseMeta, 'title' | 'expected'> {
  const d = signedInDraft(recorded).draft;
  const actions = d.steps.filter((s) => ['click', 'fill', 'select', 'press', 'check'].includes(s.type));
  const asserts = d.steps.filter((s) => s.type === 'assert');
  const notes = d.steps.map((s) => s.note).filter(Boolean) as string[];
  const lastAction = actions[actions.length - 1];
  // A readable default: "Banners on the home page" beats "Click link 'store logo'". The tester edits it.
  const named = d.feature && d.feature !== 'general' ? `${cap(d.feature)} on the ${d.page} page` : '';
  const title = (d.title || named || (lastAction ? describeStep(lastAction) : `Check ${pathOf(d.startUrl)}`)).slice(0, 70);
  const landed = d.steps.filter((s) => s.type === 'landed');
  const expected = asserts.length || landed.length
    ? [...landed.map((l) => describeStep(l).replace(/^Lands/, 'lands')), ...asserts.map((a) => describeStep(a).replace(/^Check:\s*/, ''))].join('; ')
    : notes[notes.length - 1] ?? '';
  return { title, expected };
}

/** All fields pre-filled from the recording (used the first time the form opens). */
export function defaultMeta(d: Draft): CaseMeta {
  const s = suggestMeta(d);
  const said = (d.transcript ?? []).map((t) => t.text).join(' ').replace(/\s+/g, ' ').trim();
  return {
    title: s.title,
    scenario: s.expected ? `Verify that ${s.expected.replace(/^lands/, 'the user lands')}`.slice(0, 160) : '',
    description: said ? (said.length > 240 ? `${said.slice(0, 237)}…` : said) : '',
    page: d.page,
    feature: d.feature,
    priority: 'p1',
    suites: ['regression'],
    steps: recordedSteps(d),
    testData: Object.fromEntries(dataEntries(signedInDraft(d).draft).map((e) => [e.key, e.value])),
    expected: s.expected,
    preconditions: signedInDraft(d).login ? [SIGNED_IN] : [],
  };
}

/** The minimum needed to build a test case (the rest defaults from the recording). */
export type CaseInput = Partial<CaseMeta> & Pick<CaseMeta, 'title' | 'page' | 'feature' | 'priority' | 'suites' | 'expected' | 'preconditions'>;

/** Build the test-case JSON (template standard). The id is assigned when saving unless given. */
export function draftToTestCase(d: Draft, meta: CaseInput, id = nextCaseId(meta.page, [])): TestCase {
  const steps = meta.steps?.length ? meta.steps.map((x) => x.trim()).filter(Boolean) : recordedSteps(d);
  const hasManual = d.steps.some((s) => s.type === 'manual');
  const login = signedInDraft(d).login;
  const testData = meta.testData && Object.keys(meta.testData).length ? meta.testData : undefined;
  const suggested = suggestRisk({ title: meta.title, steps, expected: meta.expected })?.risk;
  const risk = meta.risk ?? suggested;
  return {
    id,
    title: meta.title.trim(),
    ...(meta.scenario?.trim() ? { scenario: meta.scenario.trim() } : {}),
    ...(meta.description?.trim() ? { description: meta.description.trim() } : {}),
    page: slug(meta.page),
    feature: slug(meta.feature),
    priority: meta.priority,
    suites: meta.suites,
    // G2: no check = it can never fail: "planned" until a check is recorded
    automation: hasManual ? 'manual' : d.steps.some((s) => s.type === 'assert') ? 'automated' : 'planned',
    ...(login ? { login: true } : {}),
    ...(risk ? { risk, riskBy: meta.risk ? 'tester' : 'rules' } : {}),
    ...(meta.preconditions.length ? { preconditions: meta.preconditions } : {}),
    steps,
    ...(testData ? { testData } : {}),
    expected: meta.expected.trim(),
    source: 'extension-recording',
    ...(hasManual ? { notes: 'Contains manual steps (e.g. OTP); runs pause for the tester or skip in the cloud.' } : {}),
  };
}
