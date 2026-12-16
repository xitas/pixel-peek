#!/usr/bin/env node
'use strict';
/*
 * Takes the README's pictures with Playwright (a development dependency),
 * from the page opened from disk, with the made-up sample photo
 * (tools/sample-image.js):
 *
 *     node tools/make-readme-media.js        (or: npm run readme-media)
 *
 *   media/hero-light.png, media/hero-dark.png   the results in each theme
 *   media/demo.gif   drop the image → the privacy report → the map →
 *                    Remove metadata… → download → the cleaned file's report
 *
 * The GIF is encoded by sharp (also a development dependency). The files are
 * committed. They are for the README only: the service worker doesn't keep
 * them (tools/build-sw.js lists only what the app loads).
 */
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('@playwright/test');
const sharp = require('sharp');
const { NAME, samplePhoto } = require('./sample-image.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'media');
const PAGE = pathToFileURL(path.join(ROOT, 'index.html')).href;
const HERO = { width: 1280, height: 860 };
const DEMO = { width: 1000, height: 640 };
const GIF_WIDTH = 800;
const MAX_GIF_BYTES = 4 * 1024 * 1024;

async function openSample(page, photo) {
  await page.setInputFiles('#file-input', { name: NAME, mimeType: 'image/jpeg', buffer: photo });
  await page.waitForSelector('#results[aria-busy="false"]:not([hidden])');
  await page.locator('#preview-img').evaluate((img) => img.decode());
}

const blur = (page) => page.evaluate(() => document.activeElement && document.activeElement.blur());

async function hero(browser, photo, theme) {
  const page = await browser.newPage({ viewport: HERO, colorScheme: theme, reducedMotion: 'reduce' });
  await page.goto(PAGE);
  await openSample(page, photo);
  await blur(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  const png = await page.screenshot();
  await page.close();
  return png;
}

/** The demo, as [PNG, hold in ms] frames. */
async function demoFrames(browser, photo) {
  const context = await browser.newContext({ viewport: DEMO, colorScheme: 'light', reducedMotion: 'reduce', acceptDownloads: true });
  const page = await context.newPage();
  const frames = [];
  const shot = async (hold) => {
    await blur(page);
    frames.push([await page.screenshot(), hold]);
  };
  await page.goto(PAGE);
  await shot(1400);
  // Dragging the photo over the page.
  const dataTransfer = await page.evaluateHandle((b64) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'sunset-at-sea.jpg', { type: 'image/jpeg' }));
    return dt;
  }, Buffer.from(photo).toString('base64'));
  await page.dispatchEvent('main', 'dragenter', { dataTransfer });
  await shot(1100);
  await page.dispatchEvent('main', 'drop', { dataTransfer });
  await page.waitForSelector('#results[aria-busy="false"]:not([hidden])');
  await page.locator('#preview-img').evaluate((img) => img.decode());
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(2600);
  // The map: the point is in the open sea, so the world view shows where.
  await page.locator('#card-gps .gps-map[data-state="ready"]').waitFor();
  await page.locator('#card-gps .map-svg').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(2200);
  // Remove metadata…
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.click('#open-clean-btn');
  await shot(2200);
  await Promise.all([page.waitForEvent('download'), page.click('#clean-btn')]);
  await page.locator('#clean-result:not([hidden])').waitFor();
  await shot(2200);
  await page.click('#view-clean-report-btn');
  await page.waitForSelector('#results[aria-busy="false"]:not([hidden])');
  await page.locator('#results-title').filter({ hasText: 'sunset-at-sea-clean.jpg' }).waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(3000);
  await context.close();
  return frames;
}

async function gif(frames) {
  const resized = await Promise.all(frames.map(([png]) => sharp(png).resize(GIF_WIDTH).png().toBuffer()));
  return sharp(resized, { join: { animated: true } })
    .gif({ delay: frames.map(([, hold]) => hold), loop: 0, effort: 10, colours: 128, dither: 0 })
    .toBuffer();
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const photo = Buffer.from(await samplePhoto());
  const browser = await chromium.launch();
  try {
    for (const theme of ['light', 'dark']) {
      const png = await hero(browser, photo, theme);
      fs.writeFileSync(path.join(OUT, `hero-${theme}.png`), png);
      console.log(`media/hero-${theme}.png: ${png.length} bytes`);
    }
    const demo = await gif(await demoFrames(browser, photo));
    if (demo.length > MAX_GIF_BYTES) throw new Error(`demo.gif is ${demo.length} bytes, over 4 MB`);
    fs.writeFileSync(path.join(OUT, 'demo.gif'), demo);
    console.log(`media/demo.gif: ${demo.length} bytes`);
  } finally {
    await browser.close();
  }
}

module.exports = { HERO, DEMO, GIF_WIDTH, MAX_GIF_BYTES };

if (require.main === module) main().catch((err) => {
  console.error(err);
  process.exit(1);
});
