'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const TIFF = require('../../assets/js/tiff.js');

const { T } = I;
const parse = (u8) => TIFF.parseTiff(u8.buffer, u8.byteOffset, u8.byteLength);
const tag = (ifd, t) => TIFF.getTag(ifd, t);

describe('tiff.js: header', () => {
  it('rejects short, unknown byte order and wrong identifier', () => {
    assert.throws(() => parse(I.bytes('II*')), /TIFF header is too short/);
    assert.throws(() => parse(I.concat('XX', [42, 0, 8, 0, 0, 0])), /invalid TIFF byte order/);
    assert.throws(() => parse(I.concat('II', [43, 0, 8, 0, 0, 0])), /invalid TIFF identifier/);
    assert.throws(() => parse(I.concat('II', [42, 0, 0xff, 0, 0, 0])), /could not read the primary image directory/);
  });

  it('reads at an offset inside a larger buffer', () => {
    const t = I.tiff({ ifd0: [{ tag: 0x0100, type: T.SHORT, value: 77 }] });
    const wrapped = I.concat(new Uint8Array(13), t);
    const r = TIFF.parseTiff(wrapped.buffer, 13, t.length);
    assert.equal(tag(r.ifd0, 0x0100), 77);
  });
});

describe('tiff.js: values', () => {
  for (const le of [true, false]) {
    it(`reads every value type (${le ? 'little' : 'big'}-endian)`, () => {
      const r = parse(I.tiff({
        le,
        ifd0: [
          { tag: 1, type: T.BYTE, value: 200 },
          { tag: 2, type: T.ASCII, value: 'Café\0junk' },
          { tag: 3, type: T.SHORT, value: [1, 65535] },
          { tag: 4, type: T.LONG, value: 4000000000 },
          { tag: 5, type: T.RATIONAL, value: [[1, 3], [5, 0]] },
          { tag: 6, type: T.SBYTE, value: [255, 1] },
          { tag: 7, type: T.UNDEFINED, value: [9, 8, 7] },
          { tag: 8, type: T.SSHORT, value: 0xfffe },
          { tag: 9, type: T.SLONG, value: -5 },
          { tag: 10, type: T.SRATIONAL, value: [[-3 >>> 0, 4]] },
          { tag: 11, type: T.FLOAT, value: 1.5 },
          { tag: 12, type: T.DOUBLE, value: Math.PI },
          { tag: 13, type: T.IFD, value: 1234 },
        ],
      }));
      const ifd = r.ifd0;
      assert.equal(r.littleEndian, le);
      assert.equal(tag(ifd, 1), 200);
      assert.equal(tag(ifd, 2), 'Café');
      assert.deepEqual(tag(ifd, 3), [1, 65535]);
      assert.equal(tag(ifd, 4), 4000000000);
      assert.equal(tag(ifd, 5)[0], 1 / 3);
      assert.ok(Number.isNaN(tag(ifd, 5)[1]), 'zero denominator is NaN');
      assert.deepEqual(tag(ifd, 6), [-1, 1], 'SBYTE is signed');
      assert.deepEqual(Array.from(tag(ifd, 7)), [9, 8, 7]);
      assert.equal(tag(ifd, 8), -2);
      assert.equal(tag(ifd, 9), -5);
      assert.equal(tag(ifd, 10), -0.75);
      assert.equal(tag(ifd, 11), 1.5);
      assert.equal(tag(ifd, 12), Math.PI);
      assert.equal(tag(ifd, 13), 1234);
    });
  }

  it('skips entries with unknown types, zero counts or out-of-range data', () => {
    const r = parse(I.tiff({ ifd0: [
      { tag: 1, type: 99, count: 1, offset: 0 },
      { tag: 2, type: T.SHORT, count: 0, offset: 0 },
      { tag: 3, type: T.LONG, count: 0x40000000, offset: 8 },
      { tag: 4, type: T.ASCII, count: 10, offset: 0xfffffff0 },
      { tag: 5, type: T.SHORT, value: 1 },
    ] }));
    assert.deepEqual([...r.ifd0.tags.keys()], [5]);
  });
});

describe('tiff.js: limits', () => {
  it('reads at most MAX_IFD_ENTRIES entries per directory', () => {
    assert.equal(TIFF.MAX_IFD_ENTRIES, 1024);
    const entries = Array.from({ length: 1100 }, (_, i) => ({ tag: 0x1000 + i, type: T.SHORT, value: i }));
    assert.equal(parse(I.tiff({ ifd0: entries })).ifd0.tags.size, 1024);
  });

  it('omits arrays longer than MAX_ARRAY_VALUES', () => {
    assert.equal(TIFF.MAX_ARRAY_VALUES, 4096);
    const r = parse(I.tiff({ ifd0: [{ tag: 1, type: T.SHORT, value: new Array(4097).fill(1) }, { tag: 2, type: T.SHORT, value: new Array(4096).fill(1) }] }));
    assert.deepEqual(tag(r.ifd0, 1), { omitted: true, count: 4097 });
    assert.equal(tag(r.ifd0, 2).length, 4096);
  });

  it('stops the directory chain at MAX_DIRECTORIES', () => {
    assert.equal(TIFF.MAX_DIRECTORIES, 512);
    assert.equal(parse(I.tiff({ ifd0: [{ tag: 1, type: T.SHORT, value: 1 }], pages: 600 })).directoryCount, 512);
    assert.equal(parse(I.tiff({ ifd0: [{ tag: 1, type: T.SHORT, value: 1 }], pages: 3 })).directoryCount, 4);
  });

  it('never revisits a directory (loops and self-pointers)', () => {
    const looped = parse(I.tiff({ ifd0: [{ tag: 1, type: T.SHORT, value: 1 }], pages: 2, loop: true }));
    assert.equal(looped.directoryCount, 3);
    const self = I.tiff({ ifd0: [{ tag: 0x8769, type: T.LONG, value: 8 }] });
    assert.equal(parse(self).exif, null, 'an EXIF pointer back to IFD0 is ignored');
  });

  it('reads EXIF, GPS and IFD1 directories', () => {
    const r = parse(I.cameraExif());
    assert.ok(r.exif.tags.size > 20);
    assert.ok(r.gps.tags.size > 10);
    assert.equal(tag(r.ifd1, 0x0202), 2048);
  });
});

describe('tiff.js: tiffFromBytes', () => {
  it('accepts EXIF blocks with or without the Exif header', () => {
    for (const data of [I.cameraExif(), I.concat('Exif\0\0', I.cameraExif())]) {
      const out = { warnings: [] };
      TIFF.tiffFromBytes(data, out, 'Block');
      assert.ok(out.tiff.ifd0);
      assert.deepEqual(out.warnings, []);
    }
  });

  it('turns failures into a labelled warning', () => {
    const out = { warnings: [] };
    TIFF.tiffFromBytes(I.bytes('Exif\0\0nope-nope'), out, 'The eXIf chunk');
    assert.equal(out.tiff, undefined);
    assert.deepEqual(out.warnings, ['The eXIf chunk is present but could not be read (invalid TIFF byte order).']);
  });
});
