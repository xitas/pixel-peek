// @ts-check
'use strict';
/* Several files at once: the list, opening a file and going back, compare, clean all into a ZIP, Cancel and the exports. */
const fs = require('node:fs');
const { test, expect, payload } = require('./fixtures.js');
const { FILES } = require('../helpers/rich.js');
const R = require('../helpers/real.js');
const I = require('../helpers/images.js');
const { unzip } = require('../helpers/unzip.js');
const MD = require('../helpers/load.js').metadata();

/** @type {Record<string, Buffer>} */
const data = {};
test.beforeAll(async () => {
  data.jpeg = Buffer.from(await FILES.jpeg());
  data.png = Buffer.from(await FILES.png());
  data.webp = Buffer.from(await FILES.webp(true));
  data.plain = await R.encode.png();
  data.tiff = await R.encode.tiff();
});

const batchFiles = () => [
  payload('beach.jpg', data.jpeg, 'image/jpeg'),
  payload('harbour.png', data.png),
  payload('anim.webp', data.webp, 'image/webp'),
  payload('plain.png', data.plain),
  payload('scan.tif', data.tiff, 'image/tiff'),
  payload('notes.bmp', Buffer.from(`BM${'x'.repeat(40)}`), 'image/bmp'),
];

test.beforeEach(async ({ page, appUrl }) => {
  await page.goto(appUrl);
});

const row = (page, name) => page.locator('#batch-rows tr').filter({ has: page.getByRole('button', { name, exact: true }) });
const read = async (page) => expect(page.locator('#batch')).toHaveAttribute('aria-busy', 'false', { timeout: 30000 });
/** Clean all: open the dialog, then the given preset (by its radio button). */
const openCleanAll = async (page, preset = null) => {
  await page.getByRole('button', { name: 'Clean all…' }).click();
  const d = page.getByRole('dialog', { name: 'Remove metadata from every file' });
  await expect(d).toBeVisible();
  if (preset) await d.getByText(preset, { exact: true }).click();
  return d;
};
const download = async (page, click) => {
  const [d] = await Promise.all([page.waitForEvent('download'), click()]);
  return { name: d.suggestedFilename(), bytes: fs.readFileSync(/** @type {string} */ (await d.path())) };
};

test('lists several files, opens one and goes back, compares them and exports', async ({ page }) => {
  await page.setInputFiles('#file-input', batchFiles());
  await expect(page.locator('#batch-title')).toHaveText('6 files');
  await read(page);
  await expect(page.locator('#results')).toBeHidden();

  await expect(row(page, 'beach.jpg').locator('td')).toContainText(['JPEG', /KB/, 'High', '2024-05-06 07:08:09.123 (UTC+02:00)', 'TestCam Model 7', 'Yes']);
  await expect(row(page, 'plain.png').locator('.level')).toHaveText('Info');
  await expect(row(page, 'plain.png')).toContainText('No');
  await expect(row(page, 'notes.bmp')).toContainText("isn't a supported format");
  await expect(row(page, 'beach.jpg').locator('img.batch-thumb')).toHaveJSProperty('complete', true);

  // Open a file: its full results, then back to the list, where it was.
  await page.getByRole('button', { name: 'harbour.png', exact: true }).click();
  await expect(page.locator('#results-title')).toHaveText('harbour.png');
  await expect(page.locator('#batch')).toBeHidden();
  await expect(page.locator('#card-iptc')).toContainText('Harbour at dusk');
  await page.getByRole('button', { name: 'Back to the list' }).click();
  await expect(page.locator('#batch')).toBeVisible();
  await expect(page.locator('#results')).toBeHidden();
  await expect(page.getByRole('button', { name: 'harbour.png', exact: true })).toBeFocused();

  // Compare two: differing fields marked by an icon and bold, and the option to show only those.
  await expect(page.locator('#compare-btn')).toBeDisabled();
  await row(page, 'beach.jpg').getByRole('checkbox').check();
  await row(page, 'plain.png').getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Compare 2 selected' }).click();
  const table = page.locator('#compare-table');
  await expect(table.locator('thead th')).toHaveText(['Field', 'beach.jpg', 'plain.png']);
  const make = table.locator('tbody tr').filter({ hasText: 'camera › make' });
  await expect(make).toHaveClass(/differs/);
  await expect(make.locator('.differs-icon svg')).toHaveCount(1);
  expect(await make.locator('td').first().evaluate((td) => getComputedStyle(td).fontWeight)).toBe('700');
  const same = table.locator('tbody tr.same');
  expect(await same.count()).toBeGreaterThan(0);
  await page.getByLabel('Show only differences').check();
  await expect(same.first()).toBeHidden();
  await expect(make).toBeVisible();

  // Exports: one JSON of every file, and a CSV summary.
  const json = await download(page, () => page.click('#batch-json-btn'));
  expect(json.name).toBe('pixelpeek-metadata.json');
  const all = JSON.parse(json.bytes.toString('utf8'));
  expect(all.files.map((f) => f.file.name)).toEqual(['beach.jpg', 'harbour.png', 'anim.webp', 'plain.png', 'scan.tif', 'notes.bmp']);
  expect(all.files[0].gps.coordinates).toBe('48.858300, 2.294500');
  expect(all.files[5].problem).toMatch(/isn't a supported format/);
  const csv = await download(page, () => page.click('#batch-csv-btn'));
  expect(csv.name).toBe('pixelpeek-summary.csv');
  const lines = csv.bytes.toString('utf8').replace(/^﻿/, '').trim().split('\r\n');
  expect(lines[0]).toBe('File name,Format,Size (bytes),Highest privacy level,Date taken,Camera,Location,Problem');
  expect(lines[1]).toMatch(/^beach\.jpg,JPEG,\d+,High,2024-05-06 07:08:09\.123 \(UTC\+02:00\),TestCam Model 7,Yes,$/);
  expect(lines).toHaveLength(7);
});

test('accepts several dropped files, and one file still opens straight into its results', async ({ page }) => {
  const b64 = [I.png(), I.gif()].map((u) => Buffer.from(u).toString('base64'));
  const dataTransfer = await page.evaluateHandle((list) => {
    const dt = new DataTransfer();
    list.forEach((d, i) => dt.items.add(new File([Uint8Array.from(atob(d), (c) => c.charCodeAt(0))], i ? 'b.gif' : 'a.png', { type: i ? 'image/gif' : 'image/png' })));
    return dt;
  }, b64);
  await page.dispatchEvent('footer', 'drop', { dataTransfer });
  await expect(page.locator('#batch-title')).toHaveText('2 files');
  await read(page);
  await expect(page.getByRole('button', { name: 'b.gif', exact: true })).toBeVisible();

  await page.setInputFiles('#file-input', payload('one.png', I.png()));
  await expect(page.locator('#results-title')).toHaveText('one.png');
  await expect(page.locator('#batch')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Back to the list' })).toBeHidden();
});

/** As in a browser without showSaveFilePicker (Firefox, Safari): the ZIP is downloaded. */
const withoutSavePicker = async (page, appUrl) => {
  await page.addInitScript(() => {
    delete (/** @type {any} */ (window)).showSaveFilePicker;
  });
  await page.goto(appUrl);
};

/**
 * As in a browser with showSaveFilePicker, the user choosing "chosen.zip": every write
 * is recorded with the progress text at the time, so the test sees the ZIP grow while cleaning.
 */
const withSavePicker = async (page, appUrl) => {
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.saved = { writes: [], closed: false, aborted: false, asked: null };
    w.showSaveFilePicker = async (options) => {
      w.saved.asked = options;
      return {
        name: 'chosen.zip',
        createWritable: async () => ({
          write: async (part) => {
            const bytes = part instanceof Blob ? new Uint8Array(await part.arrayBuffer()) : new Uint8Array(part);
            w.saved.writes.push({ bytes: Array.from(bytes), during: document.querySelector('#batch-progress-text').textContent });
          },
          close: async () => { w.saved.closed = true; },
          abort: async () => { w.saved.aborted = true; },
        }),
      };
    };
  });
  await page.goto(appUrl);
};

test('cleans every file into a downloaded ZIP, and lists the skipped ones', async ({ page, appUrl }) => {
  await withoutSavePicker(page, appUrl);
  await page.setInputFiles('#file-input', batchFiles());
  await read(page);
  const d = await openCleanAll(page, 'Remove personal details');
  await expect(page.locator('#clean-preview')).toHaveText('Will remove from every file: location, camera and serial numbers, dates, owner, author and copyright, software and edit history, thumbnails and extra images, comments and text.');
  await expect(page.locator('#clean-note')).toHaveText('Cleaned files are saved together in one ZIP. TIFF, HEIC, AVIF and damaged files are skipped, with the reasons in skipped.txt.');
  const zip = await download(page, () => d.getByRole('button', { name: 'Download clean copies (ZIP)' }).click());
  expect(zip.name).toBe('pixelpeek-cleaned.zip');
  await expect(page.locator('#clean-status')).toHaveText('Downloaded pixelpeek-cleaned.zip: 4 cleaned files, 2 skipped (listed below and in skipped.txt).');
  await expect(page.locator('#clean-skipped-list li')).toHaveText([/^scan\.tif: Cleaning TIFF files isn't supported yet/, /^notes\.bmp: .*isn't a supported format/]);
  await d.getByRole('button', { name: 'Close' }).click();
  await expect(d).toBeHidden();
  await expect(page.getByRole('button', { name: 'Clean all…' })).toBeFocused();
  await expect(page.locator('#batch-clean-status')).toHaveText('Downloaded pixelpeek-cleaned.zip: 4 cleaned files, 2 skipped (listed below and in skipped.txt).');

  const { bad, entries } = unzip(zip.bytes);
  expect(bad).toBeNull();
  expect(entries.map((e) => e.name)).toEqual(['beach-clean.jpg', 'harbour-clean.png', 'anim-clean.webp', 'plain-clean.png', 'skipped.txt']);
  expect(entries[4].data.toString('utf8')).toContain("scan.tif: Cleaning TIFF files isn't supported yet");
  const originals = [data.jpeg, data.png, data.webp, data.plain];
  for (const [i, original] of originals.entries()) {
    const cleaned = entries[i].data;
    const [a, b] = [await R.decode(original), await R.decode(cleaned)];
    expect([b.pages, b.width, b.height], entries[i].name).toEqual([a.pages, a.width, a.height]);
    expect(b.data.equals(a.data), `${entries[i].name}: identical pixels`).toBe(true);
    const result = await MD.analyze(Uint8Array.from(cleaned).buffer);
    expect([result.gps, (result.exif && result.exif.fields.make) || null, result.iptc && result.iptc.fields.creator], entries[i].name).toEqual([null, null, null]);
  }
});

test('Cancel stops reading a batch, and says how far it got', async ({ page }) => {
  const many = Array.from({ length: 40 }, (_, i) => payload(`f${String(i).padStart(2, '0')}.jpg`, data.jpeg, 'image/jpeg'));
  await page.setInputFiles('#file-input', many);
  await expect(page.locator('#batch-progress-text')).toContainText(/Reading [2-9] of 40/);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#batch-progress')).toBeHidden();
  await expect(page.locator('#batch-rows')).toContainText('Not read: reading was stopped.');
  await expect(page.locator('#batch-json-btn')).toBeEnabled();
});

test('writes the ZIP straight to the file the user chose, while cleaning', async ({ page, appUrl }) => {
  await withSavePicker(page, appUrl);
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.setInputFiles('#file-input', batchFiles());
  await read(page);
  const d = await openCleanAll(page, 'Remove personal details');
  await expect(page.locator('#clean-note')).not.toContainText('This batch is large');
  await d.getByRole('button', { name: 'Download clean copies (ZIP)' }).click();
  await expect(page.locator('#clean-status')).toHaveText('Saved chosen.zip: 4 cleaned files, 2 skipped (listed below and in skipped.txt).');
  const saved = await page.evaluate(() => /** @type {any} */ (window).saved);
  expect(saved.asked.suggestedName).toBe('pixelpeek-cleaned.zip');
  expect([saved.closed, saved.aborted, downloads]).toEqual([true, false, 0]);
  // The first cleaned file was written while the others were still to be cleaned.
  expect(saved.writes[0].during).toMatch(/^Cleaning 1 of 6/);
  expect(saved.writes.some((w) => /^Cleaning [2-6] of 6/.test(w.during))).toBe(true);
  const { bad, entries } = unzip(Buffer.concat(saved.writes.map((w) => Buffer.from(w.bytes))));
  expect(bad).toBeNull();
  expect(entries.map((e) => e.name)).toEqual(['beach-clean.jpg', 'harbour-clean.png', 'anim-clean.webp', 'plain-clean.png', 'skipped.txt']);
  const [a, b] = [await R.decode(data.jpeg), await R.decode(entries[0].data)];
  expect(b.data.equals(a.data)).toBe(true);
});

test('choosing no file cleans nothing; a large batch warns only where the ZIP stays in memory', async ({ page, appUrl }) => {
  await page.addInitScript(() => {
    /** @type {any} */ (window).showSaveFilePicker = async () => {
      throw new DOMException('The user aborted a request.', 'AbortError');
    };
  });
  await page.goto(appUrl);
  await page.setInputFiles('#file-input', batchFiles().slice(0, 2));
  await read(page);
  const d = await openCleanAll(page);
  await d.getByRole('button', { name: 'Download clean copies (ZIP)' }).click();
  await expect(page.locator('#clean-status')).toHaveText('No file was chosen, so nothing was cleaned.');
  await page.keyboard.press('Escape');

  // Six files of 90 MB (Blobs that repeat one megabyte, so nothing large is built).
  const dropLarge = async () => {
    const dataTransfer = await page.evaluateHandle(() => {
      const mb = new Blob([new Uint8Array(1024 * 1024)]);
      const dt = new DataTransfer();
      for (let i = 0; i < 6; i++) dt.items.add(new File(new Array(90).fill(mb), `big-${i}.png`, { type: 'image/png' }));
      return dt;
    });
    await page.dispatchEvent('footer', 'drop', { dataTransfer });
    await expect(page.locator('#batch-title')).toHaveText('6 files');
  };
  await dropLarge();
  await expect(page.locator('#batch-memory-note')).toBeHidden();

  await withoutSavePicker(page, appUrl);
  await dropLarge();
  await expect(page.locator('#batch-memory-note')).toHaveText('This batch is large. Your browser will keep the cleaned files in memory until the ZIP is saved.');
  await read(page);
});
