// @ts-check
/* Browser tests with large files, generated at test time; part of npm run test:slow. */
const base = require('./playwright.config.js');

module.exports = {
  ...base,
  testDir: 'tests/browser-slow',
  timeout: 60000,
  // One browser at a time, so that timings measure the page, not a busy computer.
  workers: 1,
};
