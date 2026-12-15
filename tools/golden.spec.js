// @ts-check
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test, expect } = require('@playwright/test');
const I = require('../tests/helpers/images.js');
const { corpus } = require('../tests/helpers/corpus.js');

const ROOT = path.resolve(__dirname, '..');
const CORPUS = path.join(ROOT, 'scratch', 'golden', 'corpus');
const APP = pathToFileURL(path.join(ROOT, 'index.html')).href;
const FIXED_NOW = new Date('2026-03-04T05:06:07Z');

// Names are known up front; the files are written by golden.setup.js.
const NAMES = corpus({ jpeg: I.jpeg(), webp: I.W.riff([I.W.vp8(1, 1)]) }).map((f) => f.name);

async function open(page, name) {
  await page.clock.setFixedTime(FIXED_NOW);
  await page.goto(APP);
  await page.setInputFiles('#file-input', path.join(CORPUS, name));
  const error = page.locator('#upload-error');
  await expect(page.locator('#results:not([hidden]), #upload-error:not([hidden])')).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
  // Wait for the preview and pixel checks, which follow the first result.
  await expect(page.locator('#results[aria-busy="true"]')).toHaveCount(0);
  return (await error.isVisible()) ? 'error' : 'results';
}

test.describe('outputs', () => {
  for (const name of NAMES) {
    test(name, async ({ page }) => {
      const state = await open(page, name);
      if (state === 'error') {
        expect(await page.locator('#upload-error-text').textContent()).toMatchSnapshot(`${name}.error.txt`);
        return;
      }
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download-json-btn')]);
      expect(download.suggestedFilename()).toMatchSnapshot(`${name}.filename.txt`);
      const json = fs.readFileSync(/** @type {string} */ (await download.path()), 'utf8');
      expect(json).toMatchSnapshot(`${name}.json`);
      // The rendered page text (cards, summary, warnings, badges) too, with every card unfolded.
      await page.click('#expand-all-btn');
      await page.locator('#results details').evaluateAll((els) => els.forEach((d) => d.setAttribute('open', '')));
      expect(await page.locator('#results').innerText()).toMatchSnapshot(`${name}.view.txt`);
    });
  }
});

test.describe('screenshots', () => {
  const SCREENS = [null, 'jpeg-rich.jpg', 'png-text.png', 'tiff-large-ifd.tif', 'bitmap.jpg'];
  const SIZES = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
  for (const [size, viewport] of Object.entries(SIZES)) {
    for (const screen of SCREENS) {
      test(`${size} ${screen || 'landing'}`, async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'screenshots are compared in Chromium only');
        await page.setViewportSize(viewport);
        if (screen) {
          await open(page, screen);
          await expect(page.locator('#preview-img')).toHaveJSProperty('complete', true);
        } else {
          await page.clock.setFixedTime(FIXED_NOW);
          await page.goto(APP);
        }
        await page.evaluate(() => window.scrollTo(0, 0));
        await expect(page).toHaveScreenshot(`${size}-${screen || 'landing'}.png`, { fullPage: true });
      });
    }
  }
});
