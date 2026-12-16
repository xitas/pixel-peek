// @ts-check
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { defineConfig } = require('@playwright/test');

const PORT = 4173;
const FILE_URL = pathToFileURL(path.join(__dirname, 'index.html')).href;
const SERVER_URL = `http://127.0.0.1:${PORT}/pixel-peek/`;

module.exports = defineConfig({
  testDir: 'tests/browser',
  outputDir: 'test-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? 'line' : 'list',
  timeout: 30000,
  // In CI the whole run stops after 4 minutes with a clear message, before the job's own limit.
  globalTimeout: process.env.CI ? 4 * 60 * 1000 : 0,
  use: {
    locale: 'en-US',
    timezoneId: 'UTC',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
    // No service worker unless a test asks for one: installing it (fetching and
    // caching every app file) would slow every http test. The offline, update
    // and install tests allow it with test.use({ serviceWorkers: 'allow' }).
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'chromium-file', use: { browserName: 'chromium', appUrl: FILE_URL } },
    { name: 'chromium-server', use: { browserName: 'chromium', appUrl: SERVER_URL } },
    { name: 'firefox-file', use: { browserName: 'firefox', appUrl: FILE_URL } },
    { name: 'firefox-server', use: { browserName: 'firefox', appUrl: SERVER_URL } },
  ],
  webServer: {
    command: `node tools/serve.js ${PORT}`,
    url: SERVER_URL,
    reuseExistingServer: !process.env.CI,
  },
});
