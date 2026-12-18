// Allure 3 report settings (npm run report:allure). Node only, no Java. Results come from allure-playwright
// (see playwright.config.ts); the report is one HTML file that opens anywhere, also from QA Forge.
import { readFileSync } from 'node:fs';

const project = (() => {
  try {
    return JSON.parse(readFileSync('qa-forge.project.json', 'utf8')).project?.name ?? '';
  } catch {
    return '';
  }
})();
const reportName = `${project || 'Project'} test report`;

export default {
  name: reportName,
  output: './allure-report',
  plugins: {
    awesome: {
      options: { reportName, singleFile: true, reportLanguage: 'en', stepTreeExpansion: 'expand_failed_only', groupBy: ['suite', 'subSuite'] },
    },
  },
};
