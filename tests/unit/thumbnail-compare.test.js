'use strict';
/* Does an embedded thumbnail show the same picture as the image? */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../helpers/real.js');
const X = require('../../assets/js/pixels.js');

const W = 300;
const H = 200;
const main = () => R.sharp(R.pixels(W, H), { raw: { width: W, height: H, channels: 3 } });

/** A JPEG thumbnail made from `image`, decoded back to RGBA, and its signature. */
async function signatureOf(image, width = 160) {
  const jpeg = await image.resize({ width }).jpeg({ quality: 70 }).toBuffer();
  const { data, info } = await R.sharp(jpeg).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return X.signature(data, info.width, info.height);
}

describe('thumbnail comparison', () => {
  it('a thumbnail of the image matches it', async () => {
    const r = X.compareSignatures(await signatureOf(main(), 128), await signatureOf(main()));
    assert.equal(r.same, true, `score ${r.score}`);
  });

  it('a letterboxed thumbnail (bars added to fit 160 × 120) still matches', async () => {
    const boxed = main().resize({ width: 160, height: 120, fit: 'contain', background: { r: 0, g: 0, b: 0 } });
    const r = X.compareSignatures(await signatureOf(main(), 128), await signatureOf(boxed, 160));
    assert.equal(r.same, true, `score ${r.score}`);
  });

  it('a picture whose every row is one color (a gradient sky and sea) has no bars, so its thumbnail matches', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200"><defs>'
      + '<linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b3f73"/><stop offset="1" stop-color="#f6c26b"/></linearGradient>'
      + '<linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f5d7c"/><stop offset="1" stop-color="#10283b"/></linearGradient></defs>'
      + '<rect width="300" height="130" fill="url(#a)"/><rect y="125" width="300" height="75" fill="url(#b)"/><circle cx="200" cy="120" r="22" fill="#ffd98a"/></svg>';
    const scene = () => R.sharp(Buffer.from(svg)).resize(W, H);
    const big = await signatureOf(scene(), 128);
    assert.ok(Math.abs(big.ratio - 1.5) < 0.02, `nothing trimmed: ${big.ratio}`);
    const r = X.compareSignatures(big, await signatureOf(scene(), 160));
    assert.equal(r.same, true, `score ${r.score}`);
  });

  it('a thumbnail made before a crop does not match', async () => {
    const cropped = main().extract({ left: 0, top: 0, width: 150, height: 200 });
    const r = X.compareSignatures(await signatureOf(R.sharp(await cropped.png().toBuffer()), 128), await signatureOf(main()));
    assert.equal(r.same, false, `score ${r.score}`);
  });

  it('a thumbnail made before an edit does not match', async () => {
    const edited = Buffer.from(R.pixels(W, H));
    for (let y = 0; y < H; y++) for (let x = 0; x < 140; x++) edited.fill(20, (y * W + x) * 3, (y * W + x) * 3 + 3);
    const editedImage = R.sharp(edited, { raw: { width: W, height: H, channels: 3 } });
    const r = X.compareSignatures(await signatureOf(editedImage, 128), await signatureOf(main()));
    assert.equal(r.same, false, `score ${r.score}`);
  });

  it('a completely different picture does not match', async () => {
    const other = R.sharp(R.pixels(H, W, 3, 9), { raw: { width: H, height: W, channels: 3 } }).rotate(90);
    const r = X.compareSignatures(await signatureOf(main(), 128), await signatureOf(other));
    assert.equal(r.same, false, `score ${r.score}`);
  });

  it('compares flat images by brightness and shape', () => {
    const flat = (v, w, h) => X.signature(new Uint8ClampedArray(w * h * 4).fill(v), w, h);
    assert.equal(X.compareSignatures(flat(100, 30, 20), flat(104, 60, 40)).same, true);
    assert.equal(X.compareSignatures(flat(100, 30, 20), flat(200, 30, 20)).same, false);
    assert.equal(X.compareSignatures(flat(100, 30, 20), flat(100, 20, 30)).same, false);
  });

  it('finds the picture inside matching bars only', () => {
    const w = 20;
    const h = 10;
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 0; y < h; y++) for (let x = 5; x < 15; x++) data.fill(((x * 37) ^ (y * 11)) & 255, (y * w + x) * 4, (y * w + x) * 4 + 3);
    assert.deepEqual(X.pictureArea(data, w, h), { left: 5, top: 0, right: 15, bottom: 10 });
    data.fill(255, 0, w * 4 * 2); // a flat top only: not a bar
    assert.equal(X.pictureArea(data, w, h).top, 0);
  });

  it('compares through createImageBitmap where the worker can decode', async () => {
    const orientations = [];
    // createImageBitmap and a canvas, stood in for by sharp; images come out 64 pixels wide.
    const scope = {
      Blob,
      createImageBitmap: async (blob, options) => {
        orientations.push(options.imageOrientation);
        const { data, info } = await R.sharp(Buffer.from(await blob.arrayBuffer())).resize({ width: 64 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        return { width: info.width, height: info.height, data, close() {} };
      },
      OffscreenCanvas: class {
        getContext() {
          return { drawImage: (bitmap) => { this.bitmap = bitmap; }, getImageData: () => ({ data: this.bitmap.data }) };
        }
      },
    };
    const image = new Blob([await main().jpeg().toBuffer()]);
    const thumbs = [{ source: 'EXIF', bytes: R.u8(await main().resize({ width: 160 }).jpeg().toBuffer()) }, { source: 'XMP', bytes: Uint8Array.of(1, 2, 3) }];
    const result = await X.compareThumbnails(scope, image, thumbs);
    assert.deepEqual([result[0].source, result[0].same], ['EXIF', true]);
    assert.deepEqual(result[1], { source: 'XMP', same: null, score: null }, 'bytes that are no image');
    assert.ok(orientations.length === 3 && orientations.every((o) => o === 'none'), 'thumbnails are stored unturned, so the image is decoded unturned');
  });
});
