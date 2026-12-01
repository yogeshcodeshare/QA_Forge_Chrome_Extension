import type { FileChange, GitHubClient } from '../core/github';
import { describeStep, type Draft } from '../core/steps';
import { nextCaseId } from '../core/testcase';
import type { Project, TestCase } from '../core/types';
import { redact, type AiState, type ProposedCase } from './feature';

/**
 * Save approved AI test cases for a feature, in ONE commit (or PR):
 *   testcases/<page>/TC-…json   (automation "planned"; Playwright code comes from the rule generator later)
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
  if (d.transcript?.length) {
    L.push('## Transcript (what the tester said)', '');
    for (const t of d.transcript) {
      const sec = Math.round(t.atMs / 1000);
      L.push(`- \`${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}\` ${t.text}`);
    }
    L.push('');
  }
  return redact(L.join('\n'));
}

export async function saveFeature(gh: GitHubClient, p: Project, input: FeatureSaveInput, mode: 'commit' | 'pr'): Promise<{ ids: string[]; commitSha: string; prUrl?: string; files: string[] }> {
  const { draft: d, approved } = input;
  const ai = d.ai!;
  const head = await gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
  const tree = await gh.getTree(p.owner, p.repo, head);
  const existing = tree.filter((t) => /^testcases\/.+\/TC-[A-Z]+-\d{3}\.json$/.test(t.path)).map((t) => t.path.split('/').pop()!.replace('.json', ''));

  const folder = docFolder(d);
  const readmePath = `${folder}/README.md`;
  const changes: FileChange[] = [];
  const cases: { id: string; title: string; path: string }[] = [];
  for (const c of approved) {
    const id = nextCaseId(c.page, [...existing, ...cases.map((x) => x.id)]);
    const tc: TestCase = {
      id,
      title: c.title,
      ...(c.scenario ? { scenario: c.scenario } : {}),
      ...(c.description ? { description: c.description } : {}),
      page: c.page,
      feature: c.feature,
      priority: c.priority,
      suites: c.suites,
      automation: c.automation === 'manual' ? 'manual' : 'planned',
      steps: c.steps,
      ...(Object.keys(c.testData).length ? { testData: c.testData } : {}),
      expected: c.expected,
      source: input.saveDoc ? 'feature-recording' : 'ai-proposal',
      ...(input.saveDoc ? { recording: readmePath } : {}),
      notes: `Proposed by AI from a feature recording and approved by the tester. Covers: ${c.covers.join(', ') || '-'}.${c.automation === 'manual' ? ' Needs a person to verify.' : ' Playwright code: planned (rule-based generation).'}`,
    };
    const path = `testcases/${c.page}/${id}.json`;
    cases.push({ id, title: c.title, path });
    changes.push({ path, content: JSON.stringify(tc, null, 2) + '\n' });
  }

  if (input.saveDoc) {
    const shotFiles: Record<string, string> = {};
    let n = 0;
    for (const s of d.steps) {
      const url = s.screenshotId ? input.shots[s.screenshotId] : undefined;
      if (!url) continue;
      const name = `screenshots/${String(++n).padStart(2, '0')}.jpg`;
      shotFiles[s.screenshotId!] = name;
      changes.push({ path: `${folder}/${name}`, content: url.replace(/^data:[^;]+;base64,/, ''), encoding: 'base64' });
    }
    changes.push({ path: readmePath, content: featureReadme(d, ai, cases, shotFiles) });
    const json = {
      feature: d.feature,
      page: d.page,
      startUrl: d.startUrl,
      recordedAt: new Date(d.createdAt).toISOString(),
      steps: d.steps.map((s) => ({ idx: s.idx, type: s.type, text: describeStep(s), url: s.url, note: s.note, context: s.context, screenshot: s.screenshotId ? shotFiles[s.screenshotId] : undefined })),
      transcript: d.transcript ?? [],
      pageFacts: d.pageFacts ?? [],
      ai: { understanding: ai.understanding, answers: ai.answers, checks: ai.checks, chosenChecks: ai.chosenChecks, feedback: ai.feedback },
      testCases: cases.map((c) => c.id),
    };
    changes.push({ path: `${folder}/recording.json`, content: redact(JSON.stringify(json, null, 2)) + '\n' });
    if (input.pdfBase64) changes.push({ path: `${folder}/document.pdf`, content: input.pdfBase64, encoding: 'base64' });
  }

  const message = `Add ${cases.length} test case${cases.length > 1 ? 's' : ''} for feature "${d.feature}"${input.saveDoc ? ' + feature document' : ''}\n\nProposed by AI from a QA Forge feature recording, approved by the tester.\n${cases.map((c) => `- ${c.id} ${c.title}`).join('\n')}`;
  if (mode === 'commit') {
    const commitSha = await gh.commitFiles(p.owner, p.repo, p.defaultBranch, changes, message);
    return { ids: cases.map((c) => c.id), commitSha, files: changes.map((c) => c.path) };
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
  return { ids: cases.map((c) => c.id), commitSha, prUrl: pr.html_url, files: changes.map((c) => c.path) };
}
