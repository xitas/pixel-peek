// @ts-check
'use strict';
/* Large files: the page stays responsive while they are read and parsed. */
const { test, expect } = require('../browser/fixtures.js');

/** Builds P1's file in the page: a 48 MB PNG of 4 million empty chunks, slow to parse. */
const buildLargePng = (page) =>
  page.evaluate(() => {
    const bytes = new Uint8Array(33 + 4e6 * 12);
    const view = new DataView(bytes.buffer);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 0]);
    for (let at = 33; at < bytes.length; at += 12) view.setUint32(at + 4, 0x61614161);
    const w = /** @type {any} */ (window);
    w.largePng = new File([bytes], 'large.png', { type: 'image/png' });
    // Kept, so collecting 48 MB of garbage can't add a pause to what the tests measure.
    w.largeBytes = bytes;
  });

/** Drops the file built above and measures the longest pause of the page until the results show. */
const dropAndMeasure = (page) =>
  page.evaluate(async () => {
    const dt = new DataTransfer();
    dt.items.add(/** @type {any} */ (window).largePng);
    // Responsive means frames keep coming (both browsers) and no task runs long (Chromium reports these).
    let longTask = 0;
    try {
      new PerformanceObserver((list) => list.getEntries().forEach((e) => { longTask = Math.max(longTask, e.duration); })).observe({ type: 'longtask' });
    } catch (err) { /* Firefox has no long task timing */ }
    let last = performance.now();
    let gap = 0;
    let measuring = true;
    const frame = () => {
      gap = Math.max(gap, performance.now() - last);
      last = performance.now();
      if (measuring) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    const results = /** @type {HTMLElement} */ (document.querySelector('#results'));
    await new Promise((resolve) => new MutationObserver(resolve).observe(results, { attributes: true, attributeFilter: ['hidden'] }));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    measuring = false;
    return Math.max(gap, longTask);
  });

test('P1: parsing a large file does not freeze the page', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await buildLargePng(page);
  expect(await dropAndMeasure(page), 'longest frame gap or task in ms').toBeLessThan(100);
  await expect(page.locator('#results')).toHaveAttribute('data-parsed-in', 'worker');
});

/** Drop the large file built above, or a tiny valid PNG. */
const drop = (page, which) =>
  page.evaluate((name) => {
    const w = /** @type {any} */ (window);
    const tiny = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(name === 'large' ? w.largePng : new File([tiny], 'small.png', { type: 'image/png' }));
    document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, which);

/** Every title the results showed, to prove a replaced or cancelled file never showed. */
const recordTitles = (page) =>
  page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.titles = [];
    new MutationObserver(() => w.titles.push(document.querySelector('#results-title').textContent)).observe(document.querySelector('#results-title'), { childList: true });
  });
/** Each title once: a file's results render twice, first without the pixel checks. */
const titles = (page) => page.evaluate(() => /** @type {any} */ (window).titles);

/*
 * On a fast computer the worker can finish a large file before the progress
 * panel appears (300 ms) or before a second file arrives. These tests hold
 * the worker's results until they release them, so what they check never
 * depends on the computer's speed. The worker still reads and parses for real.
 */
const holdResults = (page, on) =>
  page.evaluate((hold) => {
    /** @type {any} */ (window).holdResults = hold;
  }, on);

test.beforeEach(async ({ page, appUrl }) => {
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.holdResults = false;
    w.Worker = class extends w.Worker {
      addEventListener(/** @type {string} */ type, /** @type {any} */ listener, /** @type {any} */ options) {
        if (type !== 'message') return super.addEventListener(type, listener, options);
        // A held result is dropped: by then a Cancel or a newer file has replaced its job.
        return super.addEventListener('message', (/** @type {MessageEvent} */ e) => {
          if (!(w.holdResults && e.data && e.data.type === 'result')) listener(e);
        }, options);
      }
    };
  });
  await page.goto(appUrl);
  await buildLargePng(page);
  await recordTitles(page);
});

test('shows the steps while a large file is parsed', async ({ page }) => {
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.steps = [];
    new MutationObserver(() => w.steps.push(document.querySelector('#loading-step').textContent)).observe(document.querySelector('#loading-step'), { childList: true });
  });
  await holdResults(page, true);
  await drop(page, 'large');
  await expect(page.locator('#loading')).toBeVisible();
  await expect(page.locator('#loading-step')).toHaveText('Reading the file structure…', { timeout: 30000 });
  // Let the result through: the worker sends it again for a new drop of the same file.
  await holdResults(page, false);
  await drop(page, 'large');
  await expect(page.locator('#results-title')).toHaveText('large.png', { timeout: 30000 });
  await expect(page.locator('#loading')).toBeHidden();
  expect(await page.evaluate(() => /** @type {any} */ (window).steps)).toContain('Reading the file structure…');
  await expect(page.locator('#loading-progress')).toBeHidden();
});

test('Cancel stops a large file, by mouse and by keyboard', async ({ page }) => {
  await holdResults(page, true);
  for (const how of ['mouse', 'keyboard']) {
    await drop(page, 'large');
    await expect(page.locator('#cancel-btn')).toBeFocused();
    if (how === 'mouse') await page.click('#cancel-btn');
    else await page.keyboard.press('Escape');
    await expect(page.locator('#loading')).toBeHidden();
    await expect(page.locator('#dropzone')).toBeVisible();
  }
  // The fresh worker takes the next file; the cancelled one never shows.
  await holdResults(page, false);
  await drop(page, 'small');
  await expect(page.locator('#results-title')).toHaveText('small.png');
  await expect(page.locator('#results')).toHaveAttribute('data-parsed-in', 'worker');
  expect([...new Set(await titles(page))]).toEqual(['small.png']);
});

test('a second file replaces the first one mid-parse', async ({ page }) => {
  await holdResults(page, true);
  await drop(page, 'large');
  await expect(page.locator('#loading-step')).toHaveText('Reading the file structure…', { timeout: 30000 });
  await holdResults(page, false);
  await drop(page, 'small');
  await expect(page.locator('#results-title')).toHaveText('small.png');
  await expect(page.locator('#loading')).toBeHidden();
  expect([...new Set(await titles(page))]).toEqual(['small.png']);
});
