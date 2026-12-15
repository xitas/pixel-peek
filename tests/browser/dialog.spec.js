// @ts-check
'use strict';
/* The Remove metadata dialog: presets, Customize, the live preview, cleaning, the result, the keyboard and remembering. */
const fs = require('node:fs');
const { test, expect, payload } = require('./fixtures.js');
const { FILES } = require('../helpers/rich.js');
const R = require('../helpers/real.js');
const MD = require('../helpers/load.js').metadata();

/** @type {Record<string, Buffer>} */
const files = {};
test.beforeAll(async () => {
  files.jpeg = Buffer.from(await FILES.jpeg());
  files.tiff = await R.encode.tiff();
});

test.beforeEach(async ({ page, appUrl }) => {
  await page.goto(appUrl);
});

const open = async (page, name = 'beach.jpg', data = files.jpeg, mime = 'image/jpeg') => {
  await page.setInputFiles('#file-input', payload(name, data, mime));
  await expect(page.locator('#results-title')).toHaveText(name);
  await expect(page.locator('#results')).toHaveAttribute('aria-busy', 'false', { timeout: 15000 });
};
const dialog = (page) => page.getByRole('dialog', { name: 'Remove metadata' });
const radio = (page, name) => dialog(page).getByRole('radio', { name: new RegExp(`^${name}`) });
const storedKeys = (page) => page.evaluate(() => Object.keys(localStorage).sort());

test('a preset, Customize and the live preview; download, the result, and the cleaned report', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Remove metadata…' }).click();
  const d = dialog(page);
  await expect(d).toBeVisible();
  await expect(d).toHaveAccessibleDescription("Only metadata is removed: the image itself isn't changed or re-compressed.");
  await expect(radio(page, 'Remove personal details')).toBeChecked();
  await expect(page.locator('#clean-preview')).toHaveText(/^Will remove: GPS location, place names, camera serial number, camera make and model, maker notes, 6 dates, 7 names/);

  await d.getByText('Remove location only').click();
  await expect(radio(page, 'Remove location only')).toBeChecked();
  await expect(page.locator('#clean-preview')).toHaveText('Will remove: GPS location, place names.');
  // Customize: a checkbox makes it Custom, and back again matches the preset.
  await expect(d.getByRole('checkbox', { name: /^Dates/ })).toBeHidden();
  await d.locator('#clean-customize > summary').click();
  await d.getByRole('checkbox', { name: /^Dates/ }).check();
  await expect(radio(page, 'Custom')).toBeChecked();
  await expect(page.locator('#clean-preview')).toHaveText('Will remove: GPS location, place names, 6 dates.');
  await d.getByRole('checkbox', { name: /^Dates/ }).uncheck();
  await expect(radio(page, 'Remove location only')).toBeChecked();

  const [download] = await Promise.all([page.waitForEvent('download'), d.getByRole('button', { name: 'Download clean copy' }).click()]);
  expect(download.suggestedFilename()).toBe('beach-clean.jpg');
  const cleaned = fs.readFileSync(/** @type {string} */ (await download.path()));
  const result = await MD.analyze(Uint8Array.from(cleaned).buffer);
  expect([result.gps, result.exif.fields.make, result.iptc.fields.city]).toEqual([null, 'TestCam', null]);
  const [a, b] = [await R.decode(files.jpeg), await R.decode(cleaned)];
  expect(b.data.equals(a.data)).toBe(true);

  // The result: what was removed, the bytes saved, Download again.
  await expect(page.locator('#removed-list')).toContainText('EXIF: GPSLatitude');
  await expect(page.locator('#removed-list .saved')).toContainText('bytes saved');
  await expect(d.getByRole('button', { name: 'Download clean copy' })).toBeHidden();
  const [again] = await Promise.all([page.waitForEvent('download'), d.getByRole('button', { name: 'Download again' }).click()]);
  expect(again.suggestedFilename()).toBe('beach-clean.jpg');

  // View report of the cleaned file: the dialog closes and the cleaned file is shown.
  await d.getByRole('button', { name: 'View report of the cleaned file' }).click();
  await expect(d).toBeHidden();
  await expect(page.locator('#results-title')).toHaveText('beach-clean.jpg');
  await expect(page.locator('#results')).toHaveAttribute('aria-busy', 'false', { timeout: 15000 });
  await expect(page.locator('#privacy-list')).not.toContainText('GPS location');
  await expect(page.locator('#privacy-list')).toContainText('Camera and lens serial numbers');
});

test('by keyboard: focus moves in, stays inside, and goes back; Esc and Cancel close it', async ({ page }) => {
  await open(page);
  const opener = page.getByRole('button', { name: 'Remove metadata…' });
  await opener.focus();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible();
  await expect(radio(page, 'Remove personal details')).toBeFocused();
  // Arrow keys move between the presets.
  await page.keyboard.press('ArrowUp');
  await expect(radio(page, 'Remove location only')).toBeChecked();
  // Tab never leaves the dialog.
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement && !!document.activeElement.closest('#clean-dialog'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect(opener).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible();
  await expect(radio(page, 'Remove location only')).toBeChecked();
  await dialog(page).getByRole('button', { name: 'Cancel' }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeHidden();
  await expect(opener).toBeFocused();
  // Space on a checkbox, then download by keyboard.
  await page.keyboard.press('Enter');
  await page.locator('#clean-customize > summary').click();
  await dialog(page).getByRole('checkbox', { name: /^XMP/ }).focus();
  await page.keyboard.press('Space');
  await expect(radio(page, 'Custom')).toBeChecked();
  await dialog(page).getByRole('button', { name: 'Download clean copy' }).focus();
  const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
  expect(download.suggestedFilename()).toBe('beach-clean.jpg');
});

test('the GPS card opens it with Remove location only; the choice is remembered, as a setting only', async ({ page, appUrl }) => {
  await open(page);
  const gpsButton = page.locator('#card-gps').getByRole('button', { name: 'Remove location' });
  await gpsButton.click();
  await expect(radio(page, 'Remove location only')).toBeChecked();
  await expect(page.locator('#clean-preview')).toHaveText('Will remove: GPS location, place names.');
  await page.keyboard.press('Escape');
  await expect(gpsButton).toBeFocused();
  expect(await storedKeys(page)).toEqual([], 'opening it from the GPS card changes no setting');

  await page.click('#open-clean-btn');
  await dialog(page).getByText('Remove everything').click();
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => localStorage.getItem('pixel-peek.clean-options'))).toBe('{"preset":"everything"}');

  await page.goto(appUrl);
  await open(page);
  await page.click('#open-clean-btn');
  await expect(radio(page, 'Remove everything')).toBeChecked();
  expect((await storedKeys(page)).every((k) => ['pixel-peek.clean-options', 'pixel-peek.cards', 'pixel-peek.columns', 'pixel-peek.theme'].includes(k))).toBe(true);
});

test('TIFF says it cannot be cleaned, and a clean file can be', async ({ page }) => {
  await open(page, 'scan.tif', files.tiff, 'image/tiff');
  await page.click('#open-clean-btn');
  await expect(page.locator('#clean-note')).toHaveText("Cleaning TIFF files isn't supported yet.");
  await expect(page.locator('#clean-btn')).toBeDisabled();
  await page.keyboard.press('Escape');
  await open(page, 'plain.png', await R.encode.png(), 'image/png');
  await page.click('#open-clean-btn');
  await expect(page.locator('#clean-preview')).toHaveText('None of the selected details are in this file.');
  await expect(page.locator('#clean-btn')).toBeEnabled();
});

test('fills a phone screen with its buttons in view, and does not animate with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 640 });
  await open(page);
  await page.click('#open-clean-btn');
  await page.locator('#clean-customize > summary').click();
  const box = await dialog(page).boundingBox();
  expect([box.x, box.y, box.width, box.height]).toEqual([0, 0, 390, 640]);
  // Customize makes the content taller than the screen; the buttons stay visible.
  await expect(page.getByRole('button', { name: 'Download clean copy' })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 });
  expect(await dialog(page).evaluate((d) => getComputedStyle(d).animationName)).toBe('none');
});
