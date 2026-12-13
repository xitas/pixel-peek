// @ts-check
'use strict';
/* Page behavior around errors, pasting, the logo link and pixel sampling. */
const { test, expect, samplePng, payload } = require('./fixtures.js');

test.beforeEach(async ({ page, appUrl }) => {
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
    if (eventType === 'paste') {
      // Firefox ignores clipboardData in the constructor, so it is attached.
      const event = new Event('paste', init);
      Object.defineProperty(event, 'clipboardData', { value: dt });
      document.body.dispatchEvent(event);
    } else {
      document.body.dispatchEvent(new DragEvent(eventType, { ...init, dataTransfer: dt }));
    }
  }, [type, name, mime, Buffer.from(data).toString('base64')]);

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
  await expect(page.locator('#results-title')).toHaveText('dot.png');
};

const pixelRow = (page, label) => page.locator('#card-encoding .kv-row').filter({ hasText: label }).locator('dd');

test('shows why a dropped file was rejected on the results page, and recovers', async ({ page }) => {
  await open(page, 'good.png', samplePng());
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  for (const [name, type, text] of [['notes.txt', 'text/plain', "isn't a supported format"], ['fake.png', 'image/png', "doesn't look like a supported image"]]) {
    await send(page, 'drop', name, type, 'just some text');
    await expect(page.locator('#upload-error')).toContainText(text);
    await expect(page.locator('#upload-error')).toBeInViewport();
    await expect(page.locator('#results-title')).toHaveText('good.png');
  }
  await page.click('#error-dismiss');
  await expect(page.locator('#upload-error')).toBeHidden();

  // After an error the input is empty, so the browser reports the same file again.
  await page.setInputFiles('#file-input', payload('photo.png', 'not an image at all'));
  await expect(page.locator('#upload-error')).toBeVisible();
  expect(await page.locator('#file-input').inputValue()).toBe('');
  await open(page, 'photo.png', samplePng());
  await expect(page.locator('#results-title')).toHaveText('photo.png');
  await expect(page.locator('#upload-error')).toBeHidden();
});

test('the logo starts over in the page', async ({ page }) => {
  await open(page, 'good.png', samplePng());
  const url = page.url();
  await page.click('.brand');
  await expect(page.locator('#dropzone')).toBeVisible();
  await expect(page.locator('#results')).toBeHidden();
  await expect(page.locator('#browse-btn')).toBeFocused();
  expect(page.url()).toBe(url);
  // Opened in its own tab, the link leads to the app and not to a folder listing.
  expect(await page.locator('.brand').evaluate((a) => /** @type {HTMLAnchorElement} */ (a).href)).toMatch(/\/index\.html$/);
});

test('marks a pasted image and does not scroll smoothly with reduced motion', async ({ page }) => {
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.behaviors = [];
    w.scrollTo = (/** @type {any} */ o) => w.behaviors.push(o.behavior);
  });
  await send(page, 'paste', 'image.png', 'image/png', samplePng());
  await expect(page.locator('#card-basic .kv-row').filter({ hasText: 'Last modified' }).locator('dd')).toHaveText('Pasted');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page, 'next.png', samplePng());
  await expect(page.locator('#results-title')).toHaveText('next.png');
  expect(await page.evaluate(() => /** @type {any} */ (window).behaviors)).toEqual(['auto', 'smooth']);
});

test('says when pixels were only sampled', async ({ page }) => {
  await open(page, 'small.png', samplePng());
  await expect(page.locator('#card-encoding')).toContainText('from every pixel');
  await openWithDot(page, 'rgb(255, 0, 0)');
  await expect(pixelRow(page, 'Grayscale content')).toHaveText('Yes, in a sample');
  await openWithDot(page, 'rgba(90, 90, 90, 0.8)');
  // Chromium's scaling happens to keep a trace of the pixel; Firefox's doesn't.
  await expect(pixelRow(page, 'Transparent pixels')).toHaveText(/^(None found in a sample|Yes – some pixels are not fully opaque)$/);
});

/** From now on, jobs sent to the worker never finish, so the progress panel stays up. */
const stall = (page) => page.evaluate(() => {
  /** @type {any} */ (window).stallJobs = true;
});

test('P2: shows progress for slow files, and Cancel goes back to where the user was', async ({ page }) => {
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.Worker = class extends w.Worker {
      postMessage(/** @type {any} */ message) {
        if (!w.stallJobs) super.postMessage(message);
      }
    };
  });
  await page.reload();
  // On the results of an earlier file, by keyboard: Escape cancels.
  await open(page, 'first.png', samplePng());
  await stall(page);
  await page.locator('#replace-btn').focus();
  await page.setInputFiles('#file-input', payload('slow.png', samplePng()));
  await expect(page.locator('#loading')).toBeVisible();
  await expect(page.locator('#loading-step')).toHaveText('Reading the file…');
  await expect(page.locator('#loading-progress')).toBeVisible();
  await expect(page.locator('#cancel-btn')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#results-title')).toHaveText('first.png');
  await expect(page.locator('#replace-btn')).toBeFocused();
  await expect(page.locator('#live-region')).toHaveText('Reading cancelled.');

  // On the upload page, by mouse.
  await page.click('.brand');
  await page.setInputFiles('#file-input', payload('slow.png', samplePng()));
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#dropzone')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('aria-busy', 'false');
});

test('shows no progress panel for a file that reads quickly', async ({ page }) => {
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.panelShown = false;
    new MutationObserver(() => { w.panelShown ||= !document.querySelector('#loading').hidden; }).observe(document.querySelector('#loading'), { attributes: true });
  });
  await open(page, 'quick.png', samplePng());
  expect(await page.evaluate(() => /** @type {any} */ (window).panelShown)).toBe(false);
});
