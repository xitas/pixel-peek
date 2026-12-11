// @ts-check
/*
 * Golden before/after check for refactors (not part of the regular suites).
 *   npm run golden:record   – generate the corpus, record JSON exports, error
 *                             messages and screenshots into scratch/golden/
 *   npm run golden:compare  – compare the current app against the recording
 * Everything lives in scratch/ (gitignored).
 */
const path = require('node:path');
const { defineConfig } = require('@playwright/test');

const ROOT = path.resolve(__dirname, '..');

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: 'golden.spec.js',
  globalSetup: require.resolve('./golden.setup.js'),
  outputDir: path.join(ROOT, 'scratch', 'golden', 'results'),
  snapshotPathTemplate: path.join(ROOT, 'scratch', 'golden', 'snapshots', '{projectName}', '{arg}{ext}'),
  fullyParallel: false,
  workers: 2,
  reporter: 'list',
  timeout: 120000,
  expect: { toHaveScreenshot: { threshold: 0, maxDiffPixels: 0, animations: 'disabled' } },
  use: {
    locale: 'en-US',
    timezoneId: 'UTC',
    reducedMotion: 'reduce',
    colorScheme: 'light',
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
  ],
});
