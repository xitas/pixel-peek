'use strict';
/*
 * The license: LICENSE is the unmodified PolyForm Noncommercial License 1.0.0
 * (with the Required Notice line the license provides for), package.json
 * names it, other licenses appear only for development dependencies, and
 * "open source" never describes this project.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
// SHA-256 of PolyForm-Noncommercial-1.0.0.md as published by the PolyForm Project
// (github.com/polyformproject/polyform-licenses, tag 1.0.0).
const OFFICIAL_SHA256 = 'c0ea4a896d2c8c394b29f9427589996db826cd501c512279ff0ed3ef48fabbe5';
const NOTICE = /^Required Notice: Copyright \(c\) \d{4}(?:-\d{4})? xitas\n\n/;

describe('license', () => {
  it('LICENSE is the unmodified PolyForm Noncommercial License 1.0.0, with its Required Notice', () => {
    const text = read('LICENSE');
    assert.match(text, NOTICE);
    const body = text.replace(NOTICE, '');
    assert.equal(crypto.createHash('sha256').update(body).digest('hex'), OFFICIAL_SHA256, 'the license text differs from the official one');
    assert.match(body, /^# PolyForm Noncommercial License 1\.0\.0\n\n<https:\/\/polyformproject\.org\/licenses\/noncommercial\/1\.0\.0>/);
  });

  it('package.json names it, and the project has no runtime dependencies', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.equal(pkg.license, 'PolyForm-Noncommercial-1.0.0');
    assert.equal(pkg.dependencies, undefined, 'dependencies are for development only');
    const lock = JSON.parse(read('package-lock.json'));
    for (const [name, entry] of Object.entries(lock.packages)) {
      if (name) assert.equal(entry.dev, true, `${name} must be a development dependency`);
    }
  });

  it('no other license describes the project, and it is never called open source', () => {
    const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n')
      // Tests carry made-up metadata (rights such as "CC0"); the lock file lists the dev dependencies' licenses.
      .filter((f) => f && !f.startsWith('tests/') && f !== 'package-lock.json' && /\.(md|html|js|json|webmanifest|txt|xml|yml|css|svg)$|^LICENSE$/.test(f));
    assert.ok(files.includes('README.md') && files.includes('index.html'));
    for (const f of files) {
      const text = read(f);
      assert.doesNotMatch(text, /open[\s-]?source/i, `${f} calls something open source`);
      assert.doesNotMatch(text, /\b(MIT|Apache|GPL|LGPL|BSD|ISC|Creative Commons|CC-BY|CC0|Unlicense|MPL)\b/, `${f} names another license`);
    }
    // The README and the page say what the license is.
    assert.match(read('README.md'), /PolyForm Noncommercial License 1\.0\.0/);
  });
});
