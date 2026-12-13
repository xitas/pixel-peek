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
    /** @type {any} */ (window).largePng = new File([bytes], 'large.png', { type: 'image/png' });
  });

/** Drops the file built above and measures the longest pause of the page until the results show. */
const dropAndMeasure = (page) =>
  page.evaluate(async () => {
    const dt = new DataTransfer();
    dt.items.add(/** @type {any} */ (window).largePng);
    let last = performance.now();
    let gap = 0;
    const timer = setInterval(() => {
      gap = Math.max(gap, performance.now() - last);
      last = performance.now();
    }, 5);
    document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    const results = /** @type {HTMLElement} */ (document.querySelector('#results'));
    await new Promise((resolve) => new MutationObserver(resolve).observe(results, { attributes: true, attributeFilter: ['hidden'] }));
    clearInterval(timer);
    return Math.max(gap, performance.now() - last);
  });

test('P1: parsing a large file does not freeze the page', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await buildLargePng(page);
  expect(await dropAndMeasure(page), 'longest pause in ms').toBeLessThan(100);
  await expect(page.locator('#results')).toHaveAttribute('data-parsed-in', 'worker');
});
