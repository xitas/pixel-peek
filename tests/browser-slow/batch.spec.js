// @ts-check
'use strict';
/* A full batch: 200 small files read, listed, cleaned into one ZIP and exported, with the page responsive; and the limit. */
const fs = require('node:fs');
const { test, expect, payload } = require('../browser/fixtures.js');
const I = require('../helpers/images.js');
const { unzip } = require('../helpers/unzip.js');

test('reads, cleans and exports 200 files, and leaves out the 201st', async ({ page, appUrl }) => {
  // The download path, which keeps every cleaned file until the end: the heavier of the two.
  await page.addInitScript(() => {
    delete (/** @type {any} */ (window)).showSaveFilePicker;
  });
  await page.goto(appUrl);
  const exif = I.cameraExif({ thumbnail: Uint8Array.of(0xff, 0xd8, 0xff, 0xd9) });
  const files = Array.from({ length: 201 }, (_, i) => {
    const name = `photo-${String(i).padStart(3, '0')}`;
    return i % 2
      ? payload(`${name}.png`, I.png({ before: [I.P.exif(exif)] }))
      : payload(`${name}.jpg`, I.jpeg([I.J.exif(exif), I.J.sof()]), 'image/jpeg');
  });
  await page.setInputFiles('#file-input', files);
  await expect(page.locator('#batch-limit')).toHaveText('Only the first 200 of 201 files were added: a batch holds up to 200 files and 2 GB in all.');
  await expect(page.locator('#batch-title')).toHaveText('200 files');

  // Frames keep coming while the batch is read.
  const longest = await page.evaluate(async () => {
    let last = performance.now();
    let worst = 0;
    const batch = /** @type {HTMLElement} */ (document.querySelector('#batch'));
    await new Promise((resolve) => {
      const frame = () => {
        const now = performance.now();
        worst = Math.max(worst, now - last);
        last = now;
        if (batch.getAttribute('aria-busy') === 'false') resolve(null);
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    return worst;
  });
  expect(longest).toBeLessThan(500);
  await expect(page.locator('#batch-rows tr')).toHaveCount(200);
  await expect(page.locator('#batch-rows .level-high')).toHaveCount(200);

  await page.getByRole('button', { name: 'Clean all…' }).click();
  const [zip] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByRole('button', { name: 'Download clean copies (ZIP)' }).click()]);
  const { bad, entries } = unzip(fs.readFileSync(/** @type {string} */ (await zip.path())));
  expect(bad).toBeNull();
  expect(entries).toHaveLength(200);
  expect(entries.filter((e) => /^photo-\d{3}-clean\.(png|jpg)$/.test(e.name))).toHaveLength(200);
  await expect(page.locator('#clean-status')).toHaveText('Downloaded pixelpeek-cleaned.zip: 200 cleaned files.');

  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  const [csv] = await Promise.all([page.waitForEvent('download'), page.click('#batch-csv-btn')]);
  expect(fs.readFileSync(/** @type {string} */ (await csv.path()), 'utf8').trim().split('\r\n')).toHaveLength(201);
});
