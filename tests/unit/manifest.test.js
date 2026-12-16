'use strict';
/*
 * The app manifest (manifest.webmanifest): valid JSON with the names, scope,
 * colors from the light theme, every icon present at its stated size, the
 * shortcut, the file types the installed app opens, and no share target.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const V = require('../../assets/js/view.js');

const ROOT = path.join(__dirname, '..', '..');
const text = fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8');
const manifest = JSON.parse(text);
const css = fs.readFileSync(path.join(ROOT, 'assets/css/style.css'), 'utf8');
const lightBg = /:root \{[^}]*--bg: (#[0-9a-f]{6});/.exec(css)[1];
const SITE = 'https://xitas.github.io/pixel-peek/manifest.webmanifest';

describe('app manifest', () => {
  it('has the names, description, start_url and scope (relative: /pixel-peek/ on GitHub Pages), standalone', () => {
    assert.equal(manifest.name, 'PixelPeek – Image Metadata Viewer');
    assert.equal(manifest.short_name, 'PixelPeek');
    assert.ok(manifest.short_name.length <= 12);
    assert.ok(manifest.description.length > 30 && manifest.description.length < 200);
    assert.equal(new URL(manifest.start_url, SITE).href, 'https://xitas.github.io/pixel-peek/');
    assert.equal(new URL(manifest.scope, SITE).href, 'https://xitas.github.io/pixel-peek/');
    assert.equal(new URL(manifest.id, SITE).href, 'https://xitas.github.io/pixel-peek/');
    assert.equal(manifest.display, 'standalone');
    const strings = JSON.stringify(manifest).match(/"(?:src|url|action|start_url|scope|id)":\s*"([^"]*)"/g);
    for (const s of strings) assert.doesNotMatch(s, /:\s*"\//, `relative: ${s}`);
  });

  it('matches the light theme\'s colors', () => {
    assert.equal(manifest.background_color, lightBg);
    assert.equal(manifest.theme_color, lightBg);
    const meta = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/name="theme-color" content="(#[0-9a-f]{6})"/)[1];
    assert.equal(manifest.theme_color, meta);
  });

  it('has every icon, present at its stated size, any and maskable', async () => {
    assert.deepEqual(manifest.icons.map((i) => `${i.sizes} ${i.purpose}`), ['192x192 any', '512x512 any', '192x192 maskable', '512x512 maskable']);
    for (const icon of [...manifest.icons, ...manifest.shortcuts.flatMap((s) => s.icons)]) {
      const meta = await sharp(path.join(ROOT, icon.src)).metadata();
      assert.equal(`${meta.width}x${meta.height}`, icon.sizes, icon.src);
      assert.equal(`image/${meta.format}`, icon.type, icon.src);
    }
  });

  it('has the "Inspect several files" shortcut', () => {
    assert.deepEqual(manifest.shortcuts.map((s) => [s.name, s.url]), [['Inspect several files', './?action=batch']]);
  });

  it('opens JPEG, PNG, WebP, GIF, TIFF, HEIC, HEIF and AVIF files, all of which an upload accepts', () => {
    assert.equal(manifest.file_handlers.length, 1);
    const [handler] = manifest.file_handlers;
    assert.equal(handler.action, './');
    assert.equal(handler.launch_type, undefined, 'single-client: several files arrive together, for the list');
    assert.deepEqual(Object.keys(handler.accept), ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/tiff', 'image/heic', 'image/heif', 'image/avif']);
    const extensions = Object.values(handler.accept).flat().map((e) => e.slice(1));
    assert.deepEqual(extensions.slice().sort(), V.ACCEPTED_EXTENSIONS.slice().sort());
    for (const mime of Object.keys(handler.accept)) assert.ok(V.ACCEPTED_MIME.includes(mime), mime);
    assert.deepEqual(manifest.launch_handler, { client_mode: 'focus-existing' });
  });

  it('has no share target: that would mean the service worker receiving users\' images', () => {
    assert.equal(manifest.share_target, undefined);
    assert.doesNotMatch(text, /share_target|share-target/i);
    assert.deepEqual(Object.keys(manifest).sort(), [
      'background_color', 'description', 'display', 'file_handlers', 'icons', 'id', 'launch_handler', 'name', 'scope', 'short_name', 'shortcuts', 'start_url', 'theme_color',
    ]);
  });

  it('is added to the page only over http and https, so file:// logs no error', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.doesNotMatch(html, /<link[^>]+rel="manifest"/);
    assert.match(html, /if \(\/\^https\?:\$\/\.test\(location\.protocol\)\) \{\s*var manifest = document\.createElement\('link'\);\s*manifest\.rel = 'manifest';\s*manifest\.href = 'manifest\.webmanifest';/);
  });
});
