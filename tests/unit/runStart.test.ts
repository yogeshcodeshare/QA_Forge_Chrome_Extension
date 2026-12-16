import { describe, expect, it } from 'vitest';
import { GitHubError } from '../../src/core/github';
import { cloudStartError } from '../../src/sidepanel/runStart';

// Phase 3.6: one copy of "start the workflow" errors for the consent box and Run again
describe('GitHub Actions start errors', () => {
  const p = { id: 'tester/shop-tests', defaultBranch: 'main' };
  it('explains an old workflow, missing rights or a missing workflow file', () => {
    expect(cloudStartError(new GitHubError(422, 'Unexpected inputs provided: ["browsers"]', 'GH_HTTP'), p)).toMatch(/older than QA Forge's browser choice.*tester\/shop-tests/);
    expect(cloudStartError(new GitHubError(403, 'Resource not accessible', 'GH_AUTH'), p)).toMatch(/refused.*\(403\).*Actions: read & write.*main/);
    expect(cloudStartError(new GitHubError(404, 'Not Found', 'GH_NOT_FOUND'), p)).toMatch(/\(404\)/);
    expect(cloudStartError(new Error('network down'), p)).toBe('network down');
  });
});
