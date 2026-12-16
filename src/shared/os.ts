/**
 * Phase 3.8: setup text for the tester's own computer (Windows, macOS or Linux), not only PowerShell.
 * The runner (runner/install.mjs) already registers itself on all three.
 */
export type Os = 'win' | 'mac' | 'linux';

export function osFrom(userAgent: string): Os {
  if (/Windows/i.test(userAgent)) return 'win';
  if (/Mac OS X|Macintosh|CrOS/i.test(userAgent)) return /CrOS/i.test(userAgent) ? 'linux' : 'mac';
  return 'linux';
}
export const currentOs = (): Os => osFrom(typeof navigator === 'undefined' ? '' : navigator.userAgent);

/** Where the tester types commands. */
export const terminalName = (os: Os): string => (os === 'win' ? 'PowerShell' : os === 'mac' ? 'Terminal' : 'a terminal');

/** The double-click installer in the unzipped QA Forge folder (none on Linux: run the command there). */
export const runnerInstaller = (os: Os): string | null => (os === 'win' ? 'Install QA Forge Runner' : os === 'mac' ? 'Install QA Forge Runner.command' : null);

/** The exact command that registers the runner for this copy of the extension. */
export function runnerInstallCommand(os: Os, extDir: string, extId: string): string {
  if (!extDir) return os === 'win' ? `node runner\\install.mjs ${extId}` : `node runner/install.mjs ${extId}`;
  if (os === 'win') return `cd "${extDir.replace(/\//g, '\\')}"; node runner/install.mjs ${extId}`;
  return `cd '${extDir.replace(/'/g, `'\\''`)}' && node runner/install.mjs ${extId}`;
}

/** Install commands for the coding agents (official ones from their guides). */
export function agentInstallCommand(agent: 'claude' | 'codex', os: Os): string {
  if (agent === 'codex') return 'npm i -g @openai/codex';
  return os === 'win' ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash';
}
