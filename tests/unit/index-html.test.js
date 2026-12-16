'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

const CSP = "connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'";

/** True if `rel` exists with exactly this letter case (GitHub Pages is case-sensitive). */
function existsExactCase(rel) {
  let dir = ROOT;
  for (const part of rel.split('/')) {
    if (!fs.readdirSync(dir).includes(part)) return false;
    dir = path.join(dir, part);
  }
  return true;
}

describe('index.html', () => {
  it('stores only settings, under the pixel-peek. prefix: the theme here, the rest through settings.js', () => {
    const js = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? js(path.join(dir, e.name)) : [[e.name, fs.readFileSync(path.join(dir, e.name), 'utf8')]]));
    for (const [name, source] of js(path.join(ROOT, 'assets', 'js'))) {
      if (name === 'settings.js') continue;
      assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB|caches\.|document\.cookie/, name);
    }
    const settings = fs.readFileSync(path.join(ROOT, 'assets', 'js', 'settings.js'), 'utf8');
    assert.doesNotMatch(settings, /sessionStorage|indexedDB|caches\.|document\.cookie/);
    assert.deepEqual([...settings.matchAll(/'(pixel-peek[^']*)'/g)].map((m) => m[1]), ['pixel-peek.clean-options', 'pixel-peek.cards', 'pixel-peek.columns', 'pixel-peek.theme']);
    assert.match(html, /var KEY = 'pixel-peek\.theme';/);
    assert.deepEqual([...html.matchAll(/(?:localStorage|sessionStorage)\.\w+\((\w+)/g)].map((m) => m[1]), ['KEY', 'KEY', 'KEY']);
  });

  it('keeps the Content-Security-Policy unchanged', () => {
    const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/);
    assert.ok(m, 'CSP meta tag present');
    assert.equal(m[1], CSP);
    assert.match(html, /<meta name="referrer" content="no-referrer">/);
  });

  it('references only relative, existing, case-correct local files', () => {
    const refs = [...html.matchAll(/\s(?:src|href)="([^"#]+)"/g)].map((m) => m[1]);
    assert.ok(refs.length >= 4);
    for (const ref of refs) {
      assert.doesNotMatch(ref, /^(?:[a-z]+:|\/)/i, `${ref} must be relative`);
      assert.ok(existsExactCase(ref), `${ref} must exist with this exact case`);
    }
  });

  it('loads plain scripts (no modules, no external sources), and one inline for the theme and the manifest', () => {
    const all = [...html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]);
    const scripts = all.filter((attrs) => attrs !== '');
    assert.ok(scripts.length >= 2);
    assert.equal(all.length - scripts.length, 1, 'one inline script');
    const inline = html.indexOf('<script>');
    assert.ok(inline > html.indexOf('name="theme-color"') && inline < html.indexOf('rel="stylesheet"'), 'in the head, before the styles');
    for (const attrs of scripts) {
      assert.match(attrs, /\ssrc="[^"]+\.js"/);
      assert.doesNotMatch(attrs, /type=|async|defer|module/);
    }
  });
});
