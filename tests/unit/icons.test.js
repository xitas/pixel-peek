'use strict';
/* The app icons (tools/make-icons.js): every file at its size, monochrome, the dark mode SVG, the maskable safe zone, the <head> links. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const icons = require('../../tools/make-icons.js');

const ROOT = path.join(__dirname, '..', '..');
const file = (name) => path.join(ROOT, icons.DIR, name);
const pixels = async (input) => {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, ...info };
};

describe('app icons', () => {
  it('has every file at its size', async () => {
    for (const [name, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512], ['maskable-192.png', 192], ['maskable-512.png', 512]]) {
      const meta = await sharp(file(name)).metadata();
      assert.deepEqual([meta.format, meta.width, meta.height], ['png', size, size], name);
    }
  });

  it('puts 16, 32 and 48 px images in favicon.ico', async () => {
    const ico = fs.readFileSync(file('favicon.ico'));
    assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], [0, 1, 3]);
    const sizes = [];
    for (let i = 0; i < 3; i++) {
      const e = 6 + 16 * i;
      const png = ico.subarray(ico.readUInt32LE(e + 12), ico.readUInt32LE(e + 12) + ico.readUInt32LE(e + 8));
      const meta = await sharp(png).metadata();
      assert.equal(meta.width, ico.readUInt8(e));
      sizes.push(meta.width);
    }
    assert.deepEqual(sizes, [16, 32, 48]);
  });

  it('is monochrome: grays only', async () => {
    for (const name of ['icon-512.png', 'maskable-512.png', 'apple-touch-icon.png']) {
      const { data, channels } = await pixels(file(name));
      for (let i = 0; i < data.length; i += channels) {
        assert.ok(Math.abs(data[i] - data[i + 1]) <= 1 && Math.abs(data[i + 1] - data[i + 2]) <= 1, `${name}: a gray at byte ${i}`);
      }
    }
  });

  it('keeps the 16 px favicon readable: the light mark stands out on the dark tile', async () => {
    const ico = fs.readFileSync(file('favicon.ico'));
    const { data, channels } = await pixels(ico.subarray(ico.readUInt32LE(18), ico.readUInt32LE(18) + ico.readUInt32LE(14)));
    const at = (x, y) => data[(y * 16 + x) * channels];
    assert.ok(at(4, 4) > 200, 'the first pixel of the mark is light');
    assert.ok(at(1, 8) < 60, 'the tile is dark');
    assert.ok(at(7, 9) > 150, 'the lens ring');
    assert.ok(at(9, 9) < 120, 'the lens opening');
  });

  it('has a dark mode version in favicon.svg', () => {
    const svg = fs.readFileSync(file('favicon.svg'), 'utf8');
    assert.match(svg, /@media \(prefers-color-scheme:dark\)\{\.tile\{fill:#e8e8e8\}\.mark\{fill:#1c1c1c\}/);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 16 16">/);
    assert.doesNotMatch(svg, /<script|href=|url\(/i, 'nothing external or active');
  });

  it('keeps the maskable design inside the safe zone (a circle of 40% of the size)', async () => {
    for (const name of ['maskable-192.png', 'maskable-512.png']) {
      const { data, width, channels } = await pixels(file(name));
      const tile = data[0];
      const c = width / 2;
      for (let y = 0; y < width; y++) {
        for (let x = 0; x < width; x++) {
          if (Math.hypot(x + 0.5 - c, y + 0.5 - c) <= width * 0.4) continue;
          assert.ok(Math.abs(data[(y * width + x) * channels] - tile) <= 2, `${name}: (${x}, ${y}) outside the safe zone is plain tile`);
        }
      }
    }
  });

  it('writes the <head> links, relative, and every file they name exists', () => {
    assert.equal(icons.currentLinks(), icons.headLinks());
    for (const [, href] of icons.headLinks().matchAll(/href="([^"]+)"/g)) {
      assert.doesNotMatch(href, /^\/|:/);
      assert.ok(fs.existsSync(path.join(ROOT, href)), href);
    }
  });
});
