'use strict';
/* Hostile text must be handled in linear time: megabytes in well under a second. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const B = require('../../assets/js/bytes.js');
const { XMP_PROPS, parseXmp } = require('../../assets/js/xmp.js');

const MB = 1024 * 1024;
const fill = (part, size = 4 * MB) => part.repeat(Math.ceil(size / part.length));

function fast(name, fn) {
  const start = performance.now();
  const value = fn();
  const ms = performance.now() - start;
  assert.ok(ms < 600, `${name} took ${Math.round(ms)} ms`);
  return value;
}

describe('hostile text is read in linear time', () => {
  it('XMP: megabytes of unclosed tags, "<", attributes and lists', () => {
    for (const [key] of XMP_PROPS) assert.deepEqual(fast(key, () => parseXmp(fill(`<${key}>`, MB))).fields, []);
    fast('"<" run', () => parseXmp(`<dc:title>${fill('<')}</dc:title>`));
    fast('"<" without close', () => parseXmp(`<dc:title>${fill('<')}`));
    fast('"<a" run', () => parseXmp(`<dc:title>${fill('<a ')}</dc:title>`));
    fast('unclosed list items', () => parseXmp(`<dc:title>${fill('<rdf:li>')}</dc:title>`));
    fast('empty list items', () => parseXmp(`<dc:title>${fill('<rdf:li/>')}</dc:title>`));
    fast('attributes without value', () => parseXmp(fill(' dc:title = ')));
    fast('attributes with spaces', () => parseXmp(` dc:title${fill(' ')}x`));
    fast('near misses', () => parseXmp(fill('<dc:titles>')));
    fast('entities', () => parseXmp(`<dc:title>${fill('&#x1')}</dc:title>`));
  });

  it('text: megabytes of NULs, spaces and control characters', () => {
    assert.equal(fast('NULs', () => B.cleanText(`${fill('\0')}x`)), 'x');
    assert.equal(fast('NULs at the end', () => B.cleanText(`x${fill('\0')}`)), 'x');
    assert.equal(fast('spaces', () => B.cleanText(`a${fill(' ')}b`)).length, 4 * MB + 2);
    fast('truncate', () => B.truncate(fill('😀')));
  });
});
