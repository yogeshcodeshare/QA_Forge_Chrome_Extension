import { environmentOf } from './runs';
import type { GitHubClient } from './github';
import type { Project, ProjectManifest } from './types';

/**
 * G9 (Phase 2): named environments of a project, kept in qa-forge.project.json:
 *
 *   "environments": [
 *     { "name": "production", "baseUrl": "https://shop.example.com", "production": true, "suites": ["sanity", "smoke"] },
 *     { "name": "staging", "baseUrl": "https://staging.shop.example.com", "production": false }
 *   ]
 *
 * production = the safety rules apply (no @payment, @destructive only when confirmed). `suites` (optional) = the
 * only suites allowed there. Without the list, the project's baseUrl is the one environment.
 */
export interface Environment {
  name: string;
  baseUrl: string;
  production: boolean;
  /** Only these suites may run here (none = all). */
  suites?: string[];
  note?: string;
}

const NAME = /^[a-z0-9][a-z0-9 _-]{0,30}$/i;

const host = (u: string): string => {
  try {
    return new URL(u).hostname.toLowerCase();
  } catch {
    return '';
  }
};

/** The project's environments; the project's main website is always one of them, and always production. */
export function environmentsOf(manifest: ProjectManifest | null, fallbackBaseUrl: string): Environment[] {
  const main = manifest?.project.baseUrl || fallbackBaseUrl;
  const list = (manifest?.environments ?? []).filter((e) => e && NAME.test(e.name) && /^https?:\/\//.test(e.baseUrl));
  const out: Environment[] = list.map((e) => ({
    name: e.name,
    baseUrl: e.baseUrl.replace(/\/+$/, ''),
    // Safety: the main website is production whatever the file says; another URL is production unless the
    // file says it isn't (or the URL itself looks like a test environment).
    production: host(e.baseUrl) === host(main) ? true : e.production ?? environmentOf(e.baseUrl) === 'production',
    ...(Array.isArray(e.suites) && e.suites.length ? { suites: e.suites.map(String) } : {}),
    ...(e.note ? { note: String(e.note) } : {}),
  }));
  if (main && !out.some((e) => host(e.baseUrl) === host(main))) out.unshift({ name: 'production', baseUrl: main.replace(/\/+$/, ''), production: environmentOf(main) === 'production' });
  // The main website first: it is what a run starts on unless the tester picks another environment.
  const i = out.findIndex((e) => host(e.baseUrl) === host(main));
  return i > 0 ? [out[i], ...out.slice(0, i), ...out.slice(i + 1)] : out;
}

/** The environment a URL belongs to (same host), if any. */
export function environmentFor(envs: Environment[], url: string): Environment | undefined {
  return envs.find((e) => host(e.baseUrl) === host(url));
}

/** Why a suite may not run in an environment, or null when it may. */
export function suiteBlocked(env: Environment | undefined, suite: string): string | null {
  if (!env?.suites || env.suites.includes(suite)) return null;
  return `"${suite}" is not allowed on ${env.name}. Allowed there: ${env.suites.join(', ')} (qa-forge.project.json → environments).`;
}

/** Add or replace an environment; returns the new manifest (validated). */
export function withEnvironment(manifest: ProjectManifest, env: Environment): ProjectManifest {
  if (!NAME.test(env.name)) throw new Error('Name: letters, numbers, spaces, - or _ (up to 31).');
  let u: URL;
  try {
    u = new URL(env.baseUrl);
  } catch {
    throw new Error('Enter the full website address, starting with https://');
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Enter the full website address, starting with https://');
  const clean: Environment = { name: env.name.trim(), baseUrl: `${u.origin}${u.pathname.replace(/\/+$/, '')}`, production: env.production, ...(env.suites?.length ? { suites: env.suites } : {}), ...(env.note ? { note: env.note } : {}) };
  const rest = (manifest.environments ?? []).filter((e) => e.name.toLowerCase() !== clean.name.toLowerCase());
  return { ...manifest, environments: [...rest, clean] };
}

export function withoutEnvironment(manifest: ProjectManifest, name: string): ProjectManifest {
  return { ...manifest, environments: (manifest.environments ?? []).filter((e) => e.name !== name) };
}

/** Read qa-forge.project.json from the default branch, change it, and commit it (one commit). */
export async function updateManifest(gh: GitHubClient, p: Project, change: (m: ProjectManifest) => ProjectManifest, message: string): Promise<ProjectManifest> {
  const head = await gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
  const entry = (await gh.getTree(p.owner, p.repo, head)).find((t) => t.path === 'qa-forge.project.json');
  if (!entry) throw new Error('qa-forge.project.json not found in the repo.');
  let m: ProjectManifest;
  try {
    m = JSON.parse(await gh.getBlobText(p.owner, p.repo, entry.sha));
  } catch {
    throw new Error('qa-forge.project.json in the repo is not valid JSON. Fix it on GitHub first.');
  }
  const next = change(m);
  await gh.commitFiles(p.owner, p.repo, p.defaultBranch, [{ path: 'qa-forge.project.json', content: JSON.stringify(next, null, 2) + '\n' }], message);
  return next;
}

/** G7: the secrets a run needs for its tests that start signed in. */
export const LOGIN_SECRETS = ['TEST_USER_EMAIL', 'TEST_USER_PASSWORD'];

/** What to tell the tester before a run with @auth tests ("" when nothing is missing). */
export function loginNote(loginCases: number, where: 'cloud' | 'local' | 'tab', secrets: string[] | null | undefined): string {
  if (!loginCases) return '';
  const n = `${loginCases} test${loginCases > 1 ? 's' : ''} start${loginCases > 1 ? '' : 's'} signed in with the test account`;
  if (where === 'tab') return `${n}: they run with the runner or on GitHub, not in this Chrome.`;
  if (where === 'local') return `${n}: put TEST_USER_EMAIL and TEST_USER_PASSWORD in the project's .env on this PC, or they are skipped.`;
  if (secrets === undefined) return '';
  if (secrets === null) return `${n}: make sure the repo has the secrets ${LOGIN_SECRETS.join(' and ')}, or they are skipped.`;
  const missing = LOGIN_SECRETS.filter((s) => !secrets.includes(s));
  return missing.length ? `${n}, but the repo has no ${missing.join(' / ')} secret: they will be skipped. Add ${missing.length > 1 ? 'them' : 'it'} in GitHub (only you see the value; QA Forge never does).` : '';
}
