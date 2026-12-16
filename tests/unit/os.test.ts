import { describe, expect, it } from 'vitest';
import { agentInstallCommand, osFrom, runnerInstallCommand, runnerInstaller, terminalName } from '../../src/shared/os';

// Phase 3.8: setup text for Windows, macOS and Linux
describe('setup text per computer', () => {
  it('knows the computer from Chrome', () => {
    expect(osFrom('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131')).toBe('win');
    expect(osFrom('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131')).toBe('mac');
    expect(osFrom('Mozilla/5.0 (X11; Linux x86_64) Chrome/131')).toBe('linux');
  });
  it('runner command: PowerShell on Windows, sh on macOS / Linux (paths with spaces and quotes)', () => {
    expect(runnerInstallCommand('win', 'C:/QA Forge/ext', 'abc')).toBe('cd "C:\\QA Forge\\ext"; node runner/install.mjs abc');
    expect(runnerInstallCommand('mac', "/Users/me/QA's Forge", 'abc')).toBe("cd '/Users/me/QA'\\''s Forge' && node runner/install.mjs abc");
    expect(runnerInstallCommand('linux', '', 'abc')).toBe('node runner/install.mjs abc');
    expect(runnerInstallCommand('win', '', 'abc')).toBe('node runner\\install.mjs abc');
  });
  it('names the terminal, the double-click installer and the agent install command', () => {
    expect(terminalName('win')).toBe('PowerShell');
    expect(terminalName('mac')).toBe('Terminal');
    expect(runnerInstaller('linux')).toBeNull();
    expect(runnerInstaller('mac')).toMatch(/\.command$/);
    expect(agentInstallCommand('claude', 'mac')).toMatch(/install\.sh \| bash$/);
    expect(agentInstallCommand('claude', 'win')).toMatch(/install\.ps1/);
  });
});
