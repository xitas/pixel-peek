'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const MD = require('../helpers/load.js').metadata();
const V = require('../../assets/js/view.js');

const file = (name, size, type = '') => ({ name, size, type, lastModified: Date.UTC(2026, 0, 2, 3, 4, 5) });
const analyze = (u8) => MD.analyze(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));

describe('view.js: formatting', () => {
  it('formats sizes, durations, extensions and colors', () => {
    assert.equal(V.formatBytes(512), '512 B');
    assert.equal(V.formatBytes(1536), '1.5 KB');
    assert.equal(V.formatBytes(3 * 1024 * 1024), '3.00 MB');
    assert.equal(V.formatBytes(NaN), null);
    assert.equal(V.formatDuration(350), '350 ms');
    assert.equal(V.formatDuration(1500), '1.5 s');
    assert.equal(V.formatDuration(2000), '2 s');
    assert.equal(V.formatDate(0), null);
    assert.equal(V.extensionOf('a.b.JPG'), 'jpg');
    assert.equal(V.extensionOf('noext'), '');
    assert.equal(V.toHex(255, 128.4, 0), '#ff8000');
  });

  it('describes aspect ratios', () => {
    assert.equal(V.aspectRatio(1920, 1080), '16:9');
    assert.equal(V.aspectRatio(1280, 800), '16:10');
    assert.equal(V.aspectRatio(800, 1280), '10:16');
    assert.equal(V.aspectRatio(4000, 3000), '4:3');
    assert.equal(V.aspectRatio(1921, 1080), '1.779:1 (≈ 16:9)');
    assert.equal(V.aspectRatio(1000, 3001), '1:3.001 (≈ 1:3)');
    assert.equal(V.aspectRatio(1109, 991), '1.119:1');
    assert.equal(V.aspectRatio(0, 5), null);
  });

  it('flags orientations that swap width and height', () => {
    assert.deepEqual([1, 4, 5, 6, 7, 8, 9].map(V.isOrientationRotated), [false, false, true, true, true, true, false]);
  });

  it('builds a safe download name', () => {
    assert.equal(V.exportFileName('My Photo (1).final.jpg'), 'My_Photo_1_.final-metadata.json');
    assert.equal(V.exportFileName('.png'), 'image-metadata.json');
    for (const name of ['фото', 'café', 'cafe\u0301', '日本の海', 'صورة', 'हिन्दी', 'x_1-2']) assert.equal(V.exportFileName(`${name}.jpg`), `${name}-metadata.json`);
    assert.equal(V.exportFileName('a\u202e/\\:*?😀b.jpg'), 'a_b-metadata.json', 'separators, controls and direction marks');
    assert.equal(V.exportFileName('../../x.tif'), '.._.._x-metadata.json');
  });
});

describe('view.js: validation', () => {
  it('accepts supported extensions or MIME types up to MAX_FILE_SIZE', () => {
    assert.equal(V.MAX_FILE_SIZE, 100 * 1024 * 1024);
    assert.equal(V.validateFile(file('a.JPG', 10)), null);
    assert.equal(V.validateFile(file('clipboard', 10, 'image/png')), null);
    assert.equal(V.validateFile(file('big.png', V.MAX_FILE_SIZE)), null);
  });

  it('rejects missing, empty, too large and unsupported files with a message', () => {
    assert.equal(V.validateFile(null), 'No file was selected.');
    assert.equal(V.validateFile(file('a.png', 0)), '"a.png" is empty (0 bytes).');
    assert.equal(V.validateFile(file('big.png', V.MAX_FILE_SIZE + 1)), '"big.png" is too large (just over 100 MB). The limit is 100 MB.');
    assert.equal(V.validateFile(file('big.png', 262144000)), '"big.png" is too large (250.00 MB). The limit is 100 MB.');
    assert.equal(V.validateFile(file('a.bmp', 5, 'image/bmp')), '"a.bmp" (image/bmp) isn\'t a supported format. Please choose a JPEG, PNG, WebP, GIF or TIFF image.');
    assert.equal(V.validateFile(file('README', 5)), '"README" (unknown type) isn\'t a supported format. Please choose a JPEG, PNG, WebP, GIF or TIFF image.');
  });
});

describe('view.js: models', () => {
  it('builds card rows, summary and export from one analysis', async () => {
    const data = I.png({ width: 40, height: 30, before: [I.P.exif(I.cameraExif({ orientation: 6 })), I.P.text('Note', 'hi')] });
    const result = await analyze(data);
    const f = file('photo.png', data.length, 'image/png');
    const preview = { ok: true, width: 40, height: 30 };
    const pixels = { sampleSize: '40 × 30 px', transparent: false, grayscale: false, average: '#123456' };
    const model = V.buildModel(f, result, preview, pixels);

    const row = (rows, key) => rows.find((r) => r.key === key);
    assert.equal(row(model.basic, 'dimensions').value, '40 × 30 px');
    assert.equal(row(model.basic, 'format').value, 'PNG (.png)');
    assert.equal(row(model.additional, 'displayDimensions').value, '30 × 40 px (after EXIF rotation)');
    assert.equal(row(model.analysis, 'averageColor').swatch, '#123456');
    assert.equal(model.hasCamera, true);
    assert.ok(model.exifVisible.length < model.exifRows.length, 'empty secondary EXIF rows are hidden');
    assert.equal(model.gps[0].key, 'coordinates');

    const summary = V.summaryModel(f, result, model);
    assert.equal(summary.headline, `PNG · 40 × 30 · 1.2K pixels · ${V.formatBytes(data.length)}`);
    assert.deepEqual(summary.items.map((i) => `${i.status} ${i.label}`), [
      'ok EXIF metadata', 'ok Camera', 'ok Capture date', 'warn GPS location', 'none Color profile', 'none XMP packet', 'ok Embedded text',
    ]);
    assert.equal(summary.items[1].detail, 'TestCam Model 7', 'model already starts with the make');

    const exp = V.buildExport(f, result, model, pixels);
    assert.equal(exp.generator, 'PixelPeek');
    assert.equal(exp.file.lastModified, '2026-01-02T03:04:05.000Z');
    assert.deepEqual([exp.image.width, exp.image.aspectRatio, exp.image.megapixels], [40, '4:3', 0.0012]);
    assert.equal(exp.camera.lensSerialNumber, null);
    assert.equal(exp.gps.latitude, 48.8583);
    assert.deepEqual(exp.embeddedText, [{ key: 'Note', value: 'hi' }]);
    assert.ok(Object.keys(exp.rawTags).includes('GPS sub-IFD'));
    assert.equal(exp.pixelAnalysis.averageColor, '#123456');
    assert.equal(exp.warnings, null);
  });

  it('falls back to preview size and leaves absent sections null', async () => {
    const result = await analyze(I.W.riff([I.W.chunk('EXIF', I.cameraExif())]));
    const model = V.buildModel(file('x.webp', 50), result, { ok: true, width: 7, height: 3 }, null);
    assert.equal(model.w, 7);
    assert.equal(model.analysis, null);
    const exp = V.buildExport(file('x.webp', 50), result, model, null);
    assert.equal(exp.pixelAnalysis, null);
    assert.equal(exp.colorProfile, null);
    assert.equal(exp.warnings.length, 1);
  });

  it('turns rows into plain objects with null for missing values', () => {
    assert.deepEqual(V.rowsToObject([{ key: 'a', value: '' }, { key: 'b', value: 'x' }]), { a: null, b: 'x' });
    assert.deepEqual(V.rowsToObject(null), {});
  });
});
