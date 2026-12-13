// @ts-check
'use strict';
/* Without a worker the page parses on its own thread, in slices, and stays responsive. */
const { test, expect } = require('../browser/fixtures.js');

test('parses a large file without a worker, without freezing', async ({ page, appUrl }) => {
  await page.addInitScript(() => {
    // As in a browser that can't start this worker.
    /** @type {any} */ (window).Worker = undefined;
  });
  await page.goto(appUrl);
  await page.evaluate(() => {
    const bytes = new Uint8Array(33 + 4e6 * 12);
    const view = new DataView(bytes.buffer);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 0]);
    for (let at = 33; at < bytes.length; at += 12) view.setUint32(at + 4, 0x61614161);
    const w = /** @type {any} */ (window);
    w.largePng = new File([bytes], 'large.png', { type: 'image/png' });
    // Built before measuring, and kept, so collecting 48 MB of garbage can't add a pause.
    w.largeBytes = bytes;
  });
  const longest = await page.evaluate(async () => {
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
  await expect(page.locator('#results')).toHaveAttribute('data-parsed-in', 'page');
  await expect(page.locator('#card-encoding')).toContainText('aaAa ×4000000');
  expect(longest, 'longest frame gap or task in ms').toBeLessThan(100);
});
