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

// The one link to another site: PixelStudio, in the footer, opened by the user in a new tab.
const PIXELSTUDIO_LINK = /<a href="https:\/\/xitas\.github\.io\/pixelstudio\/#inspect" target="_blank" rel="noopener noreferrer">/;

describe('index.html', () => {
  it('mentions PixelStudio in one quiet footer line, a plain link to a new tab', () => {
    assert.equal(html.match(new RegExp(PIXELSTUDIO_LINK.source, 'g')).length, 1);
    const footer = html.slice(html.indexOf('<footer class="site-footer">'), html.indexOf('</footer>', html.indexOf('<footer class="site-footer">')));
    assert.match(footer, PIXELSTUDIO_LINK);
    assert.match(footer, /<p class="footer-note">PixelPeek is also the Inspect tool in <a [^>]+>PixelStudio<span class="visually-hidden"> \(opens in a new tab\)<\/span><\/a>/);
    assert.equal((html.match(/pixelstudio/gi) || []).length, 2, 'only its address and its name, nowhere else on the page');
  });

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

  it('references only relative, existing, case-correct local files (the canonical address and the PixelStudio link aside)', () => {
    const outside = html.replace(/<link rel="canonical" href="https:\/\/xitas\.github\.io\/pixel-peek\/">/, '').replace(PIXELSTUDIO_LINK, '');
    const refs = [...outside.matchAll(/\s(?:src|href)="([^"#]+)"/g)].map((m) => m[1]);
    assert.ok(refs.length >= 4);
    for (const ref of refs) {
      assert.doesNotMatch(ref, /^(?:[a-z]+:|\/)/i, `${ref} must be relative`);
      assert.ok(existsExactCase(ref), `${ref} must exist with this exact case`);
    }
  });

  it('loads plain scripts (no modules, no external sources), and one inline for the theme and the manifest', () => {
    // The JSON-LD block is data for search engines, never run (tested below).
    const all = [...html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]).filter((attrs) => attrs !== ' type="application/ld+json"');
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

  it('has link previews (Open Graph, Twitter), a canonical link and WebApplication structured data', () => {
    const meta = (attr, name) => (new RegExp(`<meta ${attr}="${name}" content="([^"]*)">`).exec(html) || [])[1];
    const SITE = 'https://xitas.github.io/pixel-peek/';
    assert.match(html, /<link rel="canonical" href="https:\/\/xitas\.github\.io\/pixel-peek\/">/);
    assert.equal(meta('property', 'og:url'), SITE);
    assert.equal(meta('property', 'og:type'), 'website');
    assert.equal(meta('property', 'og:title'), 'PixelPeek – Image Metadata Viewer');
    assert.equal(meta('property', 'og:description'), meta('name', 'description'));
    assert.equal(meta('property', 'og:image'), `${SITE}og-image.png`);
    assert.deepEqual([meta('property', 'og:image:width'), meta('property', 'og:image:height')], ['1200', '630']);
    assert.ok(meta('property', 'og:image:alt').length > 40);
    assert.equal(meta('name', 'twitter:card'), 'summary_large_image');
    assert.ok(existsExactCase('og-image.png'));

    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    assert.equal(blocks.length, 1);
    const ld = JSON.parse(blocks[0][1]);
    assert.equal(ld['@context'], 'https://schema.org');
    assert.equal(ld['@type'], 'WebApplication');
    assert.equal(ld.url, SITE);
    assert.equal(ld.image, `${SITE}og-image.png`);
    assert.equal(ld.license, 'https://polyformproject.org/licenses/noncommercial/1.0.0/');
    assert.doesNotMatch(blocks[0][1], /<\//, 'nothing that could end the block early');
  });

  it('has a social preview for the repository: a 1280 × 640 PNG below 1 MB', () => {
    const png = fs.readFileSync(path.join(ROOT, 'media/social-preview.png'));
    assert.equal(png.toString('latin1', 1, 4), 'PNG');
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1280, 640]);
    assert.ok(png.length < 1024 * 1024, `${png.length} bytes`);
  });

  it('has robots.txt and sitemap.xml for the site', () => {
    // Git may check text files out with CRLF line ends on Windows.
    const robots = fs.readFileSync(path.join(ROOT, 'robots.txt'), 'utf8').replace(/\r\n/g, '\n');
    assert.match(robots, /^User-agent: \*\nAllow: \/\n/);
    assert.match(robots, /Sitemap: https:\/\/xitas\.github\.io\/pixel-peek\/sitemap\.xml/);
    const sitemap = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
    assert.match(sitemap, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
    assert.match(sitemap, /<loc>https:\/\/xitas\.github\.io\/pixel-peek\/<\/loc>/);
    assert.match(sitemap, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
  });
});
