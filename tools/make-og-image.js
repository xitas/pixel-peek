#!/usr/bin/env node
'use strict';
/*
 * Makes og-image.png, the 1200 × 630 picture shown when a link to PixelPeek
 * is shared (Open Graph and Twitter cards). The file is committed; run this
 * again after changing the design or the app's look:
 *
 *     node tools/make-og-image.js        (or: npm run og-image)
 *
 * Monochrome like the app's light theme: the app icon, the name, a tagline,
 * and the app's own privacy report of the made-up sample photo
 * (tools/sample-image.js) beside the photo. The app is opened from disk in
 * Playwright (a development dependency), so the report is exactly what the
 * app shows.
 *
 * og-image.png is for link previews only: the service worker doesn't keep it
 * (tools/build-sw.js lists only what the app itself loads).
 */
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('@playwright/test');
const { NAME, samplePhoto } = require('./sample-image.js');

const ROOT = path.join(__dirname, '..');
const FILE = 'og-image.png';
const WIDTH = 1200;
const HEIGHT = 630;
const TAGLINE = 'See and remove what your photos reveal – in your browser.';

/** Open the app with the sample photo, in the light theme, and wait for its report. */
async function openWithSample(page) {
  await page.goto(pathToFileURL(path.join(ROOT, 'index.html')).href);
  await page.setInputFiles('#file-input', { name: NAME, mimeType: 'image/jpeg', buffer: Buffer.from(await samplePhoto()) });
  await page.waitForSelector('#results[aria-busy="false"]:not([hidden])');
  await page.locator('#preview-img').evaluate((img) => img.decode());
}

/**
 * Lay the picture out over the page: built from the page's own elements and styles.
 * With `whole`, the report holds only the findings that fit in full; otherwise
 * it is cut off at `cardHeight`, as a scrolled card would be.
 */
function compose({ tagline, width, height, padding = [44, 56], figureWidth = 452, cardWidth = 600, cardHeight = 420, whole = false }) {
  const findings = [...document.querySelectorAll('#privacy-list .finding')].slice(0, 5).map((f) => f.cloneNode(true));
  const card = document.querySelector('#privacy-card').cloneNode(false);
  card.removeAttribute('id');
  const header = document.querySelector('#privacy-card .card-header').cloneNode(true);
  header.querySelector('.card-chevron')?.remove();
  const list = document.createElement('ul');
  list.className = 'findings';
  list.append(...findings);
  card.append(header, list);
  card.style.cssText = `width:${cardWidth}px;`;

  const stage = document.createElement('div');
  stage.style.cssText = `position:fixed;inset:0;z-index:2147483647;width:${width}px;height:${height}px;background:var(--surface-2);display:grid;grid-template-rows:auto 1fr;gap:28px;padding:${padding[0]}px ${padding[1]}px;box-sizing:border-box;font-family:inherit;`;
  stage.innerHTML = `
    <div style="display:flex;align-items:center;gap:20px">
      <img src="assets/icons/favicon.svg" width="76" height="76" alt="">
      <div><div style="font-size:48px;font-weight:700;letter-spacing:-.02em;color:var(--text);line-height:1.1">PixelPeek</div>
      <div class="og-tagline" style="font-size:24px;color:var(--text-2);margin-top:6px"></div></div>
    </div>
    <div style="display:flex;gap:32px;align-items:flex-start;min-height:0">
      <figure style="margin:0;width:${figureWidth}px;flex:none;background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:12px;box-shadow:var(--shadow)">
        <img alt="" style="display:block;width:100%;border-radius:10px">
        <figcaption style="font-size:15px;color:var(--text-2);padding:10px 4px 2px">sunset-at-sea.jpg · Lumen X100 · 47.000000, -35.000000</figcaption>
      </figure>
    </div>`;
  stage.querySelector('.og-tagline').textContent = tagline;
  stage.querySelector('figure img').src = document.querySelector('#preview-img').src;
  const body = stage.lastElementChild;
  body.append(card);
  document.body.append(stage);
  if (whole) {
    // Whole findings only, as many as the space below the title holds.
    while (list.children.length > 1 && card.offsetHeight > body.clientHeight) list.lastElementChild.remove();
    // Then the space left over is shared above and below.
    stage.style.gridTemplateRows = 'auto auto';
    stage.style.alignContent = 'center';
  } else {
    // Only what fits: the report is cut off at the bottom, as a card would be scrolled.
    card.style.maxHeight = `${cardHeight}px`;
    card.style.overflow = 'hidden';
  }
  return Promise.all([...stage.querySelectorAll('img')].map((i) => i.decode()));
}

async function render() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, colorScheme: 'light', reducedMotion: 'reduce', deviceScaleFactor: 1 });
    await openWithSample(page);
    await page.evaluate(compose, { tagline: TAGLINE, width: WIDTH, height: HEIGHT });
    return await page.screenshot({ clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });
  } finally {
    await browser.close();
  }
}

module.exports = { FILE, WIDTH, HEIGHT, TAGLINE, openWithSample, compose, render };

if (require.main === module) {
  render().then((png) => {
    fs.writeFileSync(path.join(ROOT, FILE), png);
    console.log(`${FILE}: ${png.length} bytes`);
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
