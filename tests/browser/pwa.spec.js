// @ts-check
'use strict';
/*
 * The installed and offline app, over the local server: after one visit
 * everything works offline (one file and several, every format, the worker,
 * the map, Remove metadata and the ZIP, the exports), and the cache holds
 * only the app's own files. A new version is offered and never loads by
 * itself. Chrome reports the app as installable; Install app, files opened
 * with the installed app (launchQueue) and the shortcut. From file:// there
 * is no service worker, no manifest and no console errors. The page never
 * makes an outside request, and the Content-Security-Policy is unchanged.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, payload } = require('./fixtures.js');
const { FILES } = require('../helpers/rich.js');
const R = require('../helpers/real.js');
const I = require('../helpers/images.js');
const HF = require('../helpers/heif.js');
const { unzip } = require('../helpers/unzip.js');
const build = require('../../tools/build-sw.js');
const { startServer } = require('../../tools/serve.js');

// These tests are about the service worker, so they let it run (blocked by default; see playwright.config.js).
test.use({ serviceWorkers: 'allow' });

const CSP = "connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'";
// While offline, the browser itself may log a file it couldn't fetch; that's expected.
const OFFLINE_FETCH = /Failed to load resource|NS_ERROR_OFFLINE|ERR_INTERNET_DISCONNECTED/;

/** @type {Record<string, Buffer>} */
const data = {};
test.beforeAll(async () => {
  data.jpeg = Buffer.from(await FILES.jpeg());
  data.png = Buffer.from(await FILES.png());
  data.webp = Buffer.from(await FILES.webp(true));
  data.gif = Buffer.from(await FILES.gif());
  data.tiff = await R.encode.tiff();
  data.heic = Buffer.from(HF.cameraHeic());
  data.avif = await R.encode.avif(48, 32, { exif: { IFD0: { Make: 'SharpCam' } } });
});

/** Console errors, page errors and requests that leave the page's own origin. */
function watch(page, origin) {
  const errors = [];
  const external = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !OFFLINE_FETCH.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => {
    const url = r.url();
    if (!/^(file|blob|data):/.test(url) && new URL(url).origin !== origin) external.push(url);
  });
  return { errors, external };
}

const controlled = (page) => page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 30000 });
const download = async (page, click) => {
  const [d] = await Promise.all([page.waitForEvent('download'), click()]);
  return { name: d.suggestedFilename(), bytes: fs.readFileSync(/** @type {string} */ (await d.path())) };
};

/** The app's caches: their names, and the files in them as paths inside the site. */
const cached = (page) => page.evaluate(async () => {
  const files = [];
  for (const name of await caches.keys()) {
    for (const req of await (await caches.open(name)).keys()) files.push(new URL(req.url).pathname.replace(/^\/pixel-peek\//, ''));
  }
  return { names: await caches.keys(), files: files.sort() };
});
const version = () => /VERSION = "(\w+)"/.exec(build.currentBlock())[1];

test.describe('over the local server', () => {
  test.beforeEach(({ appUrl }) => {
    test.skip(appUrl.startsWith('file:'), 'service workers need http');
  });

  test('everything works offline, and the cache holds only the app\'s own files', async ({ page, context, appUrl }) => {
    test.slow();
    // The download path for the ZIP (the save picker would need a person).
    await page.addInitScript(() => delete (/** @type {any} */ (window)).showSaveFilePicker);
    const { errors, external } = watch(page, new URL(appUrl).origin);
    await page.goto(appUrl);
    await controlled(page);
    expect(await cached(page)).toEqual({ names: [`pixel-peek.app-${version()}`], files: build.files().slice().sort() });

    await context.setOffline(true);
    await page.reload();
    expect(await page.evaluate(() => navigator.onLine)).toBe(false);
    await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', CSP);

    // One file: read in the worker, the map, Remove metadata, the export.
    await page.setInputFiles('#file-input', payload('beach.jpg', data.jpeg, 'image/jpeg'));
    await expect(page.locator('#results')).toHaveAttribute('aria-busy', 'false', { timeout: 15000 });
    await expect(page.locator('#results')).toHaveAttribute('data-parsed-in', 'worker');
    await expect(page.locator('#card-gps .map-place')).toHaveText('In France, by the offline map.');
    await page.click('#open-clean-btn');
    const clean = await download(page, () => page.getByRole('button', { name: 'Download clean copy' }).click());
    expect(clean.name).toBe('beach-clean.jpg');
    const [a, b] = [await R.decode(data.jpeg), await R.decode(clean.bytes)];
    expect(b.data.equals(a.data)).toBe(true);
    await page.keyboard.press('Escape');
    expect((await download(page, () => page.click('#download-json-btn'))).name).toBe('beach-metadata.json');

    // Several files, every format: the list, Clean all into a ZIP, both exports.
    const batch = [
      payload('beach.jpg', data.jpeg, 'image/jpeg'), payload('harbour.png', data.png), payload('anim.webp', data.webp, 'image/webp'),
      payload('anim.gif', data.gif, 'image/gif'), payload('scan.tif', data.tiff, 'image/tiff'), payload('camera.heic', data.heic, 'image/heic'),
      payload('photo.avif', data.avif, 'image/avif'),
    ];
    await page.setInputFiles('#file-input', batch);
    await expect(page.locator('#batch')).toHaveAttribute('aria-busy', 'false', { timeout: 30000 });
    await expect(page.locator('#batch-rows tr.has-problem')).toHaveCount(0);
    await expect(page.locator('#batch-rows td[data-col="format"]')).toHaveText(['JPEG', 'PNG', 'WebP', 'GIF', 'TIFF', 'HEIC', 'AVIF']);
    await page.getByRole('button', { name: 'Clean all…' }).click();
    const zip = await download(page, () => page.getByRole('button', { name: 'Download clean copies (ZIP)' }).click());
    const { bad, entries } = unzip(zip.bytes);
    expect(bad).toBeNull();
    expect(entries.map((e) => e.name)).toEqual(['beach-clean.jpg', 'harbour-clean.png', 'anim-clean.webp', 'anim-clean.gif', 'skipped.txt']);
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    expect(JSON.parse((await download(page, () => page.click('#batch-json-btn'))).bytes.toString()).files).toHaveLength(7);
    expect((await download(page, () => page.click('#batch-csv-btn'))).bytes.toString().trim().split('\r\n')).toHaveLength(8);

    // Whatever was read, cleaned and exported, the cache still holds the app's files only.
    expect(await cached(page)).toEqual({ names: [`pixel-peek.app-${version()}`], files: build.files().slice().sort() });
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
  });

  test('a new version is offered with Reload and Not now, and never loads by itself; settings stay', async ({ page }) => {
    test.slow();
    // A copy of the site, into which a new version is "published".
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-peek-update-'));
    for (const f of build.files().concat(['sw.js'])) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.copyFileSync(path.join(build.ROOT, f), path.join(dir, f));
    }
    const site = await startServer({ root: dir });
    try {
      const { errors, external } = watch(page, new URL(site.url).origin);
      await page.goto(site.url);
      await controlled(page);
      const bar = page.locator('#update-bar');
      await expect(bar).toBeHidden(); // nothing on the first visit
      const oldCache = (await cached(page)).names;
      // Settings: the theme and the clean options, stored already.
      await page.getByRole('radio', { name: 'Dark' }).check();
      await page.setInputFiles('#file-input', payload('beach.jpg', data.jpeg, 'image/jpeg'));
      await expect(page.locator('#results')).toHaveAttribute('aria-busy', 'false', { timeout: 15000 });
      await page.evaluate(() => { /** @type {any} */ (window).__sameDocument = true; });

      fs.appendFileSync(path.join(dir, 'assets/js/pwa.js'), '\n// a new version\n');
      expect(build.writeBlock(dir)).toBe(true);
      await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r && r.update()));
      await expect(bar).toBeVisible({ timeout: 20000 });
      await expect(page.locator('#update-text')).toHaveText('A new version is available. Reloading clears the files you have open.');
      // Not now: the bar goes, and the page (with its file) stays.
      await page.getByRole('button', { name: 'Not now' }).click();
      await expect(bar).toBeHidden();
      expect(await page.evaluate(() => /** @type {any} */ (window).__sameDocument)).toBe(true);
      await expect(page.locator('#results-title')).toHaveText('beach.jpg');

      // Opened again later, the waiting version is offered again; with nothing open, the bar says less.
      await page.reload();
      await expect(bar).toBeVisible({ timeout: 20000 });
      await expect(page.locator('#update-text')).toHaveText('A new version is available.');
      await page.getByRole('button', { name: 'Reload' }).click();
      await page.waitForFunction(() => !(/** @type {any} */ (window).__sameDocument) && document.readyState === 'complete');
      await expect(bar).toBeHidden();
      await expect.poll(async () => (await cached(page)).names).not.toEqual(oldCache);
      expect((await cached(page)).names).toHaveLength(1);
      expect((await cached(page)).names[0]).toMatch(/^pixel-peek\.app-[0-9a-f]{12}$/);
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      expect(errors).toEqual([]);
      expect(external).toEqual([]);
    } finally {
      await site.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('Chrome reports the app as installable; Install app appears when offered and goes once installed', async ({ page, context, browserName, appUrl }) => {
    test.slow();
    test.skip(browserName !== 'chromium', 'Chrome\'s installability check');
    const { errors, external } = watch(page, new URL(appUrl).origin);
    await page.goto(appUrl);
    await controlled(page);
    const cdp = await context.newCDPSession(page);
    const manifest = await cdp.send('Page.getAppManifest');
    expect(manifest.url).toMatch(/\/pixel-peek\/manifest\.webmanifest$/);
    expect(manifest.errors).toEqual([]);
    await expect.poll(async () => (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors, { timeout: 15000 }).toEqual([]);

    const button = page.getByRole('button', { name: 'Install app' });
    await expect(button).toBeHidden(); // until the browser offers it
    const prevented = await page.evaluate(() => {
      const e = /** @type {any} */ (new Event('beforeinstallprompt', { cancelable: true }));
      e.prompt = () => { /** @type {any} */ (window).__prompted = true; };
      e.userChoice = Promise.resolve({ outcome: 'accepted' });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    });
    expect(prevented).toBe(true); // the page's own button instead of the browser's banner
    await expect(button).toBeVisible();
    await button.focus();
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => /** @type {any} */ (window).__prompted)).toBe(true);
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await expect(button).toBeHidden();
    await expect(page.locator('#install-note')).toHaveText('PixelPeek is installed.');
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
  });

  test('Install app appearing after load never makes the header taller, so the page doesn\'t jump', async ({ page, appUrl }) => {
    for (const width of [360, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(appUrl);
      const header = () => page.locator('.site-header').evaluate((el) => el.offsetHeight);
      const before = await header();
      await page.evaluate(() => {
        const e = /** @type {any} */ (new Event('beforeinstallprompt', { cancelable: true }));
        e.prompt = () => {};
        e.userChoice = Promise.resolve({});
        window.dispatchEvent(e);
      });
      await expect(page.getByRole('button', { name: 'Install app' })).toBeVisible();
      expect(await header(), `${width} px`).toBe(before);
    }
  });

  test('on iPhone and iPad, Install app says how; installed, there is none', async ({ browser, appUrl }) => {
    const iphone = await browser.newContext({
      serviceWorkers: 'block',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      viewport: { width: 390, height: 844 },
    });
    const page = await iphone.newPage();
    await page.goto(appUrl);
    await page.getByRole('button', { name: 'Install app' }).click();
    await expect(page.locator('#install-note')).toHaveText('Tap Share, then Add to Home Screen.');
    await iphone.close();

    const installed = await browser.newContext({ serviceWorkers: 'block' });
    const app = await installed.newPage();
    await app.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (q) => (/display-mode:\s*standalone/.test(q) ? /** @type {any} */ ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} }) : real(q));
    });
    await app.goto(appUrl);
    await app.evaluate(() => {
      const e = /** @type {any} */ (new Event('beforeinstallprompt', { cancelable: true }));
      e.prompt = () => {};
      e.userChoice = Promise.resolve({ outcome: 'dismissed' });
      window.dispatchEvent(e);
    });
    await expect(app.getByRole('button', { name: 'Install app' })).toBeHidden();
    await installed.close();
  });

  test('files opened with the installed app (launchQueue): one opens, several go to the list, others get the upload\'s message', async ({ page, appUrl }) => {
    // Stand in for the browser's launchQueue: the test hands launches to the page's consumer, as Chrome would.
    await page.addInitScript(() => {
      Object.defineProperty(window, 'launchQueue', { configurable: true, value: { setConsumer(fn) { /** @type {any} */ (window).__launch = fn; } } });
    });
    const launch = (files) => page.evaluate((list) => /** @type {any} */ (window).__launch({
      files: list.map(([name, type, b64]) => {
        const file = new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type });
        return { kind: 'file', name, getFile: async () => file };
      }),
    }), files.map(([n, t, b]) => [n, t, Buffer.from(b).toString('base64')]));
    await page.goto(appUrl);
    await page.waitForFunction(() => typeof (/** @type {any} */ (window).__launch) === 'function');

    await launch([['beach.jpg', 'image/jpeg', data.jpeg]]);
    await expect(page.locator('#results-title')).toHaveText('beach.jpg');
    await launch([['beach.jpg', 'image/jpeg', data.jpeg], ['photo.avif', 'image/avif', data.avif], ['camera.heic', 'image/heic', data.heic]]);
    await expect(page.locator('#batch-title')).toHaveText('3 files');
    await expect(page.locator('#batch')).toHaveAttribute('aria-busy', 'false', { timeout: 15000 });
    await expect(page.locator('#batch-rows td[data-col="format"]')).toHaveText(['JPEG', 'AVIF', 'HEIC']);
    // Not an image: the same message as an upload.
    await launch([['notes.txt', 'text/plain', Buffer.from('hello')]]);
    await expect(page.locator('#upload-error-text')).toHaveText('"notes.txt" (text/plain) isn\'t a supported format. Please choose a JPEG, PNG, WebP, GIF, TIFF, HEIC or AVIF image.');
  });

  test('the "Inspect several files" shortcut opens the page ready for several files', async ({ page, appUrl }) => {
    await page.goto(`${appUrl}?action=batch`);
    await expect(page.locator('#dropzone-batch')).toBeVisible();
    await expect(page.locator('#browse-btn')).toBeFocused();
    expect(new URL(page.url()).search).toBe('', 'the shortcut is dropped from the address');
    await expect(page.locator('#file-input')).toHaveAttribute('multiple', '');
  });
});

test('from file:// there is no service worker, no manifest, no Install app and no console errors', async ({ page, appUrl }) => {
  test.skip(!appUrl.startsWith('file:'), 'file:// only');
  const { errors, external } = watch(page, 'null');
  await page.goto(appUrl);
  await page.setInputFiles('#file-input', payload('beach.jpg', data.jpeg, 'image/jpeg'));
  await expect(page.locator('#results')).toHaveAttribute('aria-busy', 'false', { timeout: 15000 });
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Install app' })).toBeHidden();
  // From file:// Chrome won't even list registrations: there are none.
  expect(await page.evaluate(() => ('serviceWorker' in navigator ? navigator.serviceWorker.getRegistrations().then((r) => r.length, () => 0) : 0))).toBe(0);
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', CSP);
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});
