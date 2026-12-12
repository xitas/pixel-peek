'use strict';
/*
 * Known bugs in the pure files, recorded but not fixed yet. Each test
 * describes the correct behavior and is marked `todo`, so it runs and may
 * fail without failing the suite. When fixing one, move its test to the
 * matching test file and drop the mark. Bugs that need a page are in
 * tests/browser/known-bugs.spec.js.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const MD = require('../helpers/load.js').metadata();
const B = require('../../assets/js/bytes.js');
const TIFF = require('../../assets/js/tiff.js');
const E = require('../../assets/js/exif.js');
const V = require('../../assets/js/view.js');
const { parseXmp } = require('../../assets/js/xmp.js');

const { T, J, P, W } = I;
const bug = (name, fn) => it(name, { todo: true }, fn);
const analyze = (u8) => MD.analyze(Uint8Array.from(u8).buffer);
const enc = (r) => Object.fromEntries(r.encoding);
const parse = (opts) => {
  const u8 = I.tiff({ ifd0: [], ...opts });
  return TIFF.parseTiff(u8.buffer, 0, u8.length);
};
const exif = (opts) => E.interpretExif(parse(opts));
const gps = (...tags) => E.interpretGps(parse({ gps: tags }).gps);
const ascii = (tag, value) => ({ tag, type: T.ASCII, value });
const short = (tag, value) => ({ tag, type: T.SHORT, value });
const rat = (tag, ...value) => ({ tag, type: T.RATIONAL, value });
const raw = (x, id) => x.groups.flatMap((g) => g.tags).find((t) => t.id === id).value;
const file = (name, size = 100) => ({ name, size, type: '', lastModified: 1 });
const view = (result, name = 'a.png') => {
  const model = V.buildModel(file(name), result, { ok: false }, null);
  return { model, summary: V.summaryModel(file(name), result, model), json: V.buildExport(file(name), result, model, null) };
};
const POSITION = [rat(2, [33, 1], [0, 1], [0, 1]), rat(4, [70, 1], [0, 1], [0, 1])];

describe('known bugs: page text and export', () => {
  bug('U52: sizes just under 1 MB are not shown as 1024.0 KB', () => {
    assert.equal(V.formatBytes(1024 * 1024 - 1), '1.00 MB');
  });
  bug('U53: a file just over the limit is not reported as 100.00 MB of 100.00 MB', () => {
    const [size, max] = V.validateFile(file('a.png', V.MAX_FILE_SIZE + 1)).match(/[\d.]+ MB/g);
    assert.notEqual(size, max);
  });
  bug('U54: download names keep non-Latin letters', () => {
    assert.equal(V.exportFileName('фото.jpg'), 'фото-metadata.json');
  });
  bug('U55: small images are not shown as 0.0 MP', async () => {
    assert.doesNotMatch(view(await analyze(I.png())).summary.headline, /0\.0 MP/);
  });
  bug('U56: a plain TIFF without EXIF is not listed as having EXIF metadata', async () => {
    const r = await analyze(I.tiff({ ifd0: [short(0x0100, 1), short(0x0101, 1)] }));
    assert.equal(view(r).summary.items[0].status, 'none');
  });
  bug('U57: serial number and owner are exported without a camera make', async () => {
    const r = await analyze(I.jpeg([J.exif(I.tiff({ ifd0: [], exif: [ascii(0xa430, 'Ann'), ascii(0xa431, 'SN1')] }))]));
    const { model, json } = view(r);
    assert.equal(model.hasCamera, true);
    assert.equal(json.camera.bodySerialNumber, 'SN1');
  });
  bug('U58: the camera name does not repeat the brand', async () => {
    const r = await analyze(I.jpeg([J.exif(I.tiff({ ifd0: [ascii(0x010f, 'NIKON CORPORATION'), ascii(0x0110, 'NIKON D850')] }))]));
    assert.equal(view(r).summary.items[1].detail, 'NIKON D850');
  });
  bug('U59: one animation frame is not "1 frames"', async () => {
    assert.doesNotMatch(view(await analyze(I.png({ apng: { frames: 1 } }))).summary.items.at(-1).detail, /^1 frames/);
  });
  bug('U60: the JSON export does not depend on the browser language', (t) => {
    const x = () => JSON.stringify(exif({ exif: [{ tag: 0x927c, type: T.UNDEFINED, value: new Uint8Array(1234) }] }).groups);
    const english = x();
    t.mock.method(Number.prototype, 'toLocaleString', function german() { return new Intl.NumberFormat('de').format(this); });
    assert.equal(x(), english);
  });
});
