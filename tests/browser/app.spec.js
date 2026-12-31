// @ts-check
'use strict';
const fs = require('node:fs');
const { test, expect, samplePng, payload, openResults } = require('./fixtures.js');
const I = require('../helpers/images.js');

/** @type {string[]} */
let dialogs = [];

test.beforeEach(async ({ page, appUrl }) => {
  // The app must never use alert, confirm or prompt.
  dialogs = [];
  page.on('dialog', (d) => {
    dialogs.push(`${d.type()}: ${d.message()}`);
    d.dismiss().catch(() => {});
  });
  await page.goto(appUrl);
});

test.afterEach(() => {
  expect(dialogs).toEqual([]);
});

test('inspects an uploaded image, previews it and exports JSON', async ({ page }) => {
  await openResults(page, 'holiday.png', () => page.setInputFiles('#file-input', payload('holiday.png', samplePng())));

  await expect(page.locator('#results')).toBeVisible();
  await expect(page.locator('#upload-section')).toBeHidden();
  await expect(page.locator('#results-title')).toHaveText('holiday.png');
  await expect(page.locator('#results-title')).toBeFocused();

  // Preview decoded and sampled with the canvas.
  await expect(page.locator('#preview-img')).toHaveJSProperty('naturalWidth', 12);
  await expect(page.locator('#card-encoding')).toContainText('Pixel analysis');

  for (const id of ['#card-basic', '#card-exif', '#card-camera', '#card-gps', '#card-xmp', '#card-text']) {
    await expect(page.locator(id)).toBeVisible();
  }
  await expect(page.locator('#card-gps .notice-warn')).toBeVisible();
  // Text from the file is shown as text, never parsed as HTML.
  await expect(page.locator('#card-text')).toContainText('<img src=x onerror=alert(1)>');
  await expect(page.locator('#card-text img')).toHaveCount(0);

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download-json-btn')]);
  expect(download.suggestedFilename()).toBe('holiday-metadata.json');
  const json = JSON.parse(fs.readFileSync(/** @type {string} */ (await download.path()), 'utf8'));
  expect(json.image).toMatchObject({ format: 'PNG', width: 12, height: 8 });
  expect(json.camera.make).toBe('TestCam');
  expect(json.gps.latitude).toBeCloseTo(48.858, 3);
  expect(json.pixelAnalysis.sampledAt).toBe('12 × 8 px');

  await page.click('#remove-btn');
  await expect(page.locator('#upload-section')).toBeVisible();
  await expect(page.locator('#results')).toBeHidden();
  await expect(page.locator('#browse-btn')).toBeFocused();
});

test('accepts a file dropped anywhere on the page', async ({ page }) => {
  const b64 = Buffer.from(samplePng()).toString('base64');
  const dataTransfer = await page.evaluateHandle((data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'dropped.png', { type: 'image/png' }));
    return dt;
  }, b64);

  await page.dispatchEvent('footer', 'dragenter', { dataTransfer });
  await expect(page.locator('#drag-overlay')).toBeVisible();
  await page.dispatchEvent('footer', 'drop', { dataTransfer });
  await expect(page.locator('#drag-overlay')).toBeHidden();
  await expect(page.locator('#results-title')).toHaveText('dropped.png');
});

test('explains rejected and unsupported files', async ({ page }) => {
  await page.setInputFiles('#file-input', payload('notes.txt', 'hello', 'text/plain'));
  await expect(page.locator('#upload-error')).toBeVisible();
  await expect(page.locator('#upload-error-text')).toContainText("isn't a supported format");

  await page.setInputFiles('#file-input', payload('clip.png', Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom0000mp41isom')])));
  await expect(page.locator('#upload-error-text')).toHaveText("Video and other MP4-type files aren't supported. PixelPeek can read JPEG, PNG, WebP, GIF, TIFF, HEIC and AVIF images.");
  await expect(page.locator('#results')).toBeHidden();

  await page.click('#error-dismiss');
  await expect(page.locator('#upload-error')).toBeHidden();
});

test('works with the keyboard only', async ({ page }) => {
  await page.keyboard.press('Tab');
  await expect(page.locator('.skip-link')).toBeFocused();
  for (let i = 0; i < 5; i++) {
    if (await page.locator('#browse-btn').evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(page.locator('#browse-btn')).toBeFocused();

  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')]);
  await chooser.setFiles(payload('keys.png', samplePng()));
  await expect(page.locator('#results-title')).toBeFocused();

  await page.keyboard.press('Tab');
  await expect(page.locator('#replace-btn')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#remove-btn')).toBeFocused();

  // The EXIF card starts folded: unfold it from its title, then open the raw tags.
  await page.locator('#card-exif .card-toggle').focus();
  await page.keyboard.press('Enter');
  const details = page.locator('#card-exif details.raw-tags');
  await details.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(details).toHaveAttribute('open', '');

  await page.locator('#remove-btn').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#browse-btn')).toBeFocused();
});

test('fits a 390 px phone screen without horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await overflow()).toBe(0);
  await page.setInputFiles('#file-input', payload('a-very-long-file-name-without-any-spaces-at-all-to-wrap.png', samplePng()));
  await expect(page.locator('#results')).toBeVisible();
  await page.locator('details.raw-tags').evaluateAll((els) => els.forEach((d) => d.setAttribute('open', '')));
  expect(await overflow()).toBe(0);
});

test('fits 320 px, with the PixelStudio line in the footer, and asks no other site for anything', async ({ page, appUrl }) => {
  const outside = [];
  page.on('request', (r) => {
    if (!/^(file|blob|data):/.test(r.url()) && new URL(r.url()).origin !== new URL(appUrl).origin) outside.push(r.url());
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.reload();
  const note = page.locator('.footer-note');
  await note.scrollIntoViewIfNeeded();
  await expect(note).toBeVisible();
  const link = note.getByRole('link', { name: 'PixelStudio (opens in a new tab)' });
  await expect(link).toHaveAttribute('href', 'https://xitas.github.io/pixelstudio/#inspect');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  const box = await note.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  expect(outside).toEqual([]);
});

test('words a single tag correctly and does not call plain TIFF tags EXIF', async ({ page }) => {
  const software = { tag: 0x0131, type: I.T.ASCII, value: 'App' };
  await page.setInputFiles('#file-input', payload('one.png', I.png({ before: [I.P.exif(I.tiff({ ifd0: [software] }))] })));
  await expect(page.locator('#card-exif .badge')).toHaveText('1 tag');
  await expect(page.locator('#card-exif summary')).toHaveText('Show the raw tag');
  await page.setInputFiles('#file-input', payload('scan.tif', I.tiff({ ifd0: [software, { tag: 0x0100, type: I.T.SHORT, value: 1 }] }), 'image/tiff'));
  await expect(page.locator('#card-exif h3')).toHaveText('TIFF tags');
  await expect(page.locator('#live-region')).toContainText('No EXIF metadata found');
});
