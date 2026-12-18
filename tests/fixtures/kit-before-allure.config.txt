import { defineConfig, devices } from '@playwright/test';
import { env } from './src/config/env';

const isCI = !!process.env.CI;

// The browsers a run uses. QA_BROWSERS (set by QA Forge, e.g. "chromium,mobile-safari") runs every chosen test in
// each of them. Without it: Desktop Chrome, plus Mobile Chrome for tests tagged @mobile.
// PW_CHANNEL=chrome runs the Chrome ones in the installed Google Chrome (QA Forge Runner sets it when Playwright's
// own Chromium can't start on a PC, or when you choose "Use my installed Chrome").
const channel = process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {};
const BROWSERS = {
  chromium: { ...devices['Desktop Chrome'], ...channel },
  'mobile-chrome': { ...devices['Pixel 7'], ...channel },
  webkit: devices['Desktop Safari'],
  'mobile-safari': devices['iPhone 14'],
  firefox: devices['Desktop Firefox'],
};
type Browser = keyof typeof BROWSERS;
const chosen = (process.env.QA_BROWSERS ?? '')
  .split(',')
  .map((b) => b.trim())
  .filter((b): b is Browser => b in BROWSERS);

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 1,
  workers: isCI ? 2 : undefined,
  timeout: 60_000,
  expect: { timeout: 10_000 },

  // results/results.json is what the QA Forge extension reads back.
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['json', { outputFile: 'results/results.json' }],
  ],

  use: {
    baseURL: env.baseUrl,
    locale: env.locale,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // PW_VIDEO=off: the QA Forge Runner sets it when Playwright's video recorder (ffmpeg) isn't installed on a PC.
    video: process.env.PW_VIDEO === 'off' ? 'off' : 'retain-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 45_000,
  },

  projects: chosen.length
    ? chosen.map((name) => ({ name, use: BROWSERS[name] }))
    : [
        { name: 'chromium', use: BROWSERS.chromium },
        { name: 'mobile-chrome', use: BROWSERS['mobile-chrome'], grep: /@mobile/ },
      ],
});
