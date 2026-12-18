import type { FileChange, GitHubClient } from '../core/github';
import { isCasePath } from '../core/caseId';
import { findLogin, signedInDraft } from '../core/login';
import { schemaUpdate, SCHEMA_PATH } from '../core/schemaSync';
import { docOverview } from '../core/narration';
import { describeStep, type Draft } from '../core/steps';
import { nextCaseId } from '../core/testcase';
import type { Project, TestCase } from '../core/types';
import { redact, type AiState, type ProposedCase } from './feature';
import { generateSpec, hasCheck, planMarkdown, planPath, RULES_PATH, specPath, type PlanCase } from './plan';
import { openRulesPr, rulesAction, RULES_SOURCE } from './rulesUpgrade';

/**
 * Save approved AI test cases for a feature, in ONE commit (or PR):
 *   testcases/<page>/TC-…json   (automated when the AI gave a valid plan, else planned/manual)
 *   tests/<page>/tc-…spec.ts     (rule-based Playwright code from the plan, Playwright-generator style)
 *   specs/<feature>.plan.md      (the plan in the Playwright planner format, so the agents can extend/heal it)
 *   src/rules/qa-forge-rules.ts  (the checks the specs call; added or upgraded when needed)
 *   docs/features/<feature>/<date>-<id>/…  (only when the tester ticks "save the feature document")
 * Single test cases never write a feature document (hard rule).
 */

export interface FeatureSaveInput {
  draft: Draft;
  approved: ProposedCase[];
  saveDoc: boolean;
  /** screenshotId → data URL (JPEG), only needed when saveDoc. */
  shots: Record<string, string>;
  /** The Scribe-style PDF as base64 (optional). */
  pdfBase64?: string;
}

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'feature';

export function docFolder(d: Draft): string {
  return `docs/features/${slug(d.feature)}/${new Date(d.createdAt).toISOString().slice(0, 10)}-${d.id.slice(-6).toLowerCase()}`;
}

export function featureReadme(d: Draft, ai: AiState, cases: { id: string; title: string; path: string }[], shotFiles: Record<string, string>): string {
  const L: string[] = [];
  L.push(`# Feature: ${d.feature} (${d.page} page)`, '');
  L.push(`Recorded ${new Date(d.createdAt).toISOString().replace('T', ' ').slice(0, 16)} UTC from ${d.startUrl} with QA Forge.`, '');
  if (ai.understanding) {
    L.push('## What the feature does', '', ai.understanding.summary, '');
    L.push('## Rules', '');
    for (const r of ai.understanding.rules) L.push(`- **${r.id}** ${r.text}${r.quote ? `  \n  _"${r.quote}"_` : ''}`);
    L.push('');
    if (ai.understanding.questions.length) {
      L.push('## Questions and answers', '');
      for (const q of ai.understanding.questions) L.push(`- **${q.text}**  \n  ${ai.answers[q.id]?.trim() || '_not answered_'}`);
      L.push('');
    }
  }
  const chosen = (ai.checks ?? []).filter((c) => ai.chosenChecks.includes(c.id));
  if (chosen.length) {
    L.push('## Extra checks chosen', '');
    for (const c of chosen) L.push(`- ${c.title}: ${c.why}`);
    L.push('');
  }
  L.push('## Test cases created', '');
  for (const c of cases) L.push(`- [${c.id}](../../../../${c.path}) ${c.title}`);
  L.push('');
  L.push('## Steps', '');
  for (const s of d.steps.filter((x) => x.type !== 'note')) {
    L.push(`${s.idx}. ${describeStep(s)}${s.note ? `  \n   _${s.note}_` : ''}`);
    if (s.screenshotId && shotFiles[s.screenshotId]) L.push('', `   ![Step ${s.idx}](${shotFiles[s.screenshotId]})`, '');
  }
  L.push('');
  const said = docOverview(d).said;
  if (said.length) {
    L.push('## What the tester explained', '');
    for (const p of said) L.push(p, '');
  }
  return redact(L.join('\n'));
}

export async function saveFeature(gh: GitHubClient, p: Project, input: FeatureSaveInput, mode: 'commit' | 'pr'): Promise<{ ids: string[]; commitSha: string; prUrl?: string; files: string[]; rulesPrUrl?: string }> {
  const { draft: d, approved } = input;
  const login = !!findLogin(d.steps); // G6: tests start signed in (@auth)
  const ai = d.ai!;
  const head = await gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
  const tree = await gh.getTree(p.owner, p.repo, head);
  const existing = tree.filter((t) => isCasePath(t.path)).map((t) => t.path.split('/').pop()!.replace('.json', ''));

  const folder = docFolder(d);
  const readmePath = `${folder}/README.md`;
  const changes: FileChange[] = [];
  const cases: { id: string; title: string; path: string }[] = [];
  const byPath = new Map(tree.map((t) => [t.path, t.sha]));
  const read = async (path: string): Promise<string | null> => (byPath.has(path) ? gh.getBlobText(p.owner, p.repo, byPath.get(path)!) : null);

  // The plan file for this feature: a new numbered section when it already exists.
  const featureSlug = slug(approved[0]?.feature || d.feature);
  const pPath = planPath(featureSlug);
  const oldPlan = await read(pPath);
  const sectionNo = oldPlan ? (oldPlan.match(/^### \d+\./gm)?.length ?? 0) + 1 : 1;
  const section = `${d.feature}${oldPlan ? ` (${new Date(d.createdAt).toISOString().slice(0, 10)})` : ''}`;
  const planCases: PlanCase[] = [];
  const aiData: Record<string, Record<string, string>> = {};
  let anySpec = false;

  for (const c of approved) {
    const id = nextCaseId(c.page, [...existing, ...cases.map((x) => x.id)], c.feature);
    const scenarioNo = `${sectionNo}.${planCases.length + 1}`;
    const automated = c.automation === 'automated' && !!c.plan?.length && hasCheck(c.plan); // a plan without a check can never fail
    const spec = automated ? specPath(c.page, id) : undefined;
    const tc: TestCase = {
      id,
      title: c.title,
      ...(c.scenario ? { scenario: c.scenario } : {}),
      ...(c.description ? { description: c.description } : {}),
      page: c.page,
      feature: c.feature,
      priority: c.priority,
      suites: c.suites,
      automation: c.automation === 'manual' ? 'manual' : automated ? 'automated' : 'planned',
      ...(c.risk ? { risk: c.risk, riskBy: c.riskBy ?? 'ai' } : {}),
      ...(c.technique ? { technique: c.technique } : {}),
      ...(login ? { login: true } : {}),
      ...(spec ? { spec } : {}),
      steps: c.steps,
      ...(Object.keys(c.testData).length ? { testData: c.testData } : {}),
      expected: c.expected,
      source: input.saveDoc ? 'feature-recording' : 'ai-proposal',
      ...(input.saveDoc ? { recording: readmePath } : {}),
      notes: `Proposed by AI from a feature recording and approved by the tester. Covers: ${c.covers.join(', ') || '-'}. Plan: ${pPath} scenario ${scenarioNo}.${c.knownBug ? ` Known bug: ${c.knownBug} (test checks the expected behaviour; marked test.fail).` : ''}${c.automation === 'manual' ? ' Needs a person to verify.' : automated ? ' Playwright code generated from the plan (rule-based).' : ' No valid plan yet: automation planned.'}`,
    };
    const path = `testcases/${c.page}/${id}.json`;
    cases.push({ id, title: c.title, path });
    changes.push({ path, content: JSON.stringify(tc, null, 2) + '\n' });
    planCases.push({ id, title: c.title, scenario: c.scenario, steps: c.steps, expected: c.expected, priority: c.priority, suites: c.suites, automation: c.automation, plan: c.plan, covers: c.covers });
    if (automated && spec) {
      anySpec = true;
      const usesData = c.plan!.some((x) => x.do === 'fill' && /^\{\{\w+\}\}$/.test(x.value));
      if (usesData && Object.keys(c.testData).length) aiData[id] = c.testData;
      changes.push({ path: spec, content: generateSpec({ id, title: c.title, page: c.page, feature: c.feature, priority: c.priority, suites: c.suites, section, scenarioNo, plan: c.plan!, testData: c.testData, knownBug: c.knownBug, risk: c.risk && c.risk !== 'none' ? c.risk : null, login }) });
    }
  }

  // specs/<feature>.plan.md in the planner format (appended as a new section if it exists)
  const md = planMarkdown({ feature: d.feature, page: d.page, summary: ai.understanding?.summary, startUrl: d.startUrl, cases: planCases });
  if (oldPlan) {
    const sectionOnly = md.slice(md.indexOf('### 1. ')).replace(/^### 1\. .*$/m, `### ${sectionNo}. ${section}`).replace(/^#### 1\.(\d+) /gm, `#### ${sectionNo}.$1 `);
    changes.push({ path: pPath, content: `${oldPlan.trimEnd()}\n\n${sectionOnly}` });
  } else changes.push({ path: pPath, content: md });

  const schema = schemaUpdate(await read(SCHEMA_PATH));
  if (schema) changes.push({ path: SCHEMA_PATH, content: schema });
  let rules: Awaited<ReturnType<typeof rulesAction>> = 'none';
  if (anySpec) {
    // rules library: add, or upgrade when the repo has an older version (a newer/edited one is left alone)
    // Phase 3.4: an edited copy is never overwritten: its upgrade goes to a pull request of its own
    rules = await rulesAction((await read(RULES_PATH)) ?? undefined);
    if (rules === 'add' || rules === 'upgrade') changes.push({ path: RULES_PATH, content: RULES_SOURCE });
    if (Object.keys(aiData).length) {
      const raw = await read('test-data/data.json');
      const data = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      data.ai = { ...((data.ai as Record<string, unknown>) ?? {}), ...aiData };
      changes.push({ path: 'test-data/data.json', content: JSON.stringify(data, null, 2) + '\n' });
    }
  }

  if (input.saveDoc) {
    // Phase 1.4: the documents never show the sign-in (typed e-mail, the sign-in page's screenshots)
    const doc = signedInDraft(d).draft;
    const shotFiles: Record<string, string> = {};
    let n = 0;
    for (const s of doc.steps) {
      const url = s.screenshotId ? input.shots[s.screenshotId] : undefined;
      if (!url) continue;
      const name = `screenshots/${String(++n).padStart(2, '0')}.jpg`;
      shotFiles[s.screenshotId!] = name;
      changes.push({ path: `${folder}/${name}`, content: url.replace(/^data:[^;]+;base64,/, ''), encoding: 'base64' });
    }
    changes.push({ path: readmePath, content: redact(featureReadme(doc, ai, cases, shotFiles)) });
    const json = {
      feature: d.feature,
      page: d.page,
      startUrl: d.startUrl,
      recordedAt: new Date(d.createdAt).toISOString(),
      steps: doc.steps.map((s) => ({ idx: s.idx, type: s.type, text: describeStep(s), url: s.url, note: s.note, context: s.context, screenshot: s.screenshotId ? shotFiles[s.screenshotId] : undefined })),
      transcript: d.transcript ?? [],
      pageFacts: d.pageFacts ?? [],
      ai: { understanding: ai.understanding, answers: ai.answers, checks: ai.checks, chosenChecks: ai.chosenChecks, feedback: ai.feedback },
      testCases: cases.map((c) => c.id),
    };
    changes.push({ path: `${folder}/recording.json`, content: redact(JSON.stringify(json, null, 2)) + '\n' });
    if (input.pdfBase64) changes.push({ path: `${folder}/document.pdf`, content: input.pdfBase64, encoding: 'base64' });
  }

  const nSpecs = changes.filter((c) => c.path.endsWith('.spec.ts')).length;
  const message = `Add ${cases.length} test case${cases.length > 1 ? 's' : ''} for feature "${d.feature}"${nSpecs ? ` (${nSpecs} automated)` : ''}${input.saveDoc ? ' + feature document' : ''}\n\nProposed by AI from a QA Forge feature recording, approved by the tester.\nPlan: ${pPath} (Playwright planner format). Code: rule-based from the plan.\n${cases.map((c) => `- ${c.id} ${c.title}`).join('\n')}`;
  const rulesPr = async (): Promise<{ rulesPrUrl?: string }> => {
    if (rules !== 'pr') return {};
    const url = await openRulesPr(gh, p, head).catch(() => undefined);
    return url ? { rulesPrUrl: url } : {};
  };
  if (mode === 'commit') {
    const commitSha = await gh.commitFiles(p.owner, p.repo, p.defaultBranch, changes, message);
    return { ids: cases.map((c) => c.id), commitSha, files: changes.map((c) => c.path), ...(await rulesPr()) };
  }
  const branch = `qa-forge/feature-${slug(d.feature)}-${Date.now().toString(36)}`;
  await gh.createBranch(p.owner, p.repo, branch, head);
  const commitSha = await gh.commitFiles(p.owner, p.repo, branch, changes, message);
  const pr = await gh.createPull(p.owner, p.repo, {
    title: `Feature "${d.feature}": ${cases.length} test cases`,
    head: branch,
    base: p.defaultBranch,
    body: `${message}\n\n${input.saveDoc ? `Feature document: \`${readmePath}\`` : 'Feature document not saved (tester choice).'}`,
  });
  return { ids: cases.map((c) => c.id), commitSha, prUrl: pr.html_url, files: changes.map((c) => c.path), ...(await rulesPr()) };
}
