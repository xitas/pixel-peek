// @ts-check
'use strict';
/* Foldable result cards, Expand all and Collapse all, the layout remembered after a reload, and Reset layout. */
const { test, expect, payload } = require('./fixtures.js');
const { FILES } = require('../helpers/rich.js');

/** @type {Record<string, Buffer>} */
const files = {};
test.beforeAll(async () => {
  files.jpeg = Buffer.from(await FILES.jpeg());
});

const open = async (page) => {
  await page.setInputFiles('#file-input', payload('beach.jpg', files.jpeg, 'image/jpeg'));
  await expect(page.locator('#results')).toHaveAttribute('aria-busy', 'false', { timeout: 15000 });
};
const toggle = (page, card) => page.locator(`article[data-card="${card}"] .card-toggle`);
const openCards = (page) => page.evaluate(() => [...document.querySelectorAll('#results article[data-card]')].filter((a) => a.dataset.open === 'true').map((a) => a.dataset.card).sort());
const ALL = ['basic', 'camera', 'encoding', 'exif', 'gps', 'hidden', 'iptc', 'privacy', 'summary', 'text', 'xmp'];

test('folds cards by mouse and keyboard, expands and collapses all, and remembers the layout', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await open(page);
  // First visit: the privacy report, summary, basic information and GPS are open.
  expect(await openCards(page)).toEqual(['basic', 'gps', 'privacy', 'summary']);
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
  expect(await openCards(page)).toEqual(['basic', 'camera', 'exif', 'privacy', 'summary']);
  expect(await page.evaluate(() => localStorage.getItem('pixel-peek.cards'))).toBe('{"open":["privacy","summary","basic","exif","camera"]}');

  // The next file, and a reload, open with the same cards.
  await page.reload();
  await open(page);
  expect(await openCards(page)).toEqual(['basic', 'camera', 'exif', 'privacy', 'summary']);

  await page.getByRole('button', { name: 'Collapse all' }).click();
  expect(await openCards(page)).toEqual([]);
  await expect(page.locator('#privacy-list')).toBeHidden();
  await page.getByRole('button', { name: 'Expand all' }).click();
  expect(await openCards(page)).toEqual(ALL);

  // Reset layout: the defaults again, and nothing stored for them.
  await page.getByRole('button', { name: 'Reset layout' }).click();
  expect(await openCards(page)).toEqual(['basic', 'gps', 'privacy', 'summary']);
  expect(await page.evaluate(() => localStorage.getItem('pixel-peek.cards'))).toBeNull();
  // Storage holds settings only.
  expect((await page.evaluate(() => Object.keys(localStorage))).every((k) => ['pixel-peek.theme', 'pixel-peek.clean-options', 'pixel-peek.cards', 'pixel-peek.columns'].includes(k))).toBe(true);
});
