// @ts-check
'use strict';
/* Foldable result cards, Expand all and Collapse all, the columns of the file list and compare, remembered after a reload, and Reset layout. */
const { test, expect, payload, openResults, checksSettingsAfterReload } = require('./fixtures.js');
const { FILES } = require('../helpers/rich.js');
const R = require('../helpers/real.js');

/** @type {Record<string, Buffer>} */
const files = {};
test.beforeAll(async () => {
  files.jpeg = Buffer.from(await FILES.jpeg());
});

const open = async (page) => {
  await openResults(page, 'beach.jpg', () => page.setInputFiles('#file-input', payload('beach.jpg', files.jpeg, 'image/jpeg')), { timeout: 15000 });
};
const toggle = (page, card) => page.locator(`article[data-card="${card}"] .card-toggle`);
const openCards = (page) => page.evaluate(() => [...document.querySelectorAll('#results article[data-card]')].filter((a) => a.dataset.open === 'true').map((a) => a.dataset.card).sort());
const ALL = ['basic', 'camera', 'encoding', 'exif', 'gps', 'hidden', 'iptc', 'privacy', 'summary', 'text', 'xmp'];

test('folds cards by mouse and keyboard, expands and collapses all, and remembers the layout', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await open(page);
  // First visit: the privacy report, summary, basic information and GPS are open.
  await expect.poll(() => openCards(page)).toEqual(['basic', 'gps', 'privacy', 'summary']);
  await expect(toggle(page, 'exif')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('article[data-card="exif"] .card-hint')).toHaveText('EXIF · 58 tags');
  await expect(page.locator('article[data-card="exif"] .card-body')).toBeHidden();
  await expect(page.locator('article[data-card="iptc"] .card-hint')).toHaveText('IPTC · 13 fields');

  // Mouse: anywhere on the header.
  await page.locator('article[data-card="exif"] .card-header').click({ position: { x: 300, y: 20 } });
  await expect(toggle(page, 'exif')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#card-exif-body')).toBeVisible();
  // Keyboard: Enter and Space on the title button.
  await toggle(page, 'gps').focus();
  await page.keyboard.press('Enter');
  await expect(toggle(page, 'gps')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#card-gps .gps-map')).toBeHidden();
  await toggle(page, 'camera').focus();
  await page.keyboard.press('Space');
  await expect(toggle(page, 'camera')).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => openCards(page)).toEqual(['basic', 'camera', 'exif', 'privacy', 'summary']);
  expect(await page.evaluate(() => localStorage.getItem('pixel-peek.cards'))).toBe('{"open":["privacy","summary","basic","exif","camera"]}');

  // The next file, and a reload, open with the same cards.
  await page.reload();
  await open(page);
  // Not in chromium-file (see checksSettingsAfterReload: Chromium from file:// sometimes forgets them).
  if (checksSettingsAfterReload()) await expect.poll(() => openCards(page)).toEqual(['basic', 'camera', 'exif', 'privacy', 'summary']);

  await page.getByRole('button', { name: 'Collapse all' }).click();
  await expect.poll(() => openCards(page)).toEqual([]);
  await expect(page.locator('#privacy-list')).toBeHidden();
  await page.getByRole('button', { name: 'Expand all' }).click();
  await expect.poll(() => openCards(page)).toEqual(ALL);

  // Reset layout: the defaults again, and nothing stored for them; its tooltip says what it resets.
  await expect(page.getByRole('button', { name: 'Reset layout' })).toHaveAttribute('title', 'Resets the cards and columns');
  await page.getByRole('button', { name: 'Reset layout' }).click();
  await expect.poll(() => openCards(page)).toEqual(['basic', 'gps', 'privacy', 'summary']);
  expect(await page.evaluate(() => localStorage.getItem('pixel-peek.cards'))).toBeNull();
  // Storage holds settings only.
  expect((await page.evaluate(() => Object.keys(localStorage))).every((k) => ['pixel-peek.theme', 'pixel-peek.clean-options', 'pixel-peek.cards', 'pixel-peek.columns'].includes(k))).toBe(true);
});

test('chooses columns for the file list and compare, on phones too, and remembers them', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  const batch = [payload('beach.jpg', files.jpeg, 'image/jpeg'), payload('plain.png', await R.encode.png())];
  await page.setInputFiles('#file-input', batch);
  await expect(page.locator('#batch')).toHaveAttribute('aria-busy', 'false', { timeout: 15000 });
  const list = page.locator('#batch-list');
  await expect(list.locator('[data-col="size"]').first()).toBeVisible();

  await page.getByText('Columns', { exact: true }).click();
  const menu = page.locator('#columns-options');
  await expect(menu.getByRole('checkbox')).toHaveCount(7);
  await menu.getByRole('checkbox', { name: 'Size' }).uncheck();
  await menu.getByRole('checkbox', { name: 'Camera' }).uncheck();
  await expect(list.locator('th[data-col="size"]')).toBeHidden();
  await expect(list.locator('td[data-col="camera"]').first()).toBeHidden();
  await expect(list.locator('td[data-col="format"]').first()).toBeVisible();
  await expect(list.getByRole('button', { name: 'beach.jpg', exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('pixel-peek.columns'))).toBe('{"shown":["thumbnail","format","privacy","date","location"]}');
  // Esc closes the menu, back on its button.
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(page.locator('#columns-menu summary')).toBeFocused();

  // Compare: the same columns as key details.
  for (const name of ['beach.jpg', 'plain.png']) await page.locator('#batch-rows tr').filter({ hasText: name }).getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Compare 2 selected' }).click();
  const keys = page.locator('#compare-table tbody.key-details tr');
  await expect(keys.locator('th:visible')).toHaveText(['Thumbnail', 'Format', 'Privacy level', 'Date taken', 'Location'].map((t) => new RegExp(`${t}$`)));

  // Phones: hidden columns are left out of the cards too.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(list.locator('td[data-col="size"]').first()).toBeHidden();
  await expect(list.locator('td[data-col="date"]').first()).toBeVisible();

  // Remembered for the next batch, after a reload; Reset layout shows every column again.
  await page.reload();
  await page.setInputFiles('#file-input', batch);
  await expect(page.locator('#batch')).toHaveAttribute('aria-busy', 'false', { timeout: 15000 });
  // Not in chromium-file (see checksSettingsAfterReload: Chromium from file:// sometimes forgets them).
  if (checksSettingsAfterReload()) await expect(list.locator('td[data-col="size"]').first()).toBeHidden();
  await page.getByText('Columns', { exact: true }).click();
  await expect(page.locator('#columns-menu').getByRole('button', { name: 'Reset layout' })).toHaveAttribute('title', 'Resets the cards and columns');
  await page.locator('#columns-menu').getByRole('button', { name: 'Reset layout' }).click();
  await expect(list.locator('td[data-col="size"]').first()).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('pixel-peek.columns'))).toBeNull();
  expect((await page.evaluate(() => Object.keys(localStorage))).every((k) => ['pixel-peek.theme', 'pixel-peek.clean-options', 'pixel-peek.cards', 'pixel-peek.columns'].includes(k))).toBe(true);
});
