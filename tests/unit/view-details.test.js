'use strict';
/* View functions: every ratio, unit boundary, row and summary variant. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const MD = require('../helpers/load.js').metadata();
const E = require('../../assets/js/exif.js');
const TIFF = require('../../assets/js/tiff.js');
const V = require('../../assets/js/view.js');

const analyze = (u8) => MD.analyze(Uint8Array.from(u8).buffer);
const file = (name, size = 100, type = '') => ({ name, size, type, lastModified: Date.UTC(2026, 0, 2) });
const build = async (u8, name, preview = { ok: false }, pixels = null) => {
  const result = await analyze(u8);
  const f = file(name);
  const model = V.buildModel(f, result, preview, pixels);
  return { result, f, model, summary: V.summaryModel(f, result, model), json: V.buildExport(f, result, model, pixels) };
};
const { T, J } = I;
const ascii = (tag, value) => ({ tag, type: T.ASCII, value });
const short = (tag, value) => ({ tag, type: T.SHORT, value });
const view = (result) => {
  const f = file('a.png');
  const model = V.buildModel(f, result, { ok: false }, null);
  return { model, summary: V.summaryModel(f, result, model), json: V.buildExport(f, result, model, null) };
};
const exif = (opts) => E.interpretExif(TIFF.parseTiff(I.tiff({ ifd0: [], ...opts }).buffer, 0, I.tiff({ ifd0: [], ...opts }).length));
const row = (rows, key) => rows.find((r) => r.key === key);

describe('view.js: helpers', () => {
  it('formats bytes on both sides of each unit', () => {
    assert.deepEqual([0, 1023, 1024, 1024 * 1000, 1048524, 1048525, 1024 * 1024 - 1, 1024 * 1024, 1.5 * 1024 * 1024].map(V.formatBytes), ['0 B', '1023 B', '1.0 KB', '1000.0 KB', '1023.9 KB', '1.00 MB', '1.00 MB', '1.00 MB', '1.50 MB']);
    assert.equal(V.formatBytes(undefined), null);
  });

  it('counts pixels in the unit that fits', () => {
    assert.deepEqual([1, 48, 999, 1000, 48000, 99999, 100000, 12e6].map(V.formatPixels), ['1 pixel', '48 pixels', '999 pixels', '1K pixels', '48K pixels', '100K pixels', '0.1 MP', '12.0 MP']);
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
    assert.deepEqual(V.ACCEPTED_EXTENSIONS, ['jpg', 'jpeg', 'jpe', 'jfif', 'png', 'apng', 'webp', 'gif', 'tif', 'tiff', 'heic', 'heif', 'hif', 'avif']);
    for (const ext of V.ACCEPTED_EXTENSIONS) assert.equal(V.validateFile(file(`a.${ext.toUpperCase()}`)), null);
    for (const type of V.ACCEPTED_MIME) assert.equal(V.validateFile(file('a', 1, type.toUpperCase())), null);
    assert.match(V.validateFile(file('a.bmp')), /"a.bmp" \(\.bmp\) isn't a supported format/);
  });

  it('names downloads safely', () => {
    for (const [name, out] of [['a.jpg', 'a'], ['noext', 'noext'], ['a b&c.png', 'a_b_c'], ['x.tar.gz', 'x.tar'], ['a"<b>.png', 'a_b_'], ['', 'image']]) {
      assert.equal(V.exportFileName(name), `${out}-metadata.json`);
    }
  });
});

describe('view.js: camera names', () => {
  it('names the camera once, with the brand as people write it', () => {
    for (const [make, model, name] of [
      ['NIKON CORPORATION', 'NIKON D850', 'Nikon D850'], ['Canon', 'Canon EOS R5', 'Canon EOS R5'], ['SONY', 'ILCE-7M3', 'Sony ILCE-7M3'],
      ['OLYMPUS IMAGING CORP.', 'E-M5', 'Olympus E-M5'], ['EASTMAN KODAK COMPANY', 'KODAK EASYSHARE C613', 'Kodak EASYSHARE C613'], ['Apple', 'iPhone 15 Pro', 'Apple iPhone 15 Pro'],
      ['LEICA CAMERA AG', 'LEICA Q2', 'Leica Q2'], ['FUJIFILM', 'X-T5', 'Fujifilm X-T5'], ['PENTAX', 'PENTAX', 'Pentax'], ['Acme Optical Co., Ltd.', 'Z1', 'Acme Z1'],
      ['TestCam', 'TestCam Model 7', 'TestCam Model 7'], ['Canon', undefined, 'Canon'], [undefined, 'X100', 'X100'], [undefined, undefined, ''],
    ]) assert.equal(V.cameraName(make, model), name, `${make} + ${model}`);
  });

  it('counts in words', () => {
    assert.deepEqual([V.plural(0, 'tag'), V.plural(1, 'tag'), V.plural(1234, 'tag'), V.plural(1, 'entry', 'entries'), V.plural(2, 'entry', 'entries')],
      ['0 tags', '1 tag', '1,234 tags', '1 entry', '2 entries']);
  });
});

describe('view.js: model variants', () => {
  it('lists a TIFF as having EXIF only when it has', async () => {
    const tags = [{ tag: 0x0100, type: I.T.SHORT, value: 1 }, { tag: 0x0101, type: I.T.SHORT, value: 1 }, { tag: 0x0131, type: I.T.ASCII, value: 'Scan' }];
    const plain = await build(I.tiff({ ifd0: tags }), 'a.tif');
    assert.equal(plain.summary.items[0].detail, 'None, only 3 TIFF tags');
    assert.equal(plain.json.exif, null);
    assert.deepEqual(plain.json.tiff, { software: 'Scan' });
    assert.ok(plain.json.rawTags);
    const full = await build(I.tiff({ ifd0: tags, exif: [{ tag: 0x8827, type: I.T.SHORT, value: 100 }] }), 'a.tif');
    assert.equal(full.summary.items[0].status, 'ok');
    assert.equal(full.json.exif.iso, '100');
    assert.equal(full.json.tiff, null);
  });

  it('a plain TIFF without EXIF is not listed as having EXIF metadata', async () => {
    const r = await analyze(I.tiff({ ifd0: [short(0x0100, 1), short(0x0101, 1)] }));
    assert.equal(view(r).summary.items[0].status, 'none');
  });

  it('serial number and owner are exported without a camera make', async () => {
    const r = await analyze(I.jpeg([J.exif(I.tiff({ ifd0: [], exif: [ascii(0xa430, 'Ann'), ascii(0xa431, 'SN1')] }))]));
    const { model, json } = view(r);
    assert.equal(model.hasCamera, true);
    assert.equal(json.camera.bodySerialNumber, 'SN1');
  });

  it('the camera name does not repeat the brand', async () => {
    const r = await analyze(I.jpeg([J.exif(I.tiff({ ifd0: [ascii(0x010f, 'NIKON CORPORATION'), ascii(0x0110, 'NIKON D850')] }))]));
    assert.equal(view(r).summary.items[1].detail, 'Nikon D850');
  });

  it('one animation frame is not "1 frames"', async () => {
    assert.doesNotMatch(view(await analyze(I.png({ apng: { frames: 1 } }))).summary.items.at(-1).detail, /^1 frames/);
  });

  it('the JSON export does not depend on the browser language', (t) => {
    const x = () => JSON.stringify(exif({ exif: [{ tag: 0x927c, type: T.UNDEFINED, value: new Uint8Array(1234) }] }).groups);
    const english = x();
    t.mock.method(Number.prototype, 'toLocaleString', function german() { return new Intl.NumberFormat('de').format(this); });
    assert.equal(x(), english);
  });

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

  it('shows pixel checks as pending, then done or impossible', async () => {
    const result = await analyze(I.png());
    const rows = (pixels) => V.buildModel(file('x'), result, { ok: false }, pixels).analysis;
    assert.deepEqual(rows(undefined).map((r) => [r.key, r.value, r.empty]), [['transparentPixels', null, 'Checking…'], ['averageColor', null, 'Checking…'], ['grayscale', null, 'Checking…']]);
    assert.equal(rows(null), null);
    assert.equal(V.buildExport(file('x'), result, V.buildModel(file('x'), result, { ok: false }, undefined), undefined).pixelAnalysis, null);
  });

  it('explains why a preview is missing', async () => {
    assert.match(V.previewProblem(await analyze(I.tiff({ ifd0: [] }))), /^Most browsers can't display TIFF images\./);
    assert.match(V.previewProblem(await analyze(I.png())), /^Your browser couldn't display this image: its image data may be damaged/);
    for (const step of ['read', 'structure', 'exif', 'icc', 'xmp', 'text']) assert.match(V.STEP_TEXT[step], /^Reading .+…$/);
  });

  it('marks pasted images instead of dating them', async () => {
    const result = await analyze(I.png());
    const of = (options) => {
      const model = V.buildModel(file('image.png'), result, { ok: false }, null, options);
      const { value, empty } = row(model.basic, 'lastModified');
      const { source, lastModified } = V.buildExport(file('image.png'), result, model, null).file;
      return { value: value && 'a date', empty, source, lastModified };
    };
    assert.deepEqual(of({ pasted: true }), { value: null, empty: 'Pasted', source: 'pasted', lastModified: null });
    assert.deepEqual(of(), { value: 'a date', empty: 'Not reported by browser', source: 'file', lastModified: '2026-01-02T00:00:00.000Z' });
  });

  it('mentions a differing browser MIME type and describes pixels', async () => {
    const result = await analyze(I.png());
    const pixels = { sampleSize: '8 × 6 px', transparent: true, grayscale: true, average: null };
    const model = V.buildModel(file('x', 5, 'image/x-png'), result, { ok: true, width: 8, height: 6 }, pixels);
    assert.equal(row(model.basic, 'mimeType').value, 'image/png (browser reported image/x-png)');
    assert.equal(row(model.basic, 'format').value, 'PNG');
    assert.equal(row(model.analysis, 'transparentPixels').value, 'Yes – some pixels are not fully opaque');
    assert.equal(row(model.analysis, 'grayscale').value, 'Yes, in a sample');
    // Definite words only after checking every pixel, or when the format can't be transparent.
    const said = (p, r = result) => {
      const rows = V.buildModel(file('x'), r, { ok: true, width: 8, height: 6 }, { ...pixels, transparent: false, ...p }).analysis;
      return [row(rows, 'transparentPixels').value, row(rows, 'grayscale').value];
    };
    assert.deepEqual(said({ wholeImage: true }), ['No – fully opaque', 'Yes']);
    assert.deepEqual(said({ wholeImage: false, grayscale: false }), ['None found in a sample', 'No']);
    assert.deepEqual(said({ wholeImage: false }, await analyze(I.jpeg()))[0], 'No – fully opaque');
  });
});

describe('view.js: IPTC', () => {
  it('lists the common fields with plain labels, repeats on one row', async () => {
    const { model, summary, json } = await build(I.jpeg([J.photoshop({ iptc: I.iim(I.IPTC_FIELDS) }), J.sof()]), 'a.jpg');
    assert.deepEqual(model.iptc.map((r) => [r.label, r.value]), [
      ['Title', 'Harbour at dusk'], ['Caption', 'Boats in the old harbour'], ['Keywords', 'boats, harbour, evening'], ['Creator', 'Ann Example'],
      ['Credit', 'Example Agency'], ['Source', 'Example Archive'], ['Copyright', '(c) 2024 Ann Example'], ['City', 'Porto'], ['Region', 'Norte'],
      ['Country', 'Portugal'], ['Location', 'Ribeira'], ['Date created', '2024-05-06 19:30:00 +01:00'], ['Instructions', 'Not for sale'],
    ]);
    assert.deepEqual(summary.items.find((i) => i.label === 'IPTC data'), { status: 'ok', label: 'IPTC data', detail: '13 common fields' });
    assert.equal(json.iptc.characterSet, 'Latin-1');
    assert.deepEqual(json.iptc.keywords, ['boats', 'harbour', 'evening']);
    assert.deepEqual([json.iptc.title, json.iptc.creator, json.iptc.dateCreated], ['Harbour at dusk', ['Ann Example'], '2024-05-06 19:30:00 +01:00']);
  });

  it('has no IPTC rows, item or export without IPTC, and empty rows for unknown fields only', async () => {
    const none = await build(I.jpeg([J.sof()]), 'a.jpg');
    assert.deepEqual([none.model.iptc, none.json.iptc, none.summary.items.some((i) => i.label === 'IPTC data')], [null, null, false]);
    const other = await build(I.jpeg([J.photoshop({ iptc: I.iim([[2, 0, [0, 4]], [2, 10, '5']]) }), J.sof()]), 'a.jpg');
    assert.deepEqual(other.model.iptc, []);
    assert.equal(other.summary.items.find((i) => i.label === 'IPTC data').detail, '0 common fields');
    assert.equal(other.json.iptc.title, null);
  });
});
