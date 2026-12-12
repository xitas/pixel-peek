// @ts-check
'use strict';
/*
 * Known bugs that need a real page, recorded but not fixed yet. Each test
 * describes the correct behavior and is marked test.fail(): it runs, must
 * fail, and turns the suite red once the bug is fixed, so the mark gets
 * removed.
 */
const { test, expect, samplePng, payload } = require('./fixtures.js');

test.beforeEach(async ({ page, appUrl }, info) => {
  test.skip(info.project.name !== 'chromium-file', 'one browser is enough for known bugs');
  await page.goto(appUrl);
});

const open = async (page, name, data) => {
  await page.setInputFiles('#file-input', payload(name, data));
  await expect(page.locator('#results')).toBeVisible();
};

// Fixed in Step 3.
test.fail('P1: parsing a large file does not freeze the page', async ({ page }) => {
  const longest = await page.evaluate(async () => {
    // 48 MB PNG: a header followed by 4 million empty chunks.
    const bytes = new Uint8Array(33 + 4e6 * 12);
    const view = new DataView(bytes.buffer);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 0]);
    for (let at = 33; at < bytes.length; at += 12) view.setUint32(at + 4, 0x61614161);
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'large.png', { type: 'image/png' }));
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
  expect(longest, 'longest freeze in ms').toBeLessThan(150);
});

// Fixed in Step 3.
test.fail('P2: reading a file can be cancelled', async ({ page }) => {
  await page.evaluate(() => {
    /** @type {any} */ (window).PixelPeekMetadata.analyze = () => new Promise(() => {});
  });
  await page.setInputFiles('#file-input', payload('slow.png', samplePng()));
  await expect(page.locator('#loading')).toBeVisible();
  await expect(page.getByRole('button', { name: /cancel/i })).toBeVisible({ timeout: 500 });
});

// Fixed in Step 4.
test.fail('P3: the GPS notice comes with a way to remove the location', async ({ page }) => {
  await open(page, 'gps.png', samplePng());
  await expect(page.locator('#card-gps .notice-warn')).toContainText('Consider removing location data');
  await expect(page.locator('#results').getByRole('button', { name: /(remove|without).*(location|gps|metadata)/i })).toBeVisible({ timeout: 500 });
});
