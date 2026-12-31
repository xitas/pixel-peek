// @ts-check
'use strict';
const { test, expect, checksSettingsAfterReload } = require('./fixtures.js');

const background = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const themeColor = (page) => page.locator('meta[name="theme-color"]').getAttribute('content');
const LIGHT = ['rgb(255, 255, 255)', '#ffffff'];
const DARK = ['rgb(28, 28, 28)', '#1c1c1c'];
const shown = async (page) => [await background(page), await themeColor(page)];

test('switches between system, light and dark, remembers it and never flashes', async ({ page, appUrl }) => {
  /** @type {string[]} */
  const violations = [];
  page.on('console', (m) => /content security policy/i.test(m.text()) && violations.push(m.text()));
  // Record the theme as soon as <body> exists, which is before anything is painted.
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    new MutationObserver((_, observer) => {
      if (!document.body) return;
      w.themeAtBody = document.documentElement.dataset.theme;
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  const atBody = () => page.evaluate(() => /** @type {any} */ (window).themeAtBody);
  const stored = () => page.evaluate(() => JSON.stringify({ ...localStorage }));

  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(appUrl);
  expect(await atBody()).toBe('dark');
  await expect.poll(() => shown(page)).toEqual(DARK);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => shown(page)).toEqual(LIGHT);
  expect(await stored()).toBe('{}');

  // Keyboard: the switch is one tab stop, arrows choose.
  await page.getByRole('radio', { name: 'System' }).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked();
  await expect.poll(() => shown(page)).toEqual(DARK);
  expect(await stored()).toBe('{"pixel-peek.theme":"dark"}');

  await page.reload();
  // Not in chromium-file (see checksSettingsAfterReload: Chromium from file:// sometimes forgets them).
  if (checksSettingsAfterReload()) {
    expect(await atBody()).toBe('dark');
    await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked();
    await expect.poll(() => shown(page)).toEqual(DARK);
  }

  await page.getByRole('radio', { name: 'System' }).check({ force: true });
  await expect.poll(() => shown(page)).toEqual(LIGHT);
  expect(await stored()).toBe('{}');
  expect(violations).toEqual([]);
});

test('works when storage is blocked', async ({ page, appUrl }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });
  });
  await page.goto(appUrl);
  await page.getByRole('radio', { name: 'Dark' }).check({ force: true });
  await expect.poll(() => shown(page)).toEqual(DARK);
});
