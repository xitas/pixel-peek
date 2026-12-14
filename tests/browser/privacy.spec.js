// @ts-check
'use strict';
/* The privacy report, hidden data, and removing metadata, in a real page. */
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
  files.avif = await R.encode.avif(48, 32, { exif: { IFD0: { Make: 'SharpCam', Artist: 'Ann Example' } } });
  files.heic = Buffer.from(require('../helpers/heif.js').cameraHeic());
});

test.beforeEach(async ({ page, appUrl }) => {
  await page.goto(appUrl);
});

/** Open a file and wait for every check, including the hidden data. */
const open = async (page, name, data, mime = 'image/jpeg') => {
  await page.setInputFiles('#file-input', payload(name, data, mime));
  await expect(page.locator('#results-title')).toHaveText(name);
  await expect(page.locator('#results')).toHaveAttribute('aria-busy', 'false', { timeout: 15000 });
};

const finding = (page, title) => page.locator('#privacy-list .finding').filter({ hasText: title });

test('reports what a file reveals, with the thumbnail warning and hidden data', async ({ page }) => {
  await open(page, 'beach.jpg', files.jpeg);
  await expect(page.locator('#privacy-summary')).toHaveText('5 High · 9 Medium · 3 Info');
  await expect(finding(page, 'GPS location').locator('.level')).toHaveText('High');
  await expect(finding(page, 'Place names')).toContainText('(Ribeira, Porto, Norte, Portugal)');
  await expect(finding(page, 'Embedded thumbnail differs')).toContainText('The embedded thumbnail shows a different picture. It may reveal what was cropped out');
  await expect(finding(page, 'Exact capture date and time').locator('.level')).toHaveText('Medium');
  await expect(finding(page, 'Color profile').locator('.level')).toHaveText('Info');
  await expect(page.locator('#privacy-note')).toHaveText('These checks look for common metadata. Other hidden data may exist.');
  await expect(page.locator('#privacy-checking')).toHaveText('');
  await expect(page.locator('#card-iptc')).toContainText('Keywordsboats, harbour, evening');

  const hidden = page.locator('#card-hidden');
  await expect(hidden.locator('.thumb')).toHaveCount(3);
  await expect(hidden.locator('.thumb-differs')).toHaveCount(3);
  for (const img of await hidden.locator('.thumb img').all()) await expect(img).toHaveJSProperty('complete', true);
  expect(await hidden.locator('.thumb img').first().evaluate((i) => /** @type {HTMLImageElement} */ (i).naturalWidth)).toBe(40);
  await expect(hidden).toContainText('Unspecified image (often a depth or gain map)');
  await expect(hidden).toContainText('looks like ZIP archive (not opened)');
  await expect(hidden).toContainText('APP4 (Meta)');
});

test('a preset cleans, downloads name-clean.ext and shows the cleaned report', async ({ page }) => {
  await open(page, 'beach.jpg', files.jpeg);
  await page.getByRole('button', { name: 'Remove location only' }).click();
  await expect(page.getByRole('button', { name: 'Remove location only' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('checkbox', { name: /^Location/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /^Dates/ })).not.toBeChecked();

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#clean-btn')]);
  expect(download.suggestedFilename()).toBe('beach-clean.jpg');
  const cleaned = fs.readFileSync(/** @type {string} */ (await download.path()));
  const result = await MD.analyze(Uint8Array.from(cleaned).buffer);
  expect(result.gps).toBeNull();
  expect(result.exif.fields.make).toBe('TestCam');
  expect([result.iptc.fields.city, result.iptc.fields.title]).toEqual([null, 'Harbour at dusk']);
  const [a, b] = [await R.decode(files.jpeg), await R.decode(cleaned)];
  expect(b.data.equals(a.data)).toBe(true);

  await expect(page.locator('#clean-result')).toBeVisible();
  await expect(page.locator('#removed-list')).toContainText('EXIF: GPSLatitude');
  await expect(page.locator('#removed-list .saved')).toContainText('bytes saved');
  await expect(page.locator('#clean-findings')).not.toContainText('GPS location');
  await expect(page.locator('#clean-findings')).toContainText('Camera and lens serial numbers');
  // Changing a box leaves the preset.
  await page.getByRole('checkbox', { name: /^Dates/ }).check();
  await expect(page.getByRole('button', { name: 'Remove location only' })).toHaveAttribute('aria-pressed', 'false');
});

test('P3: the GPS notice links to Remove location', async ({ page }) => {
  await open(page, 'beach.jpg', files.jpeg);
  await page.locator('#card-gps').getByRole('button', { name: 'Remove location' }).click();
  await expect(page.locator('#remove-title')).toBeFocused();
  await expect(page.getByRole('button', { name: 'Remove location only' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#live-region')).toContainText('Remove location only is selected');
});

test('removing metadata works with the keyboard only', async ({ page }) => {
  await open(page, 'beach.jpg', files.jpeg);
  await page.getByRole('button', { name: 'Remove personal details' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Remove personal details' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('checkbox', { name: /^XMP/ }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('checkbox', { name: /^XMP/ })).toBeChecked();
  await page.locator('#clean-btn').focus();
  const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
  expect(download.suggestedFilename()).toBe('beach-clean.jpg');
  await expect(page.locator('#clean-result')).toBeVisible();
});

test('a clean file reveals nothing personal, and TIFF says it cannot be cleaned', async ({ page }) => {
  await open(page, 'plain.png', await R.encode.png(), 'image/png');
  await expect(page.locator('#privacy-summary')).toHaveText('No personal details found.');
  await expect(page.locator('#clean-btn')).toBeEnabled();
  await open(page, 'scan.tif', files.tiff, 'image/tiff');
  await expect(page.locator('#remove-unsupported')).toHaveText("Cleaning TIFF files isn't supported yet.");
  await expect(page.locator('#clean-btn')).toBeDisabled();
});

test('HEIC and AVIF are read and reported, and say they cannot be cleaned yet', async ({ page }) => {
  await open(page, 'photo.avif', files.avif, 'image/avif');
  await expect(page.locator('#preview-img')).toBeVisible();
  await expect(page.locator('#card-basic')).toContainText('AVIF (.avif)');
  await expect(finding(page, 'Owner, artist or author names')).toContainText('artist: Ann Example');
  await expect(page.locator('#remove-unsupported')).toHaveText("Cleaning AVIF files isn't supported yet: it means rewriting where each part of the file lies.");
  await expect(page.locator('#clean-btn')).toBeDisabled();

  await open(page, 'camera.heic', files.heic, 'image/heic');
  await expect(page.locator('#preview-problem')).toHaveText("Most browsers can't display HEIC images; Safari can. The metadata was still read from the file.");
  await expect(page.locator('#card-encoding')).toContainText('Grid of 2 × 2 tiles, each 256 × 256');
  await expect(finding(page, 'GPS location').locator('.level')).toHaveText('High');
  await expect(page.locator('#card-hidden')).toContainText('Depth map, 128 × 128');
  await expect(page.locator('#card-hidden .thumb-missing')).toHaveText("This browser can't show it");
});
