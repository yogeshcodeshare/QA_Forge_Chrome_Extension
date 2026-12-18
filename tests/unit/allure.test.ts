import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { allureFromArtifact } from '../../src/core/runs';

describe('Allure report from the run artifact (Phase 4b)', () => {
  it('finds the one-file HTML and the PDF', () => {
    // Arrange
    const zip = zipSync({ 'results/results.json': strToU8('{}'), 'allure-report/index.html': strToU8('<html>allure</html>'), 'allure-report/LEGO-KSA-Test-Report.pdf': strToU8('%PDF-1.7'), 'allure-report/summary.json': strToU8('{}') });
    // Act
    const f = allureFromArtifact(zip);
    // Assert
    expect(f.html?.name).toBe('index.html');
    expect(new TextDecoder().decode(f.html!.bytes)).toContain('allure');
    expect(f.pdf?.name).toBe('LEGO-KSA-Test-Report.pdf');
  });

  it('an older project without Allure gives nothing', () => {
    // Arrange
    const zip = zipSync({ 'results/results.json': strToU8('{}'), 'playwright-report/index.html': strToU8('<html></html>') });
    // Act
    const f = allureFromArtifact(zip);
    // Assert
    expect(f).toEqual({});
  });
});
