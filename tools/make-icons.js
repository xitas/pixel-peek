#!/usr/bin/env node
'use strict';
/*
 * Makes PixelPeek's app icons from the logo (assets/img/logo.svg), and writes
 * the <head> links between the app-icon markers in index.html. The files are
 * committed; run this again after changing the design:
 *
 *     node tools/make-icons.js        (or: npm run icons)
 *
 * Then run `npm run build-sw`, since the icons are part of what the service
 * worker keeps for offline use.
 *
 * The design is the logo's: a 2 × 2 block of pixels in three grays and a
 * magnifying glass over them, redrawn on a 16-unit grid so that at 16 px
 * every edge falls on a whole pixel and the favicon stays readable.
 * Monochrome, in the light theme's colors: a light mark on a dark gray tile.
 * favicon.svg swaps them in dark mode, so it stands out on a dark tab bar.
 *
 * Files (assets/icons/):
 *   favicon.ico            16, 32 and 48 px (PNG inside)
 *   favicon.svg            any size, with the dark mode version
 *   apple-touch-icon.png   180 px, full bleed (iOS rounds the corners itself)
 *   icon-192.png, icon-512.png           rounded tile, for "any" use
 *   maskable-192.png, maskable-512.png   full bleed, the mark inside the safe zone
 *
 * PNGs are drawn by sharp, a development dependency already used by the tests.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const DIR = 'assets/icons/';

// The light theme's --solid and --bg, and for favicon.svg in dark mode its --solid and --bg.
const COLORS = {
  tile: '#262626',
  mark: '#ffffff',
  darkTile: '#e8e8e8',
  darkMark: '#1c1c1c',
};

/**
 * The mark, on the 16-unit grid, between 3 and 13 on both axes (10 × 10):
 * three pixels (the fourth sits under the lens, as in the logo), a lens ring
 * and its handle.
 */
function markShapes() {
  return [
    '<rect x="3" y="3" width="3" height="3" rx=".5"/>',
    '<rect x="7" y="3" width="3" height="3" rx=".5" fill-opacity=".6"/>',
    '<rect x="3" y="7" width="3" height="3" rx=".5" fill-opacity=".6"/>',
    // The ring's outer edge runs from 7 to 12 and its inner edge from 8.2 to 10.8: on whole pixels at 16 px.
    '<circle cx="9.5" cy="9.5" r="1.9" fill="none" stroke-width="1.2" class="ring"/>',
    '<path d="M11.3 11.3L13 13" fill="none" stroke-width="1.6" stroke-linecap="round" class="ring"/>',
  ].join('');
}

/**
 * The layouts: the canvas is `grid` units wide, the mark (3–13 on a 16 grid,
 * so centered at 8) is moved by `shift`, and the tile's corner radius is
 * `radius` (0: full bleed).
 * - favicon and "any" icons: a rounded tile.
 * - apple: full bleed, a little more margin.
 * - maskable: full bleed on a 24 grid, the mark centered: its corners are
 *   5√2 ≈ 7.1 units from the center, inside the safe zone (a circle of 40% of
 *   24 = 9.6 units).
 */
const LAYOUTS = {
  tile: { grid: 16, shift: 0, radius: 3.5 },
  apple: { grid: 20, shift: 2, radius: 0 },
  maskable: { grid: 24, shift: 4, radius: 0 },
};

function svgFor(layout, { dark = false } = {}) {
  const { grid, shift, radius } = LAYOUTS[layout];
  const style = dark
    ? `.tile{fill:${COLORS.tile}}.mark{fill:${COLORS.mark}}.ring{stroke:${COLORS.mark}}` +
      `@media (prefers-color-scheme:dark){.tile{fill:${COLORS.darkTile}}.mark{fill:${COLORS.darkMark}}.ring{stroke:${COLORS.darkMark}}}`
    : null;
  const tile = `<rect class="tile" width="${grid}" height="${grid}"${radius ? ` rx="${radius}"` : ''}${style ? '' : ` fill="${COLORS.tile}"`}/>`;
  const mark = markShapes().replace(/class="ring"/g, style ? 'class="ring"' : `stroke="${COLORS.mark}"`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${grid} ${grid}">${style ? `<style>${style}</style>` : ''}` +
    `${tile}<g class="mark"${style ? '' : ` fill="${COLORS.mark}"`}${shift ? ` transform="translate(${shift} ${shift})"` : ''}>${mark}</g></svg>\n`;
}

/** An SVG drawn at `size` px, as PNG bytes. */
async function png(svg, size) {
  const sharp = require('sharp');
  const grid = Number(/viewBox="0 0 (\d+)/.exec(svg)[1]);
  // Rendered at a density that gives `size` px directly, so nothing is scaled afterwards.
  return sharp(Buffer.from(svg), { density: (72 * size) / grid }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();
}

/** An .ico file holding PNG images (supported by every current browser and Windows). */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // 1: icon
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt8(0, e + 2); // no palette
    header.writeUInt8(0, e + 3);
    header.writeUInt16LE(1, e + 4); // planes
    header.writeUInt16LE(32, e + 6); // bits per pixel
    header.writeUInt32LE(data.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((i) => i.data)]);
}

/** Every icon file: { name: Buffer }. */
async function build() {
  const tile = svgFor('tile');
  return {
    'favicon.ico': ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await png(tile, size) })))),
    'favicon.svg': Buffer.from(svgFor('tile', { dark: true })),
    'apple-touch-icon.png': await png(svgFor('apple'), 180),
    'icon-192.png': await png(tile, 192),
    'icon-512.png': await png(tile, 512),
    'maskable-192.png': await png(svgFor('maskable'), 192),
    'maskable-512.png': await png(svgFor('maskable'), 512),
  };
}

const START = '<!-- app-icon: written by tools/make-icons.js -->';
const END = '<!-- /app-icon -->';

/** The <head> links. Relative paths: the site lives in a folder on GitHub Pages. */
function headLinks() {
  return [
    START,
    `<link rel="icon" href="${DIR}favicon.ico" sizes="16x16 32x32 48x48">`,
    `<link rel="icon" href="${DIR}favicon.svg" type="image/svg+xml">`,
    `<link rel="apple-touch-icon" href="${DIR}apple-touch-icon.png">`,
    END,
  ].map((l) => '  ' + l).join('\n');
}

/** The links block as it is in index.html now. */
function currentLinks(root = ROOT) {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
  const a = html.lastIndexOf('\n', html.indexOf(START)) + 1;
  const b = html.indexOf(END);
  if (a <= 0 || b < a) throw new Error('index.html has no app-icon markers');
  return html.slice(a, b + END.length);
}

async function writeAll(root = ROOT) {
  fs.mkdirSync(path.join(root, DIR), { recursive: true });
  for (const [name, data] of Object.entries(await build())) {
    fs.writeFileSync(path.join(root, DIR, name), data);
    console.log(`${DIR}${name}: ${data.length} bytes`);
  }
  const file = path.join(root, 'index.html');
  const html = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  fs.writeFileSync(file, html.replace(currentLinks(root), headLinks()));
  console.log('index.html: <head> links written');
}

module.exports = { DIR, COLORS, LAYOUTS, markShapes, svgFor, png, ico, build, headLinks, currentLinks };

if (require.main === module) writeAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
