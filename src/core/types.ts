/** Shapes of the files in a QA Forge project repo (see QA_Forge_Std_Template). */

export type Priority = 'p0' | 'p1' | 'p2';
export type SuiteTag = 'sanity' | 'smoke' | 'regression';
export type Automation = 'automated' | 'manual' | 'planned';

export interface TestCase {
  id: string;
  /** The id this case had before ids got their feature part (TC-HOME-007 → TC-HOME-SEARCH-001). */
  legacyId?: string;
  title: string;
  /** What this test proves, in one line. */
  scenario?: string;
  /** Purpose and context. */
  description?: string;
  page: string;
  feature: string;
  priority: Priority;
  suites: SuiteTag[];
  automation: Automation;
  /** Feature recording document this case came from (docs/features/…/README.md). */
  recording?: string;
  spec?: string;
  preconditions?: string[];
  steps: string[];
  expected: string;
  testData?: Record<string, unknown>;
  notes?: string;
  source?: string;
  /** G1: pays / orders (never on production) or changes real data; 'none' = the tester said it is safe. Tag @payment / @destructive. */
  risk?: 'payment' | 'destructive' | 'none';
  /** Who set the risk: the rules, the AI or the tester. */
  riskBy?: 'rules' | 'ai' | 'tester';
  /** G7: starts signed in with the test account (the spec is tagged @auth). */
  login?: boolean;
  /** G4: automate now / later / keep manual, with the reason (core/automate.ts). */
  triage?: { decision: 'now' | 'later' | 'manual'; reason: string; by: 'rules' | 'ai' };
  /** G4: the id in the imported checklist (e.g. "CHK-042"), so re-imports match. */
  sourceId?: string;
  /** Repo path the case was read from (added by the loader). */
  path?: string;
}

export interface SuiteDef {
  description?: string;
  grep: string;
  /** G11: the browsers this suite runs in (see core/browsers.ts); none = Desktop Chrome. */
  browsers?: string[];
}

export interface SuitesFile {
  suites: Record<string, SuiteDef>;
}

export interface ProjectManifest {
  templateVersion?: string;
  project: {
    name: string;
    description?: string;
    baseUrl: string;
    homePath?: string;
    locale?: string;
    pageLoadSlaMs?: number;
  };
  pages?: string[];
  features?: string[];
  /** G3: how the checks recognise this site (core/siteProfile.ts). */
  siteProfile?: import('./siteProfile').SiteProfile;
  createdBy?: string;
  /** G9: named environments (see core/environments.ts). */
  environments?: { name: string; baseUrl: string; production?: boolean; suites?: string[]; note?: string }[];
  /** G2: when the workflow posts alerts (scripts/qa-forge/notify.ts). */
  alerts?: { on?: 'failures' | 'always' | 'never' };
  /** G3: the suite of the nightly run and of the run after each deployment (default sanity). */
  schedule?: { suite?: string };
  deploy?: { suite?: string };
}

/** A project as the extension stores it locally (pointer to a repo + cached data). */
export interface Project {
  id: string; // "owner/repo"
  owner: string;
  repo: string;
  name: string;
  baseUrl: string;
  defaultBranch: string;
  addedAt: number;
  /** Local-only project: no GitHub repo (record, document, export only). */
  local?: boolean;
}

export interface ProjectData {
  manifest: ProjectManifest | null;
  testCases: TestCase[];
  suites: SuitesFile;
  headSha: string;
  loadedAt: number;
  /** Files that could not be parsed: shown as warnings, never fatal. */
  problems: string[];
}
