'use strict';
/*
 * Real images (encoded by sharp) carrying every kind of metadata the
 * cleaners handle, one per format, for the cleaning tests.
 */
const I = require('./images.js');
const R = require('./real.js');

const { J, P, W } = I;
const ZIP = I.concat('PK\x03\x04', new Uint8Array(40));

/** A small JPEG thumbnail of a different picture: what a crop after the fact leaves. */
const oldThumbnail = async () => R.u8(await R.sharp(R.pixels(40, 30, 3, 7), { raw: { width: 40, height: 30, channels: 3 } }).jpeg().toBuffer());

// Photoshop data as Photoshop writes it: resolution info, the IPTC block and its digest.
const RESOLUTION = I.psResource(0x03ed, I.concat(I.be32(72 << 16), [0, 1, 0, 1], I.be32(72 << 16), [0, 1, 0, 1]));
const DIGEST = I.psResource(0x0425, new Uint8Array(16).fill(0xab));
const photoshopIptc = () => I.concat(RESOLUTION, I.psResource(0x0404, I.iim(I.IPTC_FIELDS)), DIGEST);

const richXmp = (thumb) => I.xmp({ rights: 'CC0', extra: `${I.XMP_HISTORY}<exif:GPSLatitude>48,51.5N</exif:GPSLatitude><tiff:Make>TestCam</tiff:Make>${I.xmpThumbnail(thumb)}` });

const FILES = {
  async jpeg(progressive = false) {
    const thumb = await oldThumbnail();
    const main = R.u8(await R.encode.jpeg(96, 64, { progressive }));
    const second = R.u8(await R.encode.jpeg(24, 16));
    const segments = (offset) => [
      J.exif(I.cameraExif({ orientation: 6, thumbnail: thumb })), J.xmp(richXmp(thumb)), ...J.icc(I.icc(), 2), J.com('a private note'),
      J.photoshop({ thumbnail: thumb, iptc: I.iim(I.IPTC_FIELDS), extra: [RESOLUTION, DIGEST] }), I.jpegSeg(0xe4, I.concat('Meta\0', new Uint8Array(30))),
      J.mpfIndex([[0x030000, 0, 0], [0x000000, second.length, offset]]),
    ];
    const draft = I.injectJpeg(main, segments(0));
    const header = Buffer.from(draft).indexOf('MPF\0') + 4;
    return I.concat(I.injectJpeg(main, segments(draft.length - header)), second, ZIP);
  },
  async png() {
    const thumb = await oldThumbnail();
    const real = R.u8(await R.encode.png());
    const chunks = [
      P.iccp('Test profile', I.icc()), P.gama(), P.time(), P.exif(I.cameraExif({ orientation: 6, thumbnail: thumb })),
      P.text('Author', 'Ann Example'), P.text('Software', 'Editor 2'), P.text('Creation Time', '2024-05-06'), P.text('Comment', 'a private note'),
      P.ztxt('Description', 'by the sea'), P.rawProfile('8bim', photoshopIptc()), P.itxt('XML:com.adobe.xmp', richXmp(thumb), { compressed: true }), I.pngChunk('prVt', 'private data'),
    ];
    return I.concat(real.subarray(0, 33), chunks, real.subarray(33), ZIP);
  },
  async webp(animated = false) {
    const thumb = await oldThumbnail();
    const real = R.u8(animated ? await R.encode.animated('webp') : await R.encode.webp());
    const inner = W.chunksOf(real);
    // An animation has a VP8X chunk already: take its canvas size and replace it with one that flags the metadata.
    const hasVp8x = inner[0] === 0x56 && inner[3] === 0x58;
    const le24 = (at) => inner[at] | (inner[at + 1] << 8) | (inner[at + 2] << 16);
    const [width, height] = hasVp8x ? [le24(12) + 1, le24(15) + 1] : [48, 32];
    const body = hasVp8x ? inner.subarray(18) : inner;
    return I.concat(W.riff([
      W.vp8x({ width, height, icc: true, exif: true, xmp: true, anim: animated }),
      W.chunk('ICCP', I.icc()), body, W.chunk('EXIF', I.cameraExif({ orientation: 6, thumbnail: thumb })), W.chunk('XMP ', richXmp(thumb)), W.chunk('ODD!', 'private data'),
    ]), ZIP);
  },
  async gif() {
    const real = R.u8(await R.encode.animated('gif'));
    const table = real[10] & 0x80 ? 3 << ((real[10] & 7) + 1) : 0;
    const at = 13 + table;
    const comment = I.concat([0x21, 0xfe], [14], 'a private note', 0);
    const trailer = [1];
    for (let i = 255; i >= 0; i--) trailer.push(i);
    trailer.push(0);
    const xmp = I.concat([0x21, 0xff, 11], 'XMP DataXMP', I.utf8(I.xmp({ rights: 'CC0', extra: I.XMP_HISTORY })), trailer);
    const unknown = I.concat([0x21, 0xff, 11], 'SECRETAPP10', [3, 1, 2, 3], 0);
    return I.concat(real.subarray(0, at), comment, xmp, unknown, real.subarray(at), ZIP);
  },
};

module.exports = { FILES, ZIP, RESOLUTION, DIGEST, oldThumbnail };
