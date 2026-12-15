// @ts-check
/* Browser tests with large files, generated at test time; part of npm run test:slow. */
const base = require('./playwright.config.js');

module.exports = {
  ...base,
  testDir: 'tests/browser-slow',
  timeout: 60000, // per test: a stuck test fails after a minute (twice, with the retry)
  // In CI the whole run stops after 3 minutes with a clear message, before the job's own limit.
  globalTimeout: process.env.CI ? 3 * 60 * 1000 : 0,
  // One browser at a time, so that timings measure the page, not a busy computer.
  workers: 1,
  // Timings can suffer from whatever else the computer does; a real freeze fails the retry too.
  retries: 1,
};
