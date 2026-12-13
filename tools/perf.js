'use strict';
/*
 * Measures how the page handles large files: time from choosing the file to
 * the first result, and the longest pause of the page meanwhile: the longest
 * gap between frames, and in Chromium also the longest task.
 *   node tools/perf.js [app folder] [label]
 * Files are generated into scratch/perf/ (gitignored). Not part of any suite.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { pathToFileURL } = require('node:url');
const { chromium, firefox } = require('@playwright/test');
const I = require('../tests/helpers/images.js');

const ROOT = path.resolve(__dirname, '..');
const APP = path.resolve(process.argv[2] || ROOT, 'index.html');
const LABEL = process.argv[3] || 'current';
const DIR = path.join(ROOT, 'scratch', 'perf');
const MB = 1024 * 1024;

/** Random-looking but repeatable bytes (they don't compress). */
function noise(size, seed = 7) {
  const out = Buffer.alloc(size + 3);
  let s = seed;
  for (let i = 0; i < size; i += 4) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out.writeUInt32LE(s, i);
  }
  return out.subarray(0, size);
}

/** A JPEG with camera metadata, then compressed-looking image data up to `size`. */
function jpeg(size) {
  const head = I.jpeg([I.J.jfif(), I.J.exif(I.cameraExif()), I.J.xmp(I.xmp()), ...I.J.icc(I.icc()), I.J.dqt(), I.J.sof(0xc0, 6000, 4000)]).subarray(0, -2);
  const sos = I.jpegSeg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);
  return Buffer.concat([head, sos, noise(size - head.length - sos.length - 2), Buffer.from([0xff, 0xd9])]);
}

/** A PNG whose image data (uncompressed noise) is split into IDAT chunks of `chunk` bytes. */
function png(size, chunk) {
  // Just under `size` in total, so 100 MB stays within the page's limit.
  const side = Math.floor(Math.sqrt((size - 64 * 1024) / 4.01));
  const raw = noise((side * 4 + 1) * side);
  for (let y = 0; y < side; y++) raw[y * (side * 4 + 1)] = 0;
  const data = zlib.deflateSync(raw, { level: 0 });
  const parts = [I.pngChunk('IHDR', I.concat(I.be32(side), I.be32(side), 8, 6, 0, 0, 0)), I.P.exif(I.cameraExif()), I.P.text('Comment', 'large test image')];
  for (let i = 0; i < data.length; i += chunk) parts.push(I.pngChunk('IDAT', data.subarray(i, i + chunk)));
  parts.push(I.pngChunk('IEND'));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ...parts.map((p) => Buffer.from(p))]);
}

/** P1's file: a PNG header followed by millions of empty chunks. */
function tinyChunks(size) {
  const count = Math.floor((size - 33) / 12);
  const out = Buffer.alloc(33 + count * 12);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 0]);
  for (let at = 33; at < out.length; at += 12) out.writeUInt32BE(0x61614161, at + 4);
  return out;
}

const FILES = [['png-48mb-empty-chunks.png', () => tinyChunks(48 * MB)]];
for (const size of [5, 48, 100]) {
  FILES.push([`jpeg-${size}mb.jpg`, () => jpeg(size * MB)]);
  FILES.push([`png-${size}mb-8kb-chunks.png`, () => png(size * MB, 8192)]);
  FILES.push([`png-${size}mb-one-chunk.png`, () => png(size * MB, 1 << 30)]);
}

async function measure(browserType, file) {
  const browser = await browserType.launch();
  const page = await browser.newPage();
  await page.goto(pathToFileURL(APP).href);
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.perf = { start: 0, first: 0, gap: 0, longTask: 0 };
    // Responsiveness: the longest gap between drawn frames, and (Chromium) the longest task.
    let last = performance.now();
    const frame = () => {
      const now = performance.now();
      if (w.perf.start && !w.perf.done) w.perf.gap = Math.max(w.perf.gap, now - last);
      last = now;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (w.perf.start && !w.perf.done) w.perf.longTask = Math.max(w.perf.longTask, e.duration);
      }).observe({ type: 'longtask' });
    } catch (err) { /* Firefox has no long task timing */ }
    document.querySelector('#file-input').addEventListener('change', () => { w.perf.start = performance.now(); }, true);
    new MutationObserver(() => {
      if (!w.perf.first && !document.querySelector('#results').hidden) w.perf.first = performance.now();
    }).observe(document.querySelector('#results'), { attributes: true });
  });
  const crashed = new Promise((resolve) => page.on('crash', () => resolve('crashed')));
  await page.setInputFiles('#file-input', file);
  const outcome = await Promise.race([
    page.waitForFunction(() => /** @type {any} */ (window).perf.first || !document.querySelector('#upload-error').hidden, null, { timeout: 60000 })
      .then(() => page.evaluate(() => (/** @type {any} */ (window).perf.first ? 'ok' : document.querySelector('#upload-error-text').textContent)), () => 'no result within 60 s'),
    crashed,
  ]);
  if (outcome !== 'ok') {
    await browser.close();
    return { outcome };
  }
  // Keep measuring a moment after the first result: rendering and the preview count too.
  await page.waitForTimeout(1000);
  const r = await page.evaluate(() => {
    const p = /** @type {any} */ (window).perf;
    p.done = true;
    return { firstMs: Math.round(p.first - p.start), frameGapMs: Math.round(p.gap), longTaskMs: Math.round(p.longTask) };
  });
  await browser.close();
  return r;
}

(async () => {
  fs.mkdirSync(DIR, { recursive: true });
  const results = {};
  for (const [name, make] of FILES.filter(([n]) => n.includes(process.env.ONLY || ''))) {
    const file = path.join(DIR, name);
    if (!fs.existsSync(file)) fs.writeFileSync(file, make());
    for (const [browserName, type] of [['chromium', chromium], ['firefox', firefox]]) {
      results[`${browserName} ${name}`] = await measure(type, file);
      console.log(LABEL, browserName.padEnd(9), name.padEnd(28), JSON.stringify(results[`${browserName} ${name}`]));
    }
  }
  const out = path.join(DIR, `${LABEL}.json`);
  const old = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : {};
  fs.writeFileSync(out, JSON.stringify({ ...old, ...results }, null, 2));
})();
