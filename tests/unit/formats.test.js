'use strict';
/* Direct tests of the format modules (analyze() covers them end to end). */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const Jpeg = require('../../assets/js/formats/jpeg.js');
const Png = require('../../assets/js/formats/png.js');
const Gif = require('../../assets/js/formats/gif.js');
const Webp = require('../../assets/js/formats/webp.js');
const TiffFile = require('../../assets/js/formats/tiff-file.js');

const blank = () => ({ encoding: [], text: [], warnings: [], tiff: null, xmpString: null, icc: null, animation: null });
async function run(mod, data) {
  const u8 = I.bytes(data);
  const out = blank();
  await mod.parse(u8.buffer, u8, out);
  return out;
}

describe('formats', () => {
  it('each module exposes parse(buffer, bytes, out)', () => {
    for (const m of [Jpeg, Png, Gif, Webp, TiffFile]) assert.equal(typeof m.parse, 'function');
  });

  it('JPEG: names chroma subsampling', () => {
    const c = (y, cb, cr) => [{ h: y[0], v: y[1] }, { h: cb[0], v: cb[1] }, { h: cr[0], v: cr[1] }];
    assert.equal(Jpeg.chromaSubsampling(c([1, 1], [1, 1], [1, 1])), '4:4:4 (no subsampling)');
    assert.equal(Jpeg.chromaSubsampling(c([2, 1], [1, 1], [1, 1])), '4:2:2');
    assert.equal(Jpeg.chromaSubsampling(c([3, 1], [1, 1], [1, 1])), 'Non-standard (3×1, 1×1)');
    assert.equal(Jpeg.chromaSubsampling(c([2, 2], [1, 1], [2, 1])), 'Non-standard');
    assert.equal(Jpeg.chromaSubsampling([{ h: 1, v: 1 }]), null);
  });

  it('JPEG: leaves EXIF for analyze() to interpret', async () => {
    const out = await run(Jpeg, I.jpeg([I.J.exif(I.cameraExif()), I.J.sof()]));
    assert.ok(out.tiff && out.tiff.ifd0);
    assert.equal(out.exif, undefined);
  });

  it('PNG: decodes ImageMagick raw profiles and rejects short ones', () => {
    assert.deepEqual(Array.from(Png.decodeRawProfile('\nexif\n8\n0102030405060708\n')), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal(Png.decodeRawProfile('\nexif\n2\n0102\n'), null);
    assert.equal(Png.decodeRawProfile('x'), null);
  });

  it('PNG: throws without IHDR (analyze() turns it into a warning)', async () => {
    await assert.rejects(run(Png, I.concat([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], I.pngChunk('IEND'))), /missing IHDR/);
  });

  it('GIF, WebP and TIFF fill the shared result object', async () => {
    assert.equal((await run(Gif, I.gif({ width: 3, height: 2 }))).width, 3);
    assert.equal((await run(Webp, I.W.riff([I.W.vp8(7, 5)]))).height, 5);
    const t = await run(TiffFile, I.tiff({ ifd0: [{ tag: 0x0100, type: I.T.SHORT, value: 9 }, { tag: 0x0101, type: I.T.SHORT, value: 4 }] }));
    assert.deepEqual([t.width, t.height, t.colorDepth], [9, 4, '1-bit grayscale']);
  });
});
