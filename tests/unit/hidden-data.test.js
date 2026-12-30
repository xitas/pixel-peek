'use strict';
/* Hidden data: embedded thumbnails, extra images, data after the end, unknown segments. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const R = require('../helpers/real.js');
const MD = require('../helpers/load.js').metadata();
const Jpeg = require('../../assets/js/formats/jpeg.js');
const X = require('../../assets/js/xmp.js');
const H = require('../../assets/js/hidden.js');

const { J, P, W } = I;
const analyze = (u8) => MD.analyze(Uint8Array.from(u8).buffer);
const scan = (u8) => H.scanHidden(new Blob([u8]));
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

describe('data after the end of the image', () => {
  const tails = {
    'ZIP archive': I.concat('PK\x03\x04', new Uint8Array(30)),
    'PDF document': '%PDF-1.7\n1 0 obj',
    'JPEG image': FAKE_JPEG,
    'PNG image': I.png(),
    'GIF image': I.gif(),
    'WebP image': W.riff([W.vp8(2, 2)]),
    'RIFF data': I.concat('RIFF', I.le32(4), 'AVI '),
    'Video or HEIF data (MP4 family)': I.concat([0, 0, 0, 24], 'ftypisom', new Uint8Array(12)),
    '7-Zip archive': I.concat([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], new Uint8Array(10)),
    'RAR archive': 'Rar!\x1a\x07\x00',
    'gzip data': [0x1f, 0x8b, 8, 0, 0, 0],
    'zero bytes (padding)': new Uint8Array(64),
    text: 'Hidden note: meet at noon.\n',
    'unknown data': Uint8Array.from({ length: 64 }, (_, i) => (i * 37 + 129) & 255),
  };

  it('names every kind of data by its first bytes', () => {
    for (const [type, data] of Object.entries(tails)) assert.equal(H.sniff(I.bytes(data).subarray(0, 512)), type);
  });

  it('finds it after every format, with its size', async () => {
    const files = { jpeg: await R.encode.jpeg(), progressive: await R.encode.jpeg(64, 48, { progressive: true }), png: await R.encode.png(), webp: await R.encode.webp(), gif: await R.encode.animated('gif'), animatedWebp: await R.encode.animated('webp') };
    for (const [name, image] of Object.entries(files)) {
      assert.deepEqual(await scan(R.u8(image)), { end: image.length, trailing: null, unknown: [] }, name);
      const tail = I.bytes(tails.text);
      assert.deepEqual((await scan(I.concat(R.u8(image), tail))).trailing, { offset: image.length, size: tail.length, type: 'text' }, name);
    }
  });

  it('counts multi-picture images as part of the file, not as extra data', async () => {
    const main = R.u8(await R.encode.jpeg());
    const second = R.u8(await R.encode.jpeg(32, 24));
    const withIndex = (offset) => I.injectJpeg(main, [J.mpfIndex([[0x030000, 0, 0], [0x000000, second.length, offset]])]);
    // Offsets count from the index's TIFF header, right after "MPF\0".
    const draft = withIndex(0);
    const header = Buffer.from(draft).indexOf('MPF\0') + 4;
    const file = I.concat(withIndex(draft.length - header), second);
    const result = await scan(file);
    assert.deepEqual([result.end, result.trailing], [file.length, null]);
    assert.equal((await scan(I.concat(file, tails['ZIP archive']))).trailing.type, 'ZIP archive');
  });

  it('finds nothing where the end is unclear: TIFF, damage, cut-off files', async () => {
    assert.deepEqual(await scan(R.u8(await R.encode.tiff())), { end: null, trailing: null, unknown: [] });
    const jpeg = R.u8(await R.encode.jpeg());
    assert.equal((await scan(jpeg.subarray(0, jpeg.length - 2))).end, null, 'no end marker');
    assert.equal((await scan(I.concat(jpeg.subarray(0, 20), [0x12]))).end, null, 'damaged markers');
    const png = R.u8(await R.encode.png());
    assert.equal((await scan(png.subarray(0, png.length - 5))).end, null);
    const webp = R.u8(await R.encode.webp());
    assert.equal((await scan(webp.subarray(0, webp.length - 5))).end, null);
    assert.equal((await scan(I.gif().subarray(0, 30))).end, null);
    assert.deepEqual(await scan(I.concat('%PDF-1.7', new Uint8Array(20))), { end: null, trailing: null, unknown: [] });
  });

  it('reads image data across reads, with a marker split between two', async () => {
    const jpeg = R.u8(await R.encode.jpeg(1800, 1400, { quality: 100 }));
    assert.ok(jpeg.length > 1024 * 1024, 'bigger than one read');
    assert.equal((await scan(jpeg)).end, jpeg.length);
  });
});

describe('unknown segments and chunks', () => {
  it('lists unknown JPEG segments by name, with count and size', async () => {
    const app = (n, id, size) => I.jpegSeg(0xe0 + n, I.concat(id, new Uint8Array(size)));
    const main = R.u8(await R.encode.jpeg());
    const file = I.injectJpeg(main, [app(4, 'Meta\0', 10), app(4, 'Meta\0', 20), app(1, 'Other\0', 5), app(15, '', 3), J.mpf(), J.photoshop({ iptc: true })]);
    assert.deepEqual((await scan(file)).unknown, [{ name: 'APP4 (Meta)', count: 2, size: 4 + 15 + 4 + 25 }, { name: 'APP1 (Other)', count: 1, size: 4 + 11 }, { name: 'APP15', count: 1, size: 4 + 3 }]);
    for (const [n, id] of [[0, 'JFIF\0'], [0, 'JFXX\0'], [1, 'Exif\0'], [1, 'http://ns.adobe.com/xmp/extension/\0'], [2, 'FPXR\0'], [14, 'Adobe']]) assert.equal(H.appSegment(0xe0 + n, id).known, true, id);
  });

  it('lists unknown PNG chunks, WebP chunks and GIF extensions', async () => {
    const png = I.png({ before: [I.pngChunk('prVt', 'private data'), I.pngChunk('prVt', 'more')], after: [I.pngChunk('zzZz', '')] });
    assert.deepEqual((await scan(png)).unknown, [{ name: 'prVt chunk', count: 2, size: 24 + 16 }, { name: 'zzZz chunk', count: 1, size: 12 }]);
    const webp = W.riff([W.vp8(2, 2), W.chunk('ODD!', 'abc'), W.chunk('XMP ', 'x')]);
    assert.deepEqual((await scan(webp)).unknown, [{ name: 'ODD! chunk', count: 1, size: 11 }]);
    const gif = I.gif();
    const withApp = I.concat(gif.subarray(0, 25), [0x21, 0xff, 11], 'SECRETAPP10', [3, 1, 2, 3, 0], [0x21, 0x99, 1, 7, 0], gif.subarray(25));
    assert.deepEqual((await scan(withApp)).unknown, [{ name: 'Application extension (SECRETAPP10)', count: 1, size: 19 }, { name: 'Extension 0x99', count: 1, size: 5 }]);
  });
});

describe('HEIC and AVIF', () => {
  const HF = require('../helpers/heif.js');

  it('finds data after the last box, unknown boxes and damage', async () => {
    const file = HF.cameraHeic();
    assert.deepEqual(await scan(file), { end: file.length, trailing: null, unknown: [] });
    const zip = I.concat('PK\x03\x04', new Uint8Array(40));
    const withZip = I.concat(file, zip);
    assert.deepEqual((await scan(withZip)).trailing, { offset: file.length, size: zip.length, type: 'ZIP archive' });
    assert.deepEqual((await scan(I.concat(file, [1, 2, 3]))).trailing.size, 3, 'too short for a box');
    const odd = I.concat(file, HF.box('priv', 'secret data'), HF.box('free', new Uint8Array(4)));
    assert.deepEqual((await scan(odd)).unknown, [{ name: 'priv box', count: 1, size: 19 }]);
    assert.deepEqual(await scan(file.subarray(0, file.length - 4)), { end: null, trailing: null, unknown: [] }, 'a box cut off by the end of the file');
    const real = R.u8(await R.encode.avif());
    assert.deepEqual((await scan(I.concat(real, zip))).trailing.type, 'ZIP archive');
  });

  it('lists thumbnails, depth maps and extra images, and their findings', async () => {
    const P2 = require('../../assets/js/privacy.js');
    const r = await analyze(HF.cameraHeic());
    const report = P2.privacyReport(r, { hidden: await scan(HF.cameraHeic()), thumbnails: [{ source: 'HEIC', same: null, score: null }] });
    const find = (id) => report.findings.find((f) => f.id === id);
    assert.equal(find('extra-images').detail, 'The file holds more images than the one shown (Depth map, 128 × 128, 24 bytes).');
    assert.equal(find('thumbnails').detail, "HEIC thumbnail: it couldn't be compared with the image, so it may show a different picture.");
    assert.equal(find('location').level, 'high');
    assert.equal(find('technical').detail, "HEIC details such as compression and color depth. They're needed to show the image.");
  });
});
