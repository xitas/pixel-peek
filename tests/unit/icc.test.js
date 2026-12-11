'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const { parseIcc } = require('../../assets/js/icc.js');

describe('icc.js', () => {
  it('reads a v4 profile with an mluc description', () => {
    const p = I.icc();
    assert.deepEqual(parseIcc(p), { colorSpace: 'RGB', deviceClass: 'Display', version: '4.3', size: p.length, description: 'PixelPeek Test RGB' });
  });

  it('reads a v2 profile with a desc description', () => {
    const p = parseIcc(I.icc({ v4: false, description: 'Old style', colorSpace: 'CMYK', deviceClass: 'prtr' }));
    assert.deepEqual([p.version, p.colorSpace, p.deviceClass, p.description], ['2.1', 'CMYK', 'Output device', 'Old style']);
  });

  it('rejects data without the acsp signature or under 132 bytes', () => {
    assert.equal(parseIcc(new Uint8Array(200)), null);
    assert.equal(parseIcc(I.icc().subarray(0, 131)), null);
    assert.equal(parseIcc(null), null);
  });

  it('keeps the header when the tag table points outside the profile', () => {
    const p = Uint8Array.from(I.icc());
    p.set([0, 0, 0, 1, 0x64, 0x65, 0x73, 0x63, 0xff, 0xff, 0xff, 0x00], 128);
    const r = parseIcc(p);
    assert.equal(r.colorSpace, 'RGB');
    assert.equal(r.description, null);
  });
});
