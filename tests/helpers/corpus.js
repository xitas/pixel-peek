'use strict';
/*
 * A small corpus covering every supported format and metadata block, plus
 * damaged and unsupported files. Used by the golden before/after check and
 * as fuzzing seeds.
 *
 * `bases` may carry real browser-encoded pixels: { jpeg, webp } (Uint8Array).
 * Without them, JPEG and WebP entries are structural only.
 */
const I = require('./images.js');
const HF = require('./heif.js');

const { T, J, P, W } = I;

function corpus(bases = {}) {
  const files = [];
  const add = (name, data, note) => files.push({ name, data: I.bytes(data), note });

  /* ---------------- JPEG ---------------- */
  const exifBlock = I.cameraExif({ orientation: 6 });
  const iccProfile = I.icc();
  const xmpPacket = I.xmp({ rights: 'CC0' });
  const rich = [J.exif(exifBlock), J.xmp(xmpPacket), ...J.icc(iccProfile, 2), J.com('Shot on a test rig'), J.com('<img src=x onerror=alert(1)>')];
  if (bases.jpeg) add('jpeg-rich.jpg', I.injectJpeg(bases.jpeg, rich), 'real pixels, EXIF+GPS, XMP, ICC (2 parts), comments, orientation 6');
  add('jpeg-structural.jpg', I.jpeg([
    J.jfif(2, 118, 236), J.exif(I.cameraExif({ le: false, gps: false, makerNote: false })),
    J.icc(iccProfile, 3).reverse(), J.mpf(), J.iptc(), J.adobe(1), J.dqt(90, true), J.sof(0xc2, 4000, 3000),
  ]), 'big-endian EXIF, progressive SOF, ICC parts out of order, MPF, IPTC, Adobe');
  add('jpeg-grayscale.jpg', I.jpeg([J.dqt(40), J.sof(0xc1, 20, 10, [[1, 0x11]])]));
  add('jpeg-cmyk-dnl.jpg', I.jpeg([J.adobe(2), J.sof(0xc0, 30, 0, [[1, 0x11], [2, 0x11], [3, 0x11], [4, 0x11]])]));
  add('jpeg-no-sof.jpg', I.jpeg([J.jfif(), J.com('no frame')]));

  /* ---------------- PNG ---------------- */
  add('png-text.png', I.png({
    before: [
      P.iccp('Test profile', iccProfile), P.phys(2835, 2835), P.gama(), P.chrm(), P.cicp(), P.time(),
      P.exif(I.cameraExif({ orientation: 8 })),
      P.text('Title', 'Hello PNG'), P.text('Comment', '<b>not bold</b>'),
      P.ztxt('Description', 'Compressed description text'),
      P.itxt('Author', 'Zoë Ünicode', { lang: 'de', translated: 'Autor' }),
      P.itxt('XML:com.adobe.xmp', xmpPacket, { compressed: true }),
      P.text('Raw profile type icc', '\nicc\n 4\n00000000\n'),
    ],
  }), 'iCCP, pHYs, eXIf (orientation 8), tEXt, zTXt, iTXt (+compressed XMP)');
  add('png-raw-profile.png', I.png({ colorType: 2, before: [P.srgb(1), P.rawProfile('exif', I.concat('Exif\0\0', I.cameraExif())), P.phys(3, 2, 0)] }));
  add('png-indexed-trns.png', I.png({ colorType: 3, palette: [[0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255]], trns: [0] }));
  add('png-gray-alpha.png', I.png({ colorType: 4, width: 3, height: 3 }));
  add('png-apng.png', I.png({ apng: { frames: 3, plays: 2 }, width: 6, height: 6 }), 'APNG, 3 frames');

  /* ---------------- GIF ---------------- */
  add('gif-animated.gif', I.gif({
    loop: 0, comment: 'GIF comment <i>x</i>', xmpPacket: I.xmp({ creatorTool: 'GIF tool' }),
    frames: [{ delay: 10, transparent: 0 }, { delay: 20, localPalette: [[9, 9, 9], [200, 200, 0]] }, { delay: 30, interlace: true }],
  }), 'loop, delays, transparency, local palette, comment, XMP');
  add('gif-static-87a.gif', I.gif({ version: '87a' }));

  /* ---------------- WebP ---------------- */
  if (bases.webp) {
    const inner = W.chunksOf(bases.webp);
    add('webp-rich.webp', W.riff([
      W.vp8x({ width: 64, height: 48, icc: true, exif: true, xmp: true }),
      W.chunk('ICCP', iccProfile), inner, W.chunk('EXIF', exifBlock), W.chunk('XMP ', xmpPacket),
    ]), 'real lossy pixels in VP8X with ICC, EXIF, XMP');
    add('webp-animated.webp', W.riff([
      W.vp8x({ width: 64, height: 48, anim: true }), W.anim(3),
      W.anmf(64, 48, 100, inner), W.anmf(64, 48, 150, inner),
    ]), 'real animation, 2 frames');
  }
  add('webp-lossless.webp', W.riff([W.vp8l(17, 9, true)]));
  add('webp-lossy-alpha.webp', W.riff([W.vp8x({ width: 10, height: 10, alpha: true }), W.alph(), W.vp8(10, 10)]));
  add('webp-exif-prefixed.webp', W.riff([W.vp8x({ width: 5, height: 5, exif: true }), W.vp8(5, 5), W.chunk('EXIF', I.concat('Exif\0\0', I.cameraExif({ gps: false })))]));

  /* ---------------- TIFF ---------------- */
  const rgb = new Uint8Array(4 * 4 * 3).map((_, i) => (i * 37) & 255);
  const big = [];
  for (let t = 0; t < 1500; t++) big.push({ tag: 0xc000 + t, type: T.SHORT, value: t });
  add('tiff-large-ifd.tif', I.tiff({
    ifd0: [
      { tag: 0x0100, type: T.SHORT, value: 4 }, { tag: 0x0101, type: T.SHORT, value: 4 },
      { tag: 0x0102, type: T.SHORT, value: [8, 8, 8] }, { tag: 0x0103, type: T.SHORT, value: 1 },
      { tag: 0x0106, type: T.SHORT, value: 2 }, { tag: 0x0115, type: T.SHORT, value: 3 },
      { tag: 0x0116, type: T.SHORT, value: 4 }, { tag: 0x011c, type: T.SHORT, value: 1 },
      { tag: 0x0153, type: T.SHORT, value: 1 },
      { tag: 0x8773, type: T.UNDEFINED, value: iccProfile },
      { tag: 0x02bc, type: T.BYTE, value: I.utf8(xmpPacket) },
      { tag: 0x0140, type: T.SHORT, value: new Array(5000).fill(1) },
      ...big,
    ],
    imageData: rgb,
    pages: 3,
  }), '1,500+ entries in IFD0 (over the 1,024 cap), 5,000-value array, 4 pages');
  add('tiff-be-rgba.tif', I.tiff({
    le: false,
    ifd0: [
      { tag: 0x0100, type: T.LONG, value: 2 }, { tag: 0x0101, type: T.LONG, value: 2 },
      { tag: 0x0102, type: T.SHORT, value: [8, 8, 8, 8] }, { tag: 0x0103, type: T.SHORT, value: 5 },
      { tag: 0x0106, type: T.SHORT, value: 2 }, { tag: 0x0115, type: T.SHORT, value: 4 },
      { tag: 0x0152, type: T.SHORT, value: 2 }, { tag: 0x013d, type: T.SHORT, value: 2 },
      { tag: 0x0142, type: T.SHORT, value: 16 }, { tag: 0x0143, type: T.SHORT, value: 16 },
      { tag: 0x83bb, type: T.LONG, value: [1, 2] },
      { tag: 0x010f, type: T.ASCII, value: 'Scanner Inc' },
    ],
    imageData: new Uint8Array(16),
  }));
  add('tiff-ifd-loop.tif', I.tiff({ ifd0: [{ tag: 0x0100, type: T.SHORT, value: 1 }, { tag: 0x0101, type: T.SHORT, value: 1 }], pages: 2, loop: true }), 'IFD chain loops back to IFD0');
  add('tiff-palette-1bit.tif', I.tiff({ ifd0: [{ tag: 0x0100, type: T.SHORT, value: 8 }, { tag: 0x0101, type: T.SHORT, value: 8 }, { tag: 0x0106, type: T.SHORT, value: 3 }] }));

  /* ---------------- IPTC ---------------- */
  const utfFields = [...I.IPTC_FIELDS.filter(([r, n]) => !(r === 2 && n === 5)), [2, 5, 'Hafen von Porto – Café']];
  add('jpeg-iptc.jpg', I.jpeg([J.photoshop({ iptc: I.iim(utfFields, { utf8: true }), extra: [I.psResource(0x03ed, new Uint8Array(16))] }), J.sof()]), 'every IPTC field, UTF-8, in Photoshop data');
  const iptcBlock = I.iim(I.IPTC_FIELDS);
  const padded = I.concat(iptcBlock, new Uint8Array((4 - (iptcBlock.length % 4)) % 4));
  const longs = Array.from({ length: padded.length / 4 }, (_, i) => Buffer.from(padded).readUInt32LE(i * 4));
  add('tiff-iptc.tif', I.tiff({ ifd0: [{ tag: 0x0100, type: T.SHORT, value: 2 }, { tag: 0x0101, type: T.SHORT, value: 2 }, { tag: 0x83bb, type: T.LONG, value: longs }] }), 'IPTC in tag 33723 as LONG');
  add('png-iptc.png', I.png({ before: [P.rawProfile('iptc', I.psResource(0x0404, iptcBlock))] }), 'IPTC raw profile wrapped in Photoshop resources');

  /* ---------------- HEIC and AVIF ---------------- */
  add('heic-camera.heic', HF.cameraHeic({ rotation: 1, mirror: 0 }), 'grid of HEVC tiles, thumbnail, depth map, Exif and XMP items');
  add('avif-structural.avif', HF.heif({
    brand: 'avif', compatible: ['mif1', 'avif', 'miaf'],
    items: [
      { id: 1, type: 'av01', data: HF.placeholder(), props: [HF.prop.av1C({ bits: 10 }), HF.prop.ispe(40, 30), HF.prop.pixi([10, 10, 10]), HF.prop.icc(iccProfile)] },
      { id: 2, type: 'av01', hidden: true, data: HF.placeholder(), props: [HF.prop.av1C({ monochrome: true }), HF.prop.ispe(40, 30), HF.prop.auxC(HF.ALPHA)] },
      { id: 3, type: 'Exif', data: HF.exifItem(I.cameraExif({ gps: false, makerNote: false })), method: 1 },
      { id: 4, type: 'mime', contentType: 'application/rdf+xml', data: I.utf8(xmpPacket) },
    ],
    refs: [{ type: 'auxl', from: 2, to: [1] }, { type: 'cdsc', from: 3, to: [1] }, { type: 'cdsc', from: 4, to: [1] }],
  }), 'AV1 with alpha, ICC, Exif in idat and XMP');

  /* ---------------- Damaged ---------------- */
  const goodJpeg = files.find((f) => f.name === 'jpeg-structural.jpg').data;
  add('bad-jpeg-truncated.jpg', goodJpeg.subarray(0, 60));
  add('bad-jpeg-exif-order.jpg', I.jpeg([I.jpegSeg(0xe1, I.concat('Exif\0\0', 'XX', [0, 42, 0, 0, 0, 8])), J.sof()]));
  add('bad-jpeg-junk.jpg', I.concat([0xff, 0xd8], J.dqt(), [0x12, 0x34, 0x56, 0x78], J.sof()));
  add('bad-jpeg-exif-ifd-offset.jpg', I.jpeg([J.exif(I.tiff({ ifd0: [{ tag: 0x010f, type: T.ASCII, value: 'X' }], ifd0Offset: 0x7fffffff })), J.sof()]));
  const goodPng = files.find((f) => f.name === 'png-text.png').data;
  add('bad-png-truncated.png', goodPng.subarray(0, Math.floor(goodPng.length / 2)));
  add('bad-png-no-ihdr.png', I.concat([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], I.pngChunk('tEXt', 'a\0b'), I.pngChunk('IEND')));
  add('bad-png-zip-bomb.png', I.png({ before: [I.pngChunk('zTXt', I.concat('Bomb', 0, 0, I.deflate(new Uint8Array(9 * 1024 * 1024))))] }), 'zTXt inflates past the 8 MB cap');
  add('bad-png-bad-exif.png', I.png({ before: [P.exif(I.concat('MM', [0, 41], [0, 0, 0, 8]))] }));
  add('bad-gif-truncated.gif', files.find((f) => f.name === 'gif-animated.gif').data.subarray(0, 120));
  add('bad-gif-junk-block.gif', I.concat(I.gif().subarray(0, -1), [0x99, 0x3b]));
  add('bad-webp-no-bitstream.webp', W.riff([W.chunk('EXIF', I.cameraExif())]));
  add('bad-webp-truncated.webp', W.riff([W.vp8x({ width: 4, height: 4 }), W.vp8(4, 4)]).subarray(0, 30));
  const goodHeic = files.find((f) => f.name === 'heic-camera.heic').data;
  add('bad-heic-truncated.heic', goodHeic.subarray(0, goodHeic.length - 20));
  add('bad-heic-iloc.heic', (() => {
    const bad = Uint8Array.from(goodHeic);
    bad.set([0xff, 0xff], Buffer.from(bad).indexOf('iloc') + 10); // more items than the box holds
    return bad;
  })());
  add('bad-tiff-header.tif', I.concat('II', [42, 0], [0xff, 0xff, 0xff, 0x7f], new Uint8Array(8)));
  add('bad-tiff-bad-counts.tif', I.tiff({ ifd0: [
    { tag: 0x0100, type: T.SHORT, value: 1 },
    { tag: 0x010f, type: T.ASCII, count: 0x7fffffff, offset: 8 },
    { tag: 0x0110, type: T.LONG, count: 0x40000000, offset: 8 },
    { tag: 0x0111, type: 99, count: 1, offset: 0 },
  ] }));

  /* ---------------- Unsupported / invalid ---------------- */
  add('heic-photo.jpg', I.concat([0, 0, 0, 24], 'ftypheic', [0, 0, 0, 0], 'mif1heic'));
  add('avif-photo.png', I.concat([0, 0, 0, 24], 'ftypavif', [0, 0, 0, 0], 'mif1avif'));
  add('bitmap.jpg', I.concat('BM', new Uint8Array(40)));
  add('vector.png', '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>');
  add('bigtiff.tif', I.concat('II', [0x2b, 0, 8, 0, 0, 0], new Uint8Array(16)));
  add('random.png', Uint8Array.from({ length: 64 }, (_, i) => (i * 97 + 13) & 255));
  add('tiny.gif', 'GIF89a');
  add('empty.png', new Uint8Array(0), 'rejected before parsing (0 bytes)');
  add('notes.txt', 'just text', 'rejected by extension and type');
  return files;
}

module.exports = { corpus };
