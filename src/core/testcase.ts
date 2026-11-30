import { describeStep, pathOf, type Draft } from './steps';
import type { Priority, SuiteTag, TestCase } from './types';

export interface CaseMeta {
  title: string;
  page: string;
  feature: string;
  priority: Priority;
  suites: SuiteTag[];
  expected: string;
  preconditions: string[];
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Next free id for a page: TC-HOME-007 when TC-HOME-001…006 exist. */
export function nextCaseId(page: string, existing: string[]): string {
  const prefix = `TC-${slug(page).replace(/-/g, '').toUpperCase() || 'CASE'}-`;
  const used = existing.filter((id) => id.startsWith(prefix)).map((id) => Number(id.slice(prefix.length))).filter(Number.isFinite);
  return `${prefix}${String((used.length ? Math.max(...used) : 0) + 1).padStart(3, '0')}`;
}

/** A first guess at the title and expected result from what was recorded (the tester edits both). */
export function suggestMeta(d: Draft): Pick<CaseMeta, 'title' | 'expected'> {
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

/** Build the test-case JSON (template standard). The id is assigned when saving (M4) unless given. */
export function draftToTestCase(d: Draft, meta: CaseMeta, id = nextCaseId(meta.page, [])): TestCase {
  const steps = d.steps
    .filter((s) => s.type !== 'note')
    .map((s) => (s.note ? `${describeStep(s)} (${s.note})` : describeStep(s)));
  const hasManual = d.steps.some((s) => s.type === 'manual');
  return {
    id,
    title: meta.title.trim(),
    page: slug(meta.page),
    feature: slug(meta.feature),
    priority: meta.priority,
    suites: meta.suites,
    automation: hasManual ? 'manual' : 'automated',
    ...(meta.preconditions.length ? { preconditions: meta.preconditions } : {}),
    steps,
    expected: meta.expected.trim(),
    source: 'extension-recording',
    ...(hasManual ? { notes: 'Contains manual steps (e.g. OTP); runs pause for the tester or skip in the cloud.' } : {}),
  };
}
