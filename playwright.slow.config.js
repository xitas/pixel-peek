// @ts-check
/* Browser tests with large files, generated at test time; part of npm run test:slow. */
const base = require('./playwright.config.js');

module.exports = {
  ...base,
  testDir: 'tests/browser-slow',
  timeout: 60000,
};
