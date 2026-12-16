#!/usr/bin/env node
'use strict';
/*
 * Writes the list of files the service worker keeps (sw.js), with a hash of
 * each file's contents, and a cache version made from those hashes. Run it
 * after changing any of the app's files:
 *
 *     node tools/build-sw.js        (or: npm run build-sw)
 *
 * tests/unit/sw.test.js fails when the list in sw.js is out of date, so a
 * change can't be published without a new version (which would leave
 * visitors on the old files).
 *
 * The files are everything the page loads, and nothing else: the page, its
 * styles, every script (the worker is built from them), the map data, the
 * logo, the app's icons and its manifest.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const START = '// <files> written by tools/build-sw.js; do not edit by hand';
const END = '// </files>';
const TEXT = /\.(html|css|js|json|webmanifest|svg|txt)$/;

/** Files under `dir` (relative to root), recursively, as sorted forward-slash paths. */
function walk(root, dir) {
  const out = [];
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walk(root, rel));
    else out.push(rel);
  }
  return out.sort();
}

/** The files kept when the service worker installs. */
function files(root = ROOT) {
  return [
    'index.html',
    ...(fs.existsSync(path.join(root, 'manifest.webmanifest')) ? ['manifest.webmanifest'] : []),
    'assets/css/style.css',
    ...walk(root, 'assets/js').filter((f) => f.endsWith('.js')),
    'assets/data/world.js',
    'assets/img/logo.svg',
    ...walk(root, 'assets/icons'),
  ];
}

/** A file's contents, with \n line endings for text, so a Windows checkout hashes like the server's copy. */
function contents(root, file) {
  const data = fs.readFileSync(path.join(root, file));
  return TEXT.test(file) ? Buffer.from(data.toString('utf8').replace(/\r\n/g, '\n'), 'utf8') : data;
}

function fileHash(root, file) {
  return crypto.createHash('sha256').update(contents(root, file)).digest('hex').slice(0, 16);
}

function filesBlock(root = ROOT) {
  const hashes = files(root).map((f) => [f, fileHash(root, f)]);
  const version = crypto.createHash('sha256').update(hashes.map(([f, h]) => `${f}:${h}`).join('\n')).digest('hex').slice(0, 12);
  return [
    START,
    `var VERSION = ${JSON.stringify(version)};`,
    'var FILES = {',
    hashes.map(([f, h], i) => `  ${JSON.stringify(f)}: ${JSON.stringify(h)}${i < hashes.length - 1 ? ',' : ''}`).join('\n'),
    '};',
    END,
  ].join('\n');
}

function readSw(root) {
  return fs.readFileSync(path.join(root, 'sw.js'), 'utf8').replace(/\r\n/g, '\n');
}

/** The block as it is in sw.js now. */
function currentBlock(root = ROOT) {
  const sw = readSw(root);
  const a = sw.indexOf(START);
  const b = sw.indexOf(END);
  if (a < 0 || b < a) throw new Error('sw.js has no <files> block');
  return sw.slice(a, b + END.length);
}

/** Write the block into sw.js. Returns true when it changed. */
function writeBlock(root = ROOT) {
  const sw = readSw(root);
  const next = sw.replace(currentBlock(root), filesBlock(root));
  fs.writeFileSync(path.join(root, 'sw.js'), next);
  return next !== sw;
}

module.exports = { ROOT, files, fileHash, filesBlock, currentBlock, writeBlock };

if (require.main === module) {
  const root = process.argv[2] ? path.resolve(process.argv[2]) : ROOT;
  console.log(writeBlock(root) ? 'sw.js: new file list and version written' : 'sw.js: already up to date');
}
