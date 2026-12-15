'use strict';
/* Several files: the batch limits, list rows, comparing fields, CSV escaping and the skipped list. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const MD = require('../helpers/load.js').metadata();
const V = require('../../assets/js/view.js');
const P = require('../../assets/js/privacy.js');
const B = require('../../assets/js/batch.js');

const analyze = (u8) => MD.analyze(Uint8Array.from(u8).buffer);
const fake = (name, size) => ({ name, size });
const exported = async (name, u8) => {
  const result = await analyze(u8);
  const file = { name, size: u8.length, type: '', lastModified: 0 };
  return V.buildExport(file, result, V.buildModel(file, result, { ok: false }, null), null);
};

describe('batch: limits', () => {
  it('takes files in order up to 200 files', () => {
    const files = Array.from({ length: 250 }, (_, i) => fake(`f${i}.jpg`, 10));
    const r = B.takeBatch(files);
    assert.equal(r.files.length, 200);
    assert.equal(r.files[199].name, 'f199.jpg');
    assert.equal(r.left, 50);
    assert.equal(r.message, 'Only the first 200 of 250 files were added: a batch holds up to 200 files and 2 GB in all.');
  });

  it('takes files up to 2 GB in all', () => {
    const GB = 1024 ** 3;
    const r = B.takeBatch([fake('a', GB), fake('b', GB - 1), fake('c', 2), fake('d', 1)]);
    assert.deepEqual(r.files.map((f) => f.name), ['a', 'b']);
    assert.match(r.message, /^Only the first 2 of 4 files/);
    assert.deepEqual(B.takeBatch([fake('a', B.MAX_BYTES)]).files.length, 1, 'exactly 2 GB fits');
    assert.deepEqual(B.takeBatch([fake('a', 1), fake('b', 2)]), { files: [fake('a', 1), fake('b', 2)], left: 0, message: null });
  });
});

describe('batch: large batches', () => {
  it('warns before cleaning over 500 MB, unless the ZIP goes straight to a file', () => {
    const MB = 1024 * 1024;
    assert.equal(B.memoryWarning(500 * MB, false), null, 'exactly 500 MB');
    assert.equal(B.memoryWarning(500 * MB + 1, false), 'This batch is large. Your browser will keep the cleaned files in memory until the ZIP is saved.');
    assert.equal(B.memoryWarning(2048 * MB, true), null, 'written to the chosen file as it is cleaned');
  });
});

describe('batch: list rows', () => {
  it('sums up a file: format, highest level, date, camera and location', async () => {
    const result = await analyze(I.jpeg([I.J.exif(I.cameraExif()), I.J.sof()]));
    const row = B.listRow({ name: 'a.jpg', size: 99 }, result, P.privacyReport(result, { hidden: null, thumbnails: null }), V.cameraName(result.exif.fields.make, result.exif.fields.model));
    assert.deepEqual(row, { name: 'a.jpg', size: 99, format: 'JPEG', level: 'high', levelWord: 'High', date: result.exif.fields.dateTaken, camera: 'TestCam Model 7', location: true });
    const plain = await analyze(I.png());
    assert.equal(B.listRow({ name: 'p.png', size: 1 }, plain, P.privacyReport(plain, {})).level, 'info');
    assert.deepEqual(B.listRow({ name: 'x', size: 1 }, null, null), { name: 'x', size: 1, format: null, level: null, levelWord: null, date: null, camera: null, location: false });
  });
});

describe('batch: comparing fields', () => {
  it('flattens an export into fields, skipping what is not about the file', async () => {
    const fields = new Map(B.flatten(await exported('a.jpg', I.jpeg([I.J.exif(I.cameraExif()), I.J.sof()]))));
    assert.equal(fields.get('camera › make'), 'TestCam');
    assert.equal(fields.get('gps › coordinates'), '48.858300, 2.294500');
    assert.ok(!fields.has('generatedAt') && !fields.has('generator'));
    assert.ok([...fields.keys()].every((k) => !k.startsWith('rawTags') || k.split(' › ').length === 3));
    assert.deepEqual(B.flatten({ a: [1, 2], b: [{ c: 1 }], d: null, e: { f: true } }), [['a', '1, 2'], ['b › 1 › c', '1'], ['e › f', 'true']]);
  });

  it('marks fields that differ, and missing ones', async () => {
    const one = await exported('one.jpg', I.jpeg([I.J.exif(I.cameraExif()), I.J.sof()]));
    const two = await exported('two.jpg', I.jpeg([I.J.exif(I.cameraExif({ gps: false })), I.J.sof()]));
    const { names, rows } = B.compare([{ name: 'one.jpg', exported: one }, { name: 'two.jpg', exported: two }]);
    assert.deepEqual(names, ['one.jpg', 'two.jpg']);
    const row = (f) => rows.find((r) => r.field === f);
    assert.deepEqual(row('camera › make'), { field: 'camera › make', values: ['TestCam', 'TestCam'], differs: false });
    assert.deepEqual(row('file › name'), { field: 'file › name', values: ['one.jpg', 'two.jpg'], differs: true });
    assert.deepEqual(row('gps › coordinates'), { field: 'gps › coordinates', values: ['48.858300, 2.294500', null], differs: true });
    assert.ok(rows.filter((r) => r.differs).length < rows.length / 2);
    // Three files: one odd value is enough.
    const three = B.compare([{ name: 'a', exported: { x: 1 } }, { name: 'b', exported: { x: 1 } }, { name: 'c', exported: { x: 2, y: 3 } }]);
    assert.deepEqual(three.rows, [{ field: 'x', values: ['1', '1', '2'], differs: true }, { field: 'y', values: [null, null, '3'], differs: true }]);
  });
});

describe('batch: CSV', () => {
  it('quotes cells and protects against spreadsheet formulas', () => {
    assert.equal(B.csvCell('plain'), 'plain');
    assert.equal(B.csvCell('a,b'), '"a,b"');
    assert.equal(B.csvCell('say "hi"'), '"say ""hi"""');
    assert.equal(B.csvCell('two\nlines'), '"two\nlines"');
    assert.equal(B.csvCell('=1+1'), "'=1+1");
    assert.equal(B.csvCell('+SUM(A1)'), "'+SUM(A1)");
    assert.equal(B.csvCell('-2'), "'-2");
    assert.equal(B.csvCell('@cmd'), "'@cmd");
    assert.equal(B.csvCell('\tx'), "'\tx");
    assert.equal(B.csvCell('\rx'), '"\'\rx"');
    assert.equal(B.csvCell('=HYPERLINK("http://x","y")'), '"\'=HYPERLINK(""http://x"",""y"")"');
    assert.equal(B.csvCell(' =not first'), ' =not first');
    assert.equal(B.csvCell(null), '');
    assert.equal(B.csvCell(42), '42');
  });

  it('writes one row per file with a header', () => {
    const csv = B.csvSummary([
      { name: '=cmd.jpg', format: 'JPEG', size: 10, levelWord: 'High', date: '2024-05-06', camera: 'Cam, X', location: true },
      { name: 'bad.bmp', format: null, size: 3, levelWord: null, date: null, camera: null, location: false, problem: "BMP files aren't supported." },
    ]);
    assert.equal(csv, [
      'File name,Format,Size (bytes),Highest privacy level,Date taken,Camera,Location,Problem',
      "'=cmd.jpg,JPEG,10,High,2024-05-06,\"Cam, X\",Yes,",
      "bad.bmp,,3,,,,,BMP files aren't supported.",
      '',
    ].join('\r\n'));
  });

  it('lists skipped files with their reasons', () => {
    assert.equal(B.skippedText([{ name: 'a.tif', reason: "Cleaning TIFF files isn't supported yet." }]),
      "These files were not cleaned, and are not in this archive:\r\n\r\na.tif: Cleaning TIFF files isn't supported yet.\r\n");
  });
});
