'use strict';
/* View functions: every ratio, unit boundary, row and summary variant. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const MD = require('../helpers/load.js').metadata();
const V = require('../../assets/js/view.js');

const analyze = (u8) => MD.analyze(Uint8Array.from(u8).buffer);
const file = (name, size = 100, type = '') => ({ name, size, type, lastModified: Date.UTC(2026, 0, 2) });
const build = async (u8, name, preview = { ok: false }, pixels = null) => {
  const result = await analyze(u8);
  const f = file(name);
  const model = V.buildModel(f, result, preview, pixels);
  return { result, f, model, summary: V.summaryModel(f, result, model), json: V.buildExport(f, result, model, pixels) };
};
const row = (rows, key) => rows.find((r) => r.key === key);

describe('view.js: helpers', () => {
  it('formats bytes on both sides of each unit', () => {
    assert.deepEqual([0, 1023, 1024, 1024 * 1000, 1024 * 1024, 1.5 * 1024 * 1024].map(V.formatBytes), ['0 B', '1023 B', '1.0 KB', '1000.0 KB', '1.00 MB', '1.50 MB']);
    assert.equal(V.formatBytes(undefined), null);
  });

  it('finds every common ratio, exact and within 1 %, both ways round', () => {
    assert.equal(V.gcd(48, 36), 12);
    assert.equal(V.gcd(7, 0), 7);
    for (const [a, b] of V.COMMON_RATIOS) {
      const w = a * 1000;
      const h = b * 1000;
      const exact = { '21:9': '7:3' }[`${a}:${b}`] || `${a}:${b}`;
      assert.equal(V.aspectRatio(w, h), exact);
      assert.ok(V.aspectRatio(w + 7, h).endsWith(`(≈ ${a}:${b})`), `${a}:${b}`);
      if (a !== b) assert.ok(V.aspectRatio(h, w + 7).endsWith(`(≈ ${b}:${a})`), `${b}:${a}`);
    }
    assert.equal(V.aspectRatio(51, 1), '51:1');
    assert.equal(V.aspectRatio(null, 5), null);
    assert.equal(V.aspectRatio(5, -1), null);
  });

  it('formats durations and dates, and tells empty values apart', () => {
    assert.deepEqual([0, 999, 1000, 1250, 10000].map(V.formatDuration), ['0 ms', '999 ms', '1 s', '1.25 s', '10 s']);
    assert.equal(V.formatDuration(NaN), null);
    assert.match(V.formatDate(Date.UTC(2024, 5, 15)), /2024/);
    assert.equal(V.formatDate(NaN), null);
    assert.deepEqual([null, undefined, '', 0, false, 'x'].map(V.hasValue), [false, false, false, true, true, true]);
    assert.equal(V.extensionOf(undefined), '');
    assert.equal(V.extensionOf('a.tar.'), '');
  });

  it('accepts every listed extension and MIME type', () => {
    assert.deepEqual(V.ACCEPTED_EXTENSIONS, ['jpg', 'jpeg', 'jpe', 'jfif', 'png', 'apng', 'webp', 'gif', 'tif', 'tiff']);
    for (const ext of V.ACCEPTED_EXTENSIONS) assert.equal(V.validateFile(file(`a.${ext.toUpperCase()}`)), null);
    for (const type of V.ACCEPTED_MIME) assert.equal(V.validateFile(file('a', 1, type.toUpperCase())), null);
    assert.match(V.validateFile(file('a.heic')), /"a.heic" \(\.heic\) isn't a supported format/);
  });

  it('names downloads safely', () => {
    for (const [name, out] of [['a.jpg', 'a'], ['noext', 'noext'], ['a b&c.png', 'a_b_c'], ['x.tar.gz', 'x.tar'], ['a"<b>.png', 'a_b_'], ['', 'image']]) {
      assert.equal(V.exportFileName(name), `${out}-metadata.json`);
    }
  });
});

describe('view.js: model variants', () => {
  it('describes an image with no metadata', async () => {
    const { model, summary, json } = await build(I.png({ colorType: 2 }), 'plain.png');
    assert.deepEqual(summary.items.map((i) => `${i.label}: ${i.detail}`), [
      'EXIF metadata: None found', 'Camera: Not recorded', 'Capture date: Not recorded', 'GPS location: Not present', 'Color profile: None embedded', 'XMP packet: Not present',
    ]);
    assert.ok(summary.items.every((i) => i.status === 'none'));
    assert.deepEqual([model.gps, model.hasCamera, model.analysis], [null, false, null]);
    assert.deepEqual(model.exifVisible.map((r) => r.key), ['dateTaken', 'iso', 'shutterSpeed', 'aperture', 'focalLength', 'orientation', 'software']);
    for (const key of ['camera', 'exif', 'gps', 'xmp', 'embeddedText', 'rawTags', 'colorProfile', 'animation', 'pixelAnalysis', 'warnings']) assert.equal(json[key], null, key);
    assert.equal(row(model.additional, 'displayDimensions'), undefined);
  });

  it('describes animation, ICC, XMP and text', async () => {
    const icc = await build(I.png({ before: [I.P.iccp('n', I.icc()), I.P.itxt('XML:com.adobe.xmp', I.xmp()), I.P.text('a', 'b'), I.P.text('c', 'd')] }), 'a.png');
    assert.equal(row(icc.model.additional, 'colorProfile').value, 'PixelPeek Test RGB · RGB, ICC v4.3');
    assert.deepEqual(icc.summary.items.slice(-3).map((i) => i.detail), ['PixelPeek Test RGB', '6 recognized fields', '2 entries']);
    assert.equal(icc.json.xmp['dc:creator'], 'Ada Example');
    const gif = await build(I.gif({ loop: 0, frames: [{ delay: 50 }, { delay: 100 }] }), 'a.gif');
    assert.equal(row(gif.model.additional, 'animation').value, '2 frames · 1.5 s · loop: Infinite');
    assert.equal(gif.summary.items.at(-1).detail, '2 frames');
    const bare = await build(I.jpeg([I.J.icc(new Uint8Array(9)), I.J.sof()]), 'a.jpg');
    assert.equal(row(bare.model.additional, 'colorProfile').value, 'Embedded ICC profile');
  });

  it('describes GPS data without a position, and missing dimensions', async () => {
    const speed = I.tiff({ ifd0: [], gps: [{ tag: 0x0d, type: I.T.RATIONAL, value: [[5, 1]] }] });
    const { model, summary, json } = await build(I.jpeg([I.J.exif(speed)]), 'a.jpg');
    assert.ok(summary.items.some((i) => i.status === 'ok' && i.detail === 'Present, without coordinates'));
    assert.deepEqual(model.gps.map((r) => r.key), ['coordinates', 'speed']);
    assert.deepEqual([model.w, model.pixelCount, json.image.megapixels, json.image.aspectRatio], [null, null, null, null]);
    assert.equal(row(model.basic, 'dimensions').value, null);
  });

  it('mentions a differing browser MIME type and describes pixels', async () => {
    const result = await analyze(I.png());
    const pixels = { sampleSize: '8 × 6 px', transparent: true, grayscale: true, average: null };
    const model = V.buildModel(file('x', 5, 'image/x-png'), result, { ok: true, width: 8, height: 6 }, pixels);
    assert.equal(row(model.basic, 'mimeType').value, 'image/png (browser reported image/x-png)');
    assert.equal(row(model.basic, 'format').value, 'PNG');
    assert.equal(row(model.analysis, 'transparentPixels').value, 'Yes – some pixels are not fully opaque');
    assert.equal(row(model.analysis, 'grayscale').value, 'Yes');
  });
});
