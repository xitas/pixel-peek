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
  it('keeps the Content-Security-Policy unchanged', () => {
    const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/);
    assert.ok(m, 'CSP meta tag present');
    assert.equal(m[1], CSP);
    assert.match(html, /<meta name="referrer" content="no-referrer">/);
  });

  it('references only relative, existing, case-correct local files', () => {
    const refs = [...html.matchAll(/\s(?:src|href)="([^"#]+)"/g)].map((m) => m[1]).filter((r) => r !== './');
    assert.ok(refs.length >= 4);
    for (const ref of refs) {
      assert.doesNotMatch(ref, /^(?:[a-z]+:|\/)/i, `${ref} must be relative`);
      assert.ok(existsExactCase(ref), `${ref} must exist with this exact case`);
    }
  });

  it('loads plain scripts (no modules, no external sources)', () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]);
    assert.ok(scripts.length >= 2);
    for (const attrs of scripts) {
      assert.match(attrs, /\ssrc="[^"]+\.js"/);
      assert.doesNotMatch(attrs, /type=|async|defer|module/);
    }
  });
});
