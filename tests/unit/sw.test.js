'use strict';
/*
 * The service worker (sw.js): its file list must match the files as they are
 * now, so a change can't be published without a new cache version. When the
 * first test fails, run `npm run build-sw` and commit sw.js.
 * It must only ever cache the listed files: never users' images or metadata.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const build = require('../../tools/build-sw.js');
const Pwa = require('../../assets/js/pwa.js');

const ROOT = build.ROOT;
const SW = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').replace(/\r\n/g, '\n');
const CODE = SW.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''); // without comments
const listed = () => new Function(`${build.currentBlock(ROOT)}\n; return FILES;`)();

describe('service worker: the file list', () => {
  it('lists every file with its current hash (run `npm run build-sw` if not)', () => {
    assert.equal(build.currentBlock(ROOT), build.filesBlock(ROOT), 'sw.js is out of date: run `npm run build-sw` and commit sw.js');
  });

  it('keeps everything the page loads: the page, styles, every script, the map data, the logo, the icons and the manifest', () => {
    const files = new Set(Object.keys(listed()));
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const refs = [...html.matchAll(/<(?:script|link|img)\b[^>]*\b(?:src|href)="([^"#:]+)"/g)].map((m) => m[1]).filter((r) => r !== 'index.html');
    assert.ok(refs.length > 35);
    for (const ref of refs) assert.ok(files.has(ref), `${ref} is loaded by index.html but not kept`);
    const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
    for (const f of walk('assets/js')) assert.ok(files.has(f), f);
    for (const f of walk('assets/icons')) assert.ok(files.has(f), f);
    for (const f of ['index.html', 'manifest.webmanifest', 'assets/css/style.css', 'assets/data/world.js', 'assets/img/logo.svg']) assert.ok(files.has(f), f);
    // The map's data, loaded only when a file has GPS, by its own path.
    const map = fs.readFileSync(path.join(ROOT, 'assets/js/map.js'), 'utf8');
    assert.ok(files.has(/WORLD_SRC = '([^']+)'/.exec(map)[1]));
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
    for (const icon of manifest.icons) assert.ok(files.has(icon.src), icon.src);
  });

  it('lists nothing else: no tests, tools, README, screenshots or development files', () => {
    for (const f of Object.keys(listed())) {
      assert.match(f, /^(index\.html|manifest\.webmanifest|assets\/(css|js|data|img|icons)\/)/, f);
      assert.ok(fs.existsSync(path.join(ROOT, f)), f);
    }
    const files = Object.keys(listed());
    for (const f of ['README.md', 'LICENSE', 'package.json', 'sw.js']) assert.ok(!files.includes(f), f);
    // Link previews, search files and the README's pictures are for others, not the app.
    for (const f of ['og-image.png', 'robots.txt', 'sitemap.xml', 'media/social-preview.png']) {
      assert.ok(fs.existsSync(path.join(ROOT, f)), f);
      assert.ok(!files.includes(f), f);
    }
    assert.ok(!files.some((f) => f.startsWith('media/')));
  });

  it('a changed file changes its hash and the cache version; line endings alone do not', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-peek-sw-'));
    try {
      for (const f of build.files(ROOT).concat(['sw.js'])) {
        fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
        fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f));
      }
      const version = (block) => /VERSION = "(\w+)"/.exec(block)[1];
      const before = build.filesBlock(tmp);
      const app = path.join(tmp, 'assets/js/app.js');
      fs.writeFileSync(app, fs.readFileSync(app, 'utf8').replace(/\r?\n/g, '\r\n'));
      assert.equal(build.filesBlock(tmp), before, 'Windows line endings change nothing');
      fs.appendFileSync(app, '\n// changed\n');
      assert.notEqual(version(build.filesBlock(tmp)), version(before));
      assert.equal(build.writeBlock(tmp), true);
      assert.equal(build.currentBlock(tmp), build.filesBlock(tmp));
      assert.equal(build.writeBlock(tmp), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('service worker: what it does', () => {
  it('only ever caches the listed files, and never user data', () => {
    // The only cache.put is at install, for each listed file under its own address.
    const puts = [...CODE.matchAll(/cache\.put\(([^,]+),/g)].map((m) => m[1].trim());
    assert.deepEqual(puts, ['SCOPE + file']);
    assert.match(CODE, /Object\.keys\(FILES\)\.map\(function \(file\)/);
    // The fetch handler answers listed files and the page itself from the cache, and keeps nothing.
    const fetchHandler = CODE.slice(CODE.indexOf("addEventListener('fetch'"));
    assert.doesNotMatch(fetchHandler, /\.put\(|caches\.open|\.add\(|\.addAll\(/);
    assert.match(fetchHandler, /hasOwnProperty\.call\(FILES, file\)/);
    assert.match(fetchHandler, /req\.method !== 'GET'\) return/);
    assert.match(fetchHandler, /url\.origin !== self\.location\.origin/);
    assert.doesNotMatch(CODE, /indexedDB|localStorage|sessionStorage|blob:|importScripts|postMessage/i);
    // It doesn't answer share-target posts or anything with a body.
    assert.doesNotMatch(CODE, /formData|request\.body|share/i);
  });

  it('names every cache pixel-peek., and deletes only this app\'s other versions', () => {
    assert.match(CODE, /var PREFIX = 'pixel-peek\.';/);
    assert.match(CODE, /var CACHE = PREFIX \+ 'app-' \+ VERSION;/);
    assert.match(CODE, /k\.indexOf\(PREFIX\) === 0 && k !== CACHE/);
    assert.equal([...CODE.matchAll(/caches\.open\((\w+)\)/g)].map((m) => m[1]).join(), 'CACHE');
  });

  it('waits for the user before a new version takes over', () => {
    // The only skipWaiting answers the page's message.
    assert.equal(CODE.match(/skipWaiting\(\)/g).length, 1);
    assert.match(CODE, /event\.data\.type === 'skip-waiting'\) self\.skipWaiting\(\)/);
  });

  it('is scoped by relative paths: registered as sw.js with scope ./', () => {
    const view = fs.readFileSync(path.join(ROOT, 'assets/js/pwa-view.js'), 'utf8');
    assert.match(view, /sw\.register\('sw\.js', \{ scope: '\.\/' \}\)/);
    assert.match(CODE, /var SCOPE = self\.registration\.scope;/);
  });
});

describe('the installed and offline app: decisions', () => {
  it('registers the service worker only over https or on this computer', () => {
    const at = (href) => new URL(href);
    assert.equal(Pwa.canUseServiceWorker(at('https://xitas.github.io/pixel-peek/'), true), true);
    for (const href of ['http://localhost:8000/', 'http://127.0.0.1:4173/pixel-peek/', 'http://[::1]:8080/']) {
      assert.equal(Pwa.canUseServiceWorker(at(href), true), true, href);
    }
    assert.equal(Pwa.canUseServiceWorker(at('file:///E:/code/pixel-peek/index.html'), true), false);
    assert.equal(Pwa.canUseServiceWorker(at('http://example.com/'), true), false);
    assert.equal(Pwa.canUseServiceWorker(at('https://xitas.github.io/pixel-peek/'), false), false, 'no support');
  });

  it('tells iPhones and iPads, including iPads that say they are Macs', () => {
    assert.equal(Pwa.isIOS('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'iPhone', 5), true);
    assert.equal(Pwa.isIOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5), true);
    assert.equal(Pwa.isIOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0), false);
    assert.equal(Pwa.isIOS('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32', 0), false);
    assert.equal(Pwa.IOS_TIP, 'Tap Share, then Add to Home Screen.');
  });

  it('reads the shortcut from the address, and nothing else', () => {
    assert.equal(Pwa.launchAction('https://xitas.github.io/pixel-peek/?action=batch'), 'batch');
    assert.equal(Pwa.launchAction('https://xitas.github.io/pixel-peek/index.html?x=1&action=batch'), 'batch');
    assert.equal(Pwa.launchAction('https://xitas.github.io/pixel-peek/?action=delete'), null);
    assert.equal(Pwa.launchAction('https://xitas.github.io/pixel-peek/'), null);
    assert.equal(Pwa.launchAction('not a url'), null);
  });

  it('says plainly that reloading clears the open files', () => {
    assert.equal(Pwa.updateText(false), 'A new version is available.');
    assert.equal(Pwa.updateText(true), 'A new version is available. Reloading clears the files you have open.');
  });
});
