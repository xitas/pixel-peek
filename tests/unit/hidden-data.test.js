'use strict';
/* Hidden data: embedded thumbnails, extra images, data after the end, unknown segments. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const MD = require('../helpers/load.js').metadata();
const Jpeg = require('../../assets/js/formats/jpeg.js');
const X = require('../../assets/js/xmp.js');

const { J, P, W } = I;
const analyze = (u8) => MD.analyze(Uint8Array.from(u8).buffer);
const FAKE_JPEG = Uint8Array.of(0xff, 0xd8, 0xff, 0xdb, 1, 2, 3, 0xff, 0xd9);

describe('thumbnails', () => {
  it('extracts the EXIF thumbnail (IFD1) from JPEG, PNG and WebP', async () => {
    const exif = I.cameraExif({ thumbnail: FAKE_JPEG });
    for (const file of [I.jpeg([J.exif(exif), J.sof()]), I.png({ before: [P.exif(exif)] }), W.riff([W.vp8x({ width: 4, height: 4, exif: true }), W.vp8(4, 4), W.chunk('EXIF', exif)])]) {
      const r = await analyze(file);
      assert.deepEqual(r.thumbnails.map((t) => [t.source, Array.from(t.bytes)]), [['EXIF', Array.from(FAKE_JPEG)]]);
    }
  });

  it('skips a thumbnail outside the block or over 256 KB, and IFD1 of a TIFF file (a page)', async () => {
    const outside = I.tiff({ ifd0: [], ifd1: [{ tag: 0x0201, type: I.T.LONG, value: 999999 }, { tag: 0x0202, type: I.T.LONG, value: 10 }] });
    assert.deepEqual((await analyze(I.jpeg([J.exif(outside), J.sof()]))).thumbnails, []);
    const huge = I.cameraExif({ thumbnail: new Uint8Array(256 * 1024 + 1) });
    assert.deepEqual((await analyze(I.png({ before: [P.exif(huge)] }))).thumbnails, []);
    assert.deepEqual((await analyze(I.tiff({ ifd0: [{ tag: 0x0100, type: I.T.SHORT, value: 1 }], thumbnail: FAKE_JPEG }))).thumbnails, []);
  });

  it('extracts the Photoshop thumbnail (APP13), new and legacy', async () => {
    for (const legacy of [false, true]) {
      const r = await analyze(I.jpeg([J.photoshop({ thumbnail: FAKE_JPEG, iptc: true, legacy }), J.sof()]));
      assert.deepEqual(r.thumbnails.map((t) => [t.source, t.bytes.length]), [['Photoshop', FAKE_JPEG.length]]);
    }
    assert.deepEqual((await analyze(I.jpeg([J.photoshop({ iptc: true }), J.sof()]))).thumbnails, []);
    const broken = I.jpegSeg(0xed, I.concat('Photoshop 3.0\0', '8BIM', [4, 0x0c, 0, 0], I.be32(999999)));
    assert.deepEqual((await analyze(I.jpeg([broken, J.sof()]))).thumbnails, [], 'a size past the end');
  });

  it('extracts the XMP thumbnail (xmpGImg), and only a real JPEG', async () => {
    const r = await analyze(I.jpeg([J.xmp(I.xmp({ extra: I.xmpThumbnail(FAKE_JPEG) })), J.sof()]));
    assert.deepEqual(r.thumbnails.map((t) => [t.source, Array.from(t.bytes)]), [['XMP', Array.from(FAKE_JPEG)]]);
    assert.ok(!('thumbnail' in r.xmp));
    assert.equal(X.xmpThumbnail('<xmpGImg:image>not base64!</xmpGImg:image>'), null);
    assert.equal(X.xmpThumbnail(`<xmpGImg:image>${Buffer.from('plain text').toString('base64')}</xmpGImg:image>`), null);
  });

  it('lists every source in order: EXIF, Photoshop, XMP', async () => {
    const r = await analyze(I.jpeg([J.exif(I.cameraExif({ thumbnail: FAKE_JPEG })), J.photoshop({ thumbnail: FAKE_JPEG }), J.xmp(I.xmp({ extra: I.xmpThumbnail(FAKE_JPEG) })), J.sof()]));
    assert.deepEqual(r.thumbnails.map((t) => t.source), ['EXIF', 'Photoshop', 'XMP']);
  });
});

describe('XMP edit history', () => {
  it('counts history steps and lists document IDs', () => {
    assert.deepEqual(X.parseXmp(I.xmp({ extra: I.XMP_HISTORY })).history, { events: 3, photoshopHistory: false, ids: ['xmpMM:DocumentID', 'xmpMM:InstanceID', 'xmpMM:OriginalDocumentID'] });
    assert.deepEqual(X.parseXmp('<x photoshop:History="Opened"/>').history, { events: 0, photoshopHistory: true, ids: [] });
    assert.deepEqual(X.parseXmp('<x/>').history, { events: 0, photoshopHistory: false, ids: [] });
  });
});

describe('extra images (MPF)', () => {
  it('reads the multi-picture index, in both byte orders', async () => {
    for (const le of [false, true]) {
      const seg = J.mpfIndex([[0x030000, 5000, 0], [0x020002, 3000, 4000], [0x000000, 1200, 7000]], le);
      const r = await analyze(I.jpeg([J.jfif(), seg, J.sof()]));
      const header = 2 + 18 + 8; // SOI, the JFIF segment, then the MPF segment's marker, length and "MPF\0"
      assert.deepEqual(r.multiPicture, [
        { type: 'Primary image', size: 5000, offset: 0 },
        { type: 'Stereo (disparity) image', size: 3000, offset: header + 4000 },
        { type: 'Unspecified image (often a depth or gain map)', size: 1200, offset: header + 7000 },
      ]);
      assert.equal(Object.fromEntries(r.encoding)['Multi-Picture Format'], 'Yes – file contains additional embedded images');
    }
  });

  it('names unknown types by number and warns about a broken index', async () => {
    assert.equal((await analyze(I.jpeg([J.mpfIndex([[0x030000, 1, 0], [0x050005, 1, 9]]), J.sof()]))).multiPicture[1].type, 'Image type 0x050005');
    const broken = await analyze(I.jpeg([I.jpegSeg(0xe2, I.concat('MPF\0', 'XX', new Uint8Array(10))), J.sof()]));
    assert.equal(broken.multiPicture, null);
    assert.match(broken.warnings.join(), /multi-picture index is present but could not be read/);
  });
});
