'use strict';
/*
 * Builds the golden corpus once (scratch/golden/corpus). JPEG and WebP pixel
 * data come from Chromium's canvas encoder; metadata is added by the test
 * builders. Delete the folder to regenerate it.
 */
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const { corpus } = require('../tests/helpers/corpus.js');

const DIR = path.resolve(__dirname, '..', 'scratch', 'golden', 'corpus');
const FIXED_MTIME = new Date('2026-01-02T03:04:05Z');

async function encodeBases() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const encode = (type) =>
      page.evaluate(async (mime) => {
        const c = document.createElement('canvas');
        c.width = 64;
        c.height = 48;
        const ctx = c.getContext('2d');
        const g = ctx.createLinearGradient(0, 0, 64, 48);
        g.addColorStop(0, '#2b6cb0');
        g.addColorStop(1, '#f6ad55');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 64, 48);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(8, 8, 16, 32);
        const blob = await new Promise((r) => c.toBlob(r, mime, 0.9));
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      }, type);
    return { jpeg: Uint8Array.from(await encode('image/jpeg')), webp: Uint8Array.from(await encode('image/webp')) };
  } finally {
    await browser.close();
  }
}

module.exports = async () => {
  if (fs.existsSync(DIR) && fs.readdirSync(DIR).length) return;
  fs.mkdirSync(DIR, { recursive: true });
  const bases = await encodeBases();
  for (const f of corpus(bases)) {
    const file = path.join(DIR, f.name);
    fs.writeFileSync(file, f.data);
    fs.utimesSync(file, FIXED_MTIME, FIXED_MTIME);
  }
};
