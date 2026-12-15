'use strict';
/* IPTC (IIM): every field, both encodings, repeats, damage and limits, in JPEG, TIFF and PNG. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const MD = require('../helpers/load.js').metadata();
const X = require('../../assets/js/iptc.js');

const { T, J, P } = I;
const analyze = (u8) => MD.analyze(Uint8Array.from(u8).buffer);
const jpegWith = (iptc) => analyze(I.jpeg([J.photoshop({ iptc }), J.sof()]));

const EXPECTED = {
  title: 'Harbour at dusk', caption: 'Boats in the old harbour', keywords: ['boats', 'harbour', 'evening'], creator: ['Ann Example'],
  credit: 'Example Agency', source: 'Example Archive', copyright: '(c) 2024 Ann Example', city: 'Porto', region: 'Norte', country: 'Portugal',
  location: 'Ribeira', dateCreated: '2024-05-06 19:30:00 +01:00', instructions: 'Not for sale',
};

describe('IPTC fields', () => {
  it('reads every common field, with repeated keywords in order', () => {
    const r = X.parseIptc(I.iim(I.IPTC_FIELDS));
    assert.deepEqual(r.fields, EXPECTED);
    assert.equal(r.charset, 'Latin-1');
    assert.equal(r.count, I.IPTC_FIELDS.length);
    assert.equal(r.damaged, null);
  });

  it('reads UTF-8 when the character set field says so, and Latin-1 otherwise', () => {
    const utf = X.parseIptc(I.iim([[2, 5, 'Café 東京 😀'], [2, 80, 'Zoë']], { utf8: true }));
    assert.deepEqual([utf.charset, utf.fields.title, utf.fields.creator], ['UTF-8', 'Café 東京 😀', ['Zoë']]);
    // The same bytes without the marker are Latin-1, even though they are valid UTF-8.
    const latin = X.parseIptc(I.iim([[2, 5, I.utf8('Café')]]));
    assert.deepEqual([latin.charset, latin.fields.title], ['Latin-1', 'CafÃ©']);
    assert.equal(X.parseIptc(I.iim([[2, 5, 'Caf\xe9']])).fields.title, 'Café');
    // A different character set (ISO 2022 escape for Latin-1) stays Latin-1.
    assert.equal(X.parseIptc(I.concat([0x1c, 1, 90, 0, 3, 0x1b, 0x2e, 0x41], I.iim([[2, 5, 'Caf\xe9']]))).charset, 'Latin-1');
  });

  it('formats dates and times, and keeps odd ones as they are', () => {
    assert.equal(X.formatDate('20240506', null), '2024-05-06');
    assert.equal(X.formatDate('20240506', '193000'), '2024-05-06 19:30:00');
    assert.equal(X.formatDate('20240506', '193000-0530'), '2024-05-06 19:30:00 -05:30');
    assert.equal(X.formatDate('May 2024', 'noon'), 'May 2024 noon');
    assert.equal(X.formatDate(null, '193000+0100'), '19:30:00 +01:00');
    assert.equal(X.formatDate(null, null), null);
    assert.equal(X.parseIptc(I.iim([[2, 60, '101500+0000']])).fields.dateCreated, '10:15:00 +00:00');
  });

  it('cleans control characters, drops empty values and caps long text', () => {
    const r = X.parseIptc(I.iim([[2, 5, ' A\x07B\x00 '], [2, 25, ''], [2, 25, 'x'], [2, 120, 'y'.repeat(30000)]]));
    assert.equal(r.fields.title, 'AB');
    assert.deepEqual(r.fields.keywords, ['x']);
    assert.match(r.fields.caption, /… \[truncated\]$/);
    assert.ok(r.fields.caption.length < 20100);
  });

  it('reads extended datasets', () => {
    const big = 'k'.repeat(0x9000);
    const r = X.parseIptc(I.iim([[2, 120, big], [2, 5, 'after']]));
    assert.deepEqual([r.count, r.fields.title, r.damaged], [2, 'after', null]);
  });

  it('reports damage and keeps what came before it', () => {
    const good = I.iim([[2, 5, 'Title']]);
    const cases = [
      [I.concat(good, [0x1c, 2, 80]), 'a cut-off field'],
      [I.concat(good, [0x1c, 2, 80, 0, 50], 'short'), 'a field longer than the data'],
      [I.concat(good, [0x1c, 2, 80, 0x80, 9, 1]), 'an unreadable field length'],
      [I.concat(good, [0x1c, 2, 80, 0x80, 0]), 'an unreadable field length'],
      [I.concat(good, 'junk'), 'unexpected data between fields'],
    ];
    for (const [data, why] of cases) {
      const r = X.parseIptc(data);
      assert.equal(r.damaged, why);
      assert.equal(r.fields.title, 'Title');
    }
    // Zero bytes after the last field are padding.
    assert.equal(X.parseIptc(I.concat(good, new Uint8Array(7))).damaged, null);
    assert.deepEqual(X.parseIptc(new Uint8Array(0)), { fields: X.parseIptc(new Uint8Array(0)).fields, charset: 'Latin-1', count: 0, damaged: null, skipped: false });
  });

  it('stops at the field limit', () => {
    const many = I.iim(Array.from({ length: X.MAX_DATASETS + 10 }, () => [2, 25, 'k']));
    const r = X.parseIptc(many);
    assert.deepEqual([r.count, r.skipped, r.fields.keywords.length], [X.MAX_DATASETS, true, X.MAX_DATASETS]);
  });
});

describe('Photoshop resources', () => {
  it('reads blocks with names, odd sizes and other signatures', () => {
    const data = I.concat(I.psResource(0x03ed, [1, 2, 3], 'Res'), I.psResource(0x0404, I.iim([[2, 5, 'T']]), 'IPTC'), 'PHUT', [0x04, 0x25, 0, 0], I.be32(2), [9, 9]);
    const { resources, damaged } = X.readResources(data);
    assert.equal(damaged, null);
    assert.deepEqual(resources.map((r) => r.id), [0x03ed, 0x0404, 0x0425]);
    assert.deepEqual(resources.map((r) => r.dataEnd - r.dataStart), [3, 6, 2]);
    assert.equal(resources[0].end, resources[1].start, 'odd data is padded to an even length');
    assert.equal(X.parseIptc(X.iptcInResources(data)).fields.title, 'T');
  });

  it('reports damage: cut-off blocks, oversized data and junk', () => {
    const one = I.psResource(0x0404, [1, 2]);
    assert.equal(X.readResources(I.concat(one, '8BIM', [4])).damaged, 'a cut-off resource');
    assert.equal(X.readResources(I.concat(one, '8BIM', [4, 4, 0, 0, 0])).damaged, 'a cut-off resource');
    assert.equal(X.readResources(I.concat('8BIM', [4, 4, 0, 0], I.be32(99), [1])).damaged, 'a resource longer than the data');
    assert.equal(X.readResources(I.concat(one, 'junk')).damaged, 'unexpected data between resources');
    assert.equal(X.readResources(I.concat(one, new Uint8Array(5))).damaged, null);
    // The last block may lack its padding byte.
    assert.equal(X.readResources(I.psResource(1, [7]).subarray(0, -1)).damaged, null);
    assert.equal(X.iptcInResources(new Uint8Array(20)), null);
  });

  it('stops at the resource limit', () => {
    const many = I.concat(Array.from({ length: X.MAX_RESOURCES + 1 }, () => I.psResource(1, [])));
    const r = X.readResources(many);
    assert.deepEqual([r.resources.length, r.damaged], [X.MAX_RESOURCES, 'too many resources']);
  });
});

describe('IPTC in files', () => {
  it('JPEG: Photoshop data (APP13), resource 0x0404', async () => {
    const r = await jpegWith(I.iim(I.IPTC_FIELDS));
    assert.deepEqual(r.iptc, { charset: 'Latin-1', count: I.IPTC_FIELDS.length, fields: EXPECTED });
    assert.equal(Object.fromEntries(r.encoding)['Photoshop data (APP13)'], '1 resource');
    assert.deepEqual(r.warnings, []);
  });

  it('JPEG: damaged IPTC or Photoshop data becomes a warning', async () => {
    let r = await jpegWith(I.concat(I.iim([[2, 5, 'T']]), 'junk'));
    assert.equal(r.iptc.fields.title, 'T');
    assert.deepEqual(r.warnings, ['The IPTC data is damaged (unexpected data between fields); only part of it was read.']);
    r = await analyze(I.jpeg([I.jpegSeg(0xed, I.concat('Photoshop 3.0\0', I.psResource(0x0404, I.iim([[2, 5, 'T']])), 'junk!')), J.sof()]));
    assert.equal(r.iptc.fields.title, 'T');
    assert.deepEqual(r.warnings, ['The Photoshop data (APP13) is damaged (unexpected data between resources); only part of it was read.']);
    assert.equal((await analyze(I.jpeg([J.photoshop(), J.sof()]))).iptc, null);
  });

  it('JPEG: the first IPTC block counts', async () => {
    const r = await analyze(I.jpeg([J.photoshop({ iptc: I.iim([[2, 5, 'one']]) }), J.photoshop({ iptc: I.iim([[2, 5, 'two']]) }), J.sof()]));
    assert.equal(r.iptc.fields.title, 'one');
    assert.equal(Object.fromEntries(r.encoding)['Photoshop data (APP13)'], '2 resources');
  });

  it('TIFF: tag 33723, whatever its type, and Photoshop resources (34377)', async () => {
    const block = I.iim([[2, 5, 'Tiff title'], [2, 25, 'a'], [2, 25, 'b']]);
    const padded = I.concat(block, new Uint8Array((4 - (block.length % 4)) % 4));
    for (const le of [true, false]) {
      const longs = [];
      for (let i = 0; i < padded.length; i += 4) longs.push(Buffer.from(padded.subarray(i, i + 4))[le ? 'readUInt32LE' : 'readUInt32BE'](0));
      const asLong = await analyze(I.tiff({ le, ifd0: [{ tag: 0x0100, type: T.SHORT, value: 2 }, { tag: 0x83bb, type: T.LONG, value: longs }] }));
      assert.deepEqual([asLong.iptc.fields.title, asLong.iptc.fields.keywords, asLong.warnings], ['Tiff title', ['a', 'b'], []]);
    }
    const asBytes = await analyze(I.tiff({ ifd0: [{ tag: 0x83bb, type: T.UNDEFINED, value: block }] }));
    assert.equal(asBytes.iptc.fields.title, 'Tiff title');
    const inPhotoshop = await analyze(I.tiff({ ifd0: [{ tag: 0x8649, type: T.BYTE, value: I.psResource(0x0404, block) }] }));
    assert.equal(inPhotoshop.iptc.fields.title, 'Tiff title');
    // An EXIF block in a JPEG can carry the tag too.
    const inExif = await analyze(I.jpeg([J.exif(I.tiff({ ifd0: [{ tag: 0x83bb, type: T.UNDEFINED, value: block }] })), J.sof()]));
    assert.equal(inExif.iptc.fields.title, 'Tiff title');
  });

  it('PNG: raw profiles, plain or wrapped in Photoshop resources', async () => {
    const block = I.iim([[2, 80, 'Png Author']], { utf8: true });
    for (const [type, data] of [['iptc', block], ['iptc', I.psResource(0x0404, block)], ['8bim', I.psResource(0x0404, block)]]) {
      const r = await analyze(I.png({ before: [P.rawProfile(type, data)] }));
      assert.deepEqual([r.iptc.fields.creator, r.iptc.charset, r.text], [['Png Author'], 'UTF-8', []], type);
    }
  });

  it('tells the IPTC step', async () => {
    const steps = [];
    await MD.analyze(Uint8Array.from(I.jpeg([J.photoshop({ iptc: true }), J.sof()])).buffer, { onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['structure', 'iptc']);
  });
});
