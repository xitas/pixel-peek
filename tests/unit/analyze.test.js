'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const { corpus } = require('../helpers/corpus.js');
const MD = require('../helpers/load.js').metadata();

const { T, J, P, W } = I;
const buf = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
const analyze = (u8) => MD.analyze(buf(I.bytes(u8)));
const enc = (r) => Object.fromEntries(r.encoding);

describe('analyze: public API', () => {
  it('lists the supported formats', () => {
    assert.deepEqual(MD.SUPPORTED_FORMATS, ['JPEG', 'PNG', 'GIF', 'WebP', 'TIFF']);
  });

  it('names unsupported formats it recognizes', async () => {
    const cases = [
      [I.concat([0, 0, 0, 24], 'ftypheic', [0, 0, 0, 0]), 'HEIC/HEIF'],
      [I.concat([0, 0, 0, 24], 'ftypavif', [0, 0, 0, 0]), 'AVIF'],
      [I.concat([0, 0, 0, 24], 'ftypisom', [0, 0, 0, 0]), 'Video and other MP4-type'],
      [I.concat('BM', new Uint8Array(20)), 'BMP'],
      [I.concat([0, 0, 1, 0], new Uint8Array(20)), 'ICO/CUR'],
      [I.concat('8BPS', new Uint8Array(20)), 'Photoshop (PSD)'],
      [I.concat('II', [0x2b, 0], new Uint8Array(20)), 'BigTIFF'],
      [I.concat('%PDF-1.7', new Uint8Array(20)), 'PDF'],
      ['  <svg xmlns="http://www.w3.org/2000/svg"></svg>', 'SVG'],
    ];
    for (const [data, name] of cases) {
      await assert.rejects(analyze(data), (err) => err instanceof MD.UnsupportedFormatError && err.message.startsWith(`${name} files aren't supported.`));
    }
    await assert.rejects(analyze(new Uint8Array(11)), { name: 'UnsupportedFormatError', message: /doesn't look like a supported image/ });
  });

  it('does not expose internal parse state', async () => {
    const r = await analyze(I.png());
    for (const key of ['tiff', 'xmpString', 'jfifResolution', 'pngResolution', 'step', 'pause', 'textSkipped']) assert.ok(!(key in r), key);
  });
});

describe('analyze: JPEG', () => {
  it('reads the frame header, quality, JFIF, EXIF, GPS, XMP, ICC and comments', async () => {
    const r = await analyze(I.jpeg([
      J.jfif(1, 300, 300), J.exif(I.cameraExif({ orientation: 6 })), J.xmp(I.xmp()), ...J.icc(I.icc(), 3).reverse(),
      J.com('hello'), J.dqt(90), J.sof(0xc2, 640, 480),
    ]));
    assert.equal(r.format, 'JPEG');
    assert.equal(r.width, 640);
    assert.equal(r.height, 480);
    assert.equal(r.colorModel, 'YCbCr');
    assert.equal(r.colorDepth, '24-bit (8 bits × 3 channels)');
    const e = enc(r);
    assert.equal(e.Progressive, 'Yes');
    assert.equal(e['Chroma subsampling'], '4:2:0');
    assert.equal(e['Estimated quality'], '≈ 90 (from quantization tables)');
    assert.equal(e['JFIF version'], '1.02');
    assert.equal(e['Embedded EXIF thumbnail'], 'Yes (2.0 KB)');
    assert.equal(r.resolution, '300 dpi');
    assert.equal(r.exif.orientation, 6);
    assert.equal(r.exif.fields.make, 'TestCam');
    assert.equal(r.gps.coordinates, '48.858300, 2.294500');
    assert.equal(r.icc.description, 'PixelPeek Test RGB');
    assert.equal(r.xmp.fields.find((f) => f.key === 'xmp:CreatorTool').value, 'PixelPeek Builder 1.0');
    assert.deepEqual(r.text, [{ key: 'JPEG comment', value: 'hello' }]);
    assert.deepEqual(r.warnings, []);
  });

  it('detects color models from components and the Adobe segment', async () => {
    assert.equal((await analyze(I.jpeg([J.sof(0xc0, 1, 1, [[1, 0x11]])]))).colorModel, 'Grayscale');
    assert.equal((await analyze(I.jpeg([J.sof(0xc0, 1, 1, [[82, 0x11], [71, 0x11], [66, 0x11]])]))).colorModel, 'RGB');
    const four = [[1, 0x11], [2, 0x11], [3, 0x11], [4, 0x11]];
    assert.equal((await analyze(I.jpeg([J.adobe(2), J.sof(0xc0, 1, 1, four)]))).colorModel, 'YCCK');
    assert.equal((await analyze(I.jpeg([J.sof(0xc0, 1, 1, four)]))).colorModel, 'CMYK');
  });

  it('warns on truncated or garbled marker streams instead of throwing', async () => {
    const full = I.jpeg([J.exif(I.cameraExif()), J.sof()]);
    const r = await analyze(full.subarray(0, 40));
    assert.match(r.warnings.join(' '), /appears truncated/);
    const junk = await analyze(I.concat([0xff, 0xd8], J.dqt(), [0x12, 0x34, 0x56, 0x78], J.sof()));
    assert.match(junk.warnings.join(' '), /Unexpected data in the JPEG marker stream/);
    const badExif = await analyze(I.jpeg([I.jpegSeg(0xe1, I.concat('Exif\0\0', 'XX', [0, 42, 0, 0, 0, 8])), J.sof()]));
    assert.match(badExif.warnings.join(' '), /EXIF block is present but could not be read \(invalid TIFF byte order\)/);
    assert.equal(badExif.exif, null);
  });
});

describe('analyze: PNG', () => {
  it('reads IHDR, text chunks, iCCP, eXIf, pHYs and the chunk layout', async () => {
    const r = await analyze(I.png({
      before: [
        P.iccp('Profile name', I.icc({ v4: false })), P.phys(2835, 2835), P.time(),
        P.exif(I.cameraExif()), P.text('Title', 'T'), P.ztxt('Zed', 'zipped'),
        P.itxt('Author', 'Zoë', { lang: 'de' }), P.itxt('XML:com.adobe.xmp', I.xmp(), { compressed: true }),
      ],
    }));
    assert.equal(r.width, 8);
    assert.equal(r.height, 6);
    assert.equal(r.alphaDetail, 'Yes (alpha channel)');
    assert.equal(r.resolution, '300 dpi');
    assert.equal(r.icc.description, 'PixelPeek Test RGB');
    assert.equal(r.exif.fields.model, 'TestCam Model 7');
    assert.deepEqual(r.text, [{ key: 'Title', value: 'T' }, { key: 'Zed', value: 'zipped' }, { key: 'Author', value: 'Zoë' }]);
    assert.ok(r.xmp.fields.length > 3);
    assert.equal(enc(r)['Chunk layout'], 'IHDR, iCCP, pHYs, tIME, eXIf, tEXt, zTXt, iTXt ×2, IDAT, IEND');
  });

  it('reads palette, tRNS and APNG animation', async () => {
    const r = await analyze(I.png({ colorType: 3, palette: [[0, 0, 0], [1, 1, 1], [2, 2, 2]], trns: [0] }));
    assert.equal(r.colorDepth, '8-bit indexed (3-color palette)');
    assert.equal(r.alphaDetail, 'Yes (tRNS transparency)');
    const a = await analyze(I.png({ apng: { frames: 3, plays: 1 } }));
    assert.deepEqual(a.animation, { frames: 3, loop: '1 time', type: 'APNG' });
  });

  it('decodes ImageMagick raw EXIF profiles', async () => {
    const r = await analyze(I.png({ before: [P.rawProfile('exif', I.concat('Exif\0\0', I.cameraExif()))] }));
    assert.equal(r.exif.fields.make, 'TestCam');
  });

  it('caps decompression at 8 MB (zip bombs)', async () => {
    const bomb = I.pngChunk('zTXt', I.concat('Bomb', 0, 0, I.deflate(new Uint8Array(9 * 1024 * 1024))));
    const r = await analyze(I.png({ before: [bomb] }));
    assert.deepEqual(r.text, [{ key: 'Bomb', value: '(compressed text could not be decoded in this browser)' }]);
  });

  it('reports a missing IHDR and truncation as warnings', async () => {
    const r = await analyze(I.concat([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], I.pngChunk('IEND')));
    assert.match(r.warnings[0], /missing IHDR/);
    const t = await analyze(I.png({ before: [P.text('a', 'b'.repeat(100))] }).subarray(0, 80));
    assert.match(t.warnings.join(' '), /truncated inside the "tEXt" chunk/);
  });
});

describe('analyze: GIF', () => {
  it('counts frames, delays, loops, comments and XMP', async () => {
    const r = await analyze(I.gif({ loop: 0, comment: 'hi', xmpPacket: I.xmp(), frames: [{ delay: 10, transparent: 1 }, { delay: 25 }] }));
    assert.equal(r.width, 8);
    assert.deepEqual(r.animation, { type: 'Animated GIF', frames: 2, durationMs: 350, loop: 'Infinite' });
    assert.equal(r.alphaDetail, 'Yes (1-bit transparency index)');
    assert.deepEqual(r.text, [{ key: 'GIF comment', value: 'hi' }]);
    assert.ok(r.xmp.fields.length > 0);
    assert.deepEqual(r.warnings, []);
  });

  it('warns about a missing trailer', async () => {
    const r = await analyze(I.gif().subarray(0, 40));
    assert.match(r.warnings.join(' '), /trailer is missing/);
  });
});

describe('analyze: WebP', () => {
  it('reads VP8X features, ICC, EXIF, XMP and animation', async () => {
    const r = await analyze(W.riff([
      W.vp8x({ width: 300, height: 200, icc: true, exif: true, xmp: true, anim: true, alpha: true }),
      W.chunk('ICCP', I.icc()), W.anim(0), W.anmf(300, 200, 120, W.vp8(300, 200)), W.anmf(300, 200, 80, W.vp8(300, 200)),
      W.chunk('EXIF', I.cameraExif()), W.chunk('XMP ', I.xmp()),
    ]));
    assert.equal(r.width, 300);
    assert.equal(r.height, 200);
    assert.deepEqual(r.animation, { type: 'Animated WebP', frames: 2, durationMs: 200, loop: 'Infinite' });
    assert.equal(r.icc.description, 'PixelPeek Test RGB');
    assert.equal(r.exif.fields.make, 'TestCam');
    assert.ok(r.xmp);
  });

  it('reads simple lossy and lossless files', async () => {
    const lossy = await analyze(W.riff([W.vp8(33, 17)]));
    assert.deepEqual([lossy.width, lossy.height, enc(lossy).Compression], [33, 17, 'Lossy (VP8)']);
    const lossless = await analyze(W.riff([W.vp8l(5, 4, true)]));
    assert.deepEqual([lossless.width, lossless.height, lossless.alpha], [5, 4, true]);
  });
});

describe('analyze: TIFF', () => {
  it('reads image properties, pages, ICC and XMP', async () => {
    const r = await analyze(I.tiff({
      le: false,
      ifd0: [
        { tag: 0x0100, type: T.LONG, value: 40 }, { tag: 0x0101, type: T.LONG, value: 30 },
        { tag: 0x0102, type: T.SHORT, value: [16, 16, 16, 16] }, { tag: 0x0103, type: T.SHORT, value: 5 },
        { tag: 0x0106, type: T.SHORT, value: 2 }, { tag: 0x0115, type: T.SHORT, value: 4 },
        { tag: 0x0152, type: T.SHORT, value: 2 },
        { tag: 0x8773, type: T.UNDEFINED, value: I.icc() }, { tag: 0x02bc, type: T.BYTE, value: I.utf8(I.xmp()) },
      ],
      pages: 2,
    }));
    assert.deepEqual([r.width, r.height, r.bitsPerPixel], [40, 30, 64]);
    assert.equal(r.alphaDetail, 'Yes (Unassociated alpha)');
    const e = enc(r);
    assert.equal(e['Byte order'], 'Big-endian (Motorola, "MM")');
    assert.equal(e.Compression, 'LZW');
    assert.equal(e['Image directories (pages)'], '3');
    assert.equal(r.icc.description, 'PixelPeek Test RGB');
    assert.ok(r.xmp.fields.length > 0);
  });
});

describe('analyze: damaged files (quick sample)', () => {
  it('never throws anything but UnsupportedFormatError on damaged corpus files', async () => {
    const seeds = corpus().filter((f) => f.data.length > 0);
    let runs = 0;
    for (const f of seeds) {
      for (let s = 1; s <= 12; s++) {
        const damaged = I.mutate(f.data, s * 7919 + f.data.length);
        try {
          const r = await analyze(damaged);
          assert.ok(Array.isArray(r.warnings));
        } catch (err) {
          assert.ok(err instanceof MD.UnsupportedFormatError, `${f.name} seed ${s}: ${err && err.stack}`);
        }
        runs++;
      }
    }
    assert.ok(runs > 400);
  });
});
