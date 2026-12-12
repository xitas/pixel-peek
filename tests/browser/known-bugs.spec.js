// @ts-check
'use strict';
/*
 * Known bugs that need a real page, recorded but not fixed yet. Each test
 * describes the correct behavior and is marked test.fail(): it runs, must
 * fail, and turns the suite red once the bug is fixed, so the mark gets
 * removed. Bugs in the pure files are in tests/unit/known-bugs.test.js.
 */
const { test, expect, samplePng, payload } = require('./fixtures.js');
const I = require('../helpers/images.js');

test.beforeEach(async ({ page, appUrl }, info) => {
  // One browser is enough for each. Chromium's own scaling hides P8.
  const project = info.title.startsWith('P8:') ? 'firefox-file' : 'chromium-file';
  test.skip(info.project.name !== project, `runs in ${project} only`);
  await page.goto(appUrl);
});

const open = async (page, name, data) => {
  await page.setInputFiles('#file-input', payload(name, data));
  await expect(page.locator('#results')).toBeVisible();
};

/** Drop or paste a generated file through the page's own events. */
const send = (page, type, name, mime, data) =>
  page.evaluate(([eventType, fileName, fileType, b64]) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], fileName, { type: fileType }));
    const init = { bubbles: true, cancelable: true };
    document.body.dispatchEvent(eventType === 'paste' ? new ClipboardEvent('paste', { ...init, clipboardData: dt }) : new DragEvent(eventType, { ...init, dataTransfer: dt }));
  }, [type, name, mime, Buffer.from(data).toString('base64')]);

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

test.fail('P4: a rejected file dropped on the results shows its error', async ({ page }) => {
  await open(page, 'good.png', samplePng());
  await send(page, 'drop', 'notes.txt', 'text/plain', 'hello');
  await expect(page.locator('#upload-error-text')).toContainText("isn't a supported format");
  // The screen reader announcement works; nothing appears on screen.
  await expect(page.locator('#toast.is-visible, #upload-error:visible')).toBeVisible({ timeout: 500 });
});

test.fail('P5: the same file can be picked again after an error', async ({ page }) => {
  await page.setInputFiles('#file-input', payload('photo.png', 'not an image at all'));
  await expect(page.locator('#upload-error')).toBeVisible();
  // The browser only reports a new choice of the same file if the input was cleared.
  expect(await page.locator('#file-input').inputValue()).toBe('');
});

test.fail('P6: the logo link reopens the app from file://', async ({ page }) => {
  await page.click('.brand');
  await page.waitForLoadState();
  await expect(page.locator('#dropzone')).toBeVisible({ timeout: 500 });
});

test.fail('P7: a pasted image does not show the paste time as "Last modified"', async ({ page }) => {
  await send(page, 'paste', 'image.png', 'image/png', samplePng());
  await expect(page.locator('#results')).toBeVisible();
  const row = page.locator('#card-basic .kv-row').filter({ hasText: 'Last modified' });
  await expect(row.locator('dd')).toHaveClass('na', { timeout: 500 });
});

/** Drop a 4000 × 3000 gray PNG with one different pixel, drawn by the browser. */
const openWithDot = async (page, fill) => {
  await page.evaluate(async (color) => {
    const canvas = document.createElement('canvas');
    canvas.width = 4000;
    canvas.height = 3000;
    const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
    ctx.fillStyle = '#5a5a5a';
    ctx.fillRect(0, 0, 4000, 3000);
    ctx.clearRect(2001, 1501, 1, 1);
    ctx.fillStyle = color;
    ctx.fillRect(2001, 1501, 1, 1);
    const blob = /** @type {Blob} */ (await new Promise((resolve) => canvas.toBlob(resolve)));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'dot.png', { type: 'image/png' }));
    document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, fill);
  await expect(page.locator('#results')).toBeVisible();
};

test.fail('P8: an image with one see-through pixel is not called fully opaque', async ({ page }) => {
  await openWithDot(page, 'rgba(90, 90, 90, 0.8)');
  await expect(page.locator('#card-encoding')).not.toContainText('No – fully opaque', { timeout: 500 });
});

test.fail('P9: an image with one red pixel is not called grayscale', async ({ page }) => {
  await openWithDot(page, 'rgb(255, 0, 0)');
  await expect(page.locator('#card-encoding .kv-row').filter({ hasText: 'Grayscale content' }).locator('dd')).not.toHaveText('Yes', { timeout: 500 });
});

test.fail('P10: opening results does not scroll smoothly with reduced motion', async ({ page }) => {
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.scrollTo = (/** @type {any} */ o) => { w.behavior = o && o.behavior; };
  });
  await open(page, 'a.png', samplePng());
  expect(await page.evaluate(() => /** @type {any} */ (window).behavior)).not.toBe('smooth');
});

test.fail('P11: a single tag is counted as "1 tag"', async ({ page }) => {
  await open(page, 'one.png', I.png({ before: [I.P.exif(I.tiff({ ifd0: [{ tag: 0x0131, type: I.T.ASCII, value: 'App' }] }))] }));
  await expect(page.locator('#card-exif .badge')).toHaveText('1 tag', { timeout: 500 });
});
