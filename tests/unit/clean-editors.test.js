'use strict';
/* The EXIF and XMP editors the cleaners share. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const TIFF = require('../../assets/js/tiff.js');
const CE = require('../../assets/js/clean/exif.js');
const CX = require('../../assets/js/clean/xmp.js');
const X = require('../../assets/js/xmp.js');

const { T } = I;
const parse = (u8) => TIFF.parseTiff(u8.buffer, u8.byteOffset, u8.byteLength);
const tags = (ifd) => (ifd ? [...ifd.tags.keys()] : null);

describe('EXIF editor', () => {
  it('removes entries, zeroes their values and keeps the rest where it was', () => {
    for (const le of [true, false]) {
      const block = I.cameraExif({ le, thumbnail: Uint8Array.of(0xff, 0xd8, 0xff, 0xd9) });
      const { bytes, removed } = CE.removeTags(block, (ifd, tag) => ifd === 'ifd0' && (tag === 0x010f || tag === 0x0110));
      assert.deepEqual(removed, ['Make', 'Model']);
      const before = parse(block);
      const after = parse(bytes);
      assert.deepEqual(tags(after.ifd0), tags(before.ifd0).filter((t) => t !== 0x010f && t !== 0x0110));
      assert.deepEqual(after.exif.tags, before.exif.tags, 'the EXIF directory is untouched');
      assert.ok(!Buffer.from(bytes).includes('TestCam Model 7'), 'the value is gone from the bytes too');
    }
  });

  it('removes a directory with all its tags, and the thumbnail with any IFD1 tag', () => {
    const block = I.cameraExif({ thumbnail: Uint8Array.of(0xff, 0xd8, 9, 9, 9, 0xff, 0xd9) });
    const { bytes, removed } = CE.removeTags(block, (ifd) => ifd === 'gps' || ifd === 'ifd1');
    const after = parse(bytes);
    assert.deepEqual([after.gps, after.ifd1, after.thumbnail], [null, null, null]);
    assert.ok(removed.includes('thumbnail (7 bytes)'));
    assert.ok(bytes.length < block.length, 'the block ends after the last thing kept');
    assert.ok(!tags(after.ifd0).includes(0x8825), 'the GPS pointer went with its directory');
  });

  it('refuses unclear blocks', () => {
    const bad = (bytes, pattern) => assert.throws(() => CE.removeTags(bytes, () => true), (e) => e.name === 'CleanRefused' && pattern.test(e.message));
    bad(I.bytes('II*'), /too short/);
    bad(I.concat('XX', [42, 0, 8, 0, 0, 0]), /byte order/);
    bad(I.tiff({ ifd0: [{ tag: 1, type: 99, count: 1, offset: 0 }] }), /type 99/);
    bad(I.tiff({ ifd0: [{ tag: 1, type: T.ASCII, count: 100, offset: 9999 }] }), /outside the block/);
    bad(I.tiff({ ifd0: [{ tag: 1, type: T.SHORT, value: 1 }], pages: 2 }), /more than one thumbnail directory/);
    bad(I.tiff({ ifd0: [{ tag: 0x8769, type: T.LONG, value: 8 }] }), /exif directory/);
    bad(I.cameraExif(), /the thumbnail lies outside the block/); // IFD1 points 2 KB past the end
  });

  it('builds a minimal orientation-only block, and reads the orientation', () => {
    for (const le of [true, false]) {
      const block = CE.orientationOnly(6, le);
      assert.deepEqual(tags(parse(block).ifd0), [0x0112]);
      assert.equal(CE.orientationOf(block), 6);
    }
    assert.equal(CE.orientationOf(I.bytes('junk')), null);
  });
});

describe('XMP editor', () => {
  const remove = (xml, options) => CX.removeProperties(xml, options);

  it('removes attributes in either quote, empty elements and nested elements', () => {
    const xml = `<rdf:Description xmp:CreatorTool='Tool' dc:format="image/jpeg"><dc:creator><rdf:Seq><rdf:li>A</rdf:li></rdf:Seq></dc:creator><dc:creator/><xmpMM:History><xmpMM:History>x</xmpMM:History></xmpMM:History><dc:title>T</dc:title></rdf:Description>`;
    const r = remove(xml, { software: true, owner: true });
    assert.equal(r.xml, '<rdf:Description dc:format="image/jpeg"><dc:title>T</dc:title></rdf:Description>');
    assert.deepEqual(r.removed, ['xmp:CreatorTool', 'dc:creator', 'xmpMM:History'], 'in the order they appear');
  });

  it('matches whole namespaces and name prefixes, not look-alikes', () => {
    const xml = '<x xmlns:exif="ns" exif:GPSLatitude="1" exif:GPSLongitude="2" exif:FNumber="3" exifEX:LensModel="L" aux:SerialNumber="S" xmpRights:Marked="True"/>';
    assert.equal(remove(xml, { location: true }).xml, '<x xmlns:exif="ns" exif:FNumber="3" exifEX:LensModel="L" aux:SerialNumber="S" xmpRights:Marked="True"/>');
    assert.equal(remove(xml, { camera: true }).xml, '<x xmlns:exif="ns" exif:GPSLatitude="1" exif:GPSLongitude="2" xmpRights:Marked="True"/>');
    assert.equal(remove(xml, { owner: true }).xml, '<x xmlns:exif="ns" exif:GPSLatitude="1" exif:GPSLongitude="2" exif:FNumber="3" exifEX:LensModel="L" aux:SerialNumber="S"/>');
  });

  it('leaves a packet that still reads, without the removed fields', () => {
    const xml = I.xmp({ rights: 'CC0', extra: I.XMP_HISTORY });
    const r = remove(xml, { owner: true, software: true, dates: true, text: true });
    assert.deepEqual(X.parseXmp(r.xml).fields.map((f) => f.key), []);
    assert.ok(r.xml.startsWith('<?xpacket begin') && r.xml.trimEnd().endsWith('<?xpacket end="w"?>'));
  });

  it('refuses broken markup instead of guessing', () => {
    assert.throws(() => remove('<x><dc:creator>A', { owner: true }), /an element without its end/);
    assert.throws(() => remove('<x dc:creator="A>', { owner: true }), /CleanRefused|attribute without its end/);
  });

  it('has a rule list for every personal option', () => {
    assert.deepEqual(Object.keys(CX.PROPERTIES), ['location', 'camera', 'dates', 'owner', 'software', 'text', 'thumbnails']);
  });
});

describe('IPTC editor', () => {
  const CI = require('../../assets/js/clean/iptc.js');
  const X = require('../../assets/js/iptc.js');
  const fieldsOf = (bytes) => X.readDatasets(bytes).datasets.map(X.idOf);
  const opts = (...keys) => Object.fromEntries(keys.map((k) => [k, true]));

  it('removes each option\'s fields and copies the rest byte for byte', () => {
    const block = I.iim(I.IPTC_FIELDS);
    const groups = {
      location: ['2:90', '2:95', '2:101', '2:92', '2:100'], owner: ['2:80', '2:110', '2:115', '2:116', '2:118'], dates: ['2:55', '2:60'],
      software: ['2:65', '2:70'], text: ['2:5', '2:120', '2:25', '2:40', '2:105', '2:10'],
    };
    for (const [option, ids] of Object.entries(groups)) {
      const { bytes, removed, damaged } = CI.removeFields(block, opts(option));
      assert.equal(damaged, null);
      assert.deepEqual(fieldsOf(bytes), fieldsOf(block).filter((id) => !ids.includes(id)), option);
      assert.ok(removed.length > 0, option);
      const kept = X.readDatasets(bytes).datasets;
      for (const d of kept) assert.ok(Buffer.from(block).includes(Buffer.from(bytes.subarray(d.start, d.end))), `${option}: kept fields are unchanged`);
    }
    assert.equal(CI.removeFields(block, opts('camera', 'colorProfile')).bytes, block, 'nothing to remove: the same block');
    assert.equal(CI.removeFields(I.iim(I.IPTC_FIELDS, { utf8: true }), opts('location', 'owner', 'dates', 'software', 'text')).bytes, null, 'only structure left');
    assert.deepEqual(CI.removeFields(I.concat(block, 'junk'), opts('text')), { bytes: null, removed: [], damaged: 'unexpected data between fields' });
    assert.equal(CI.optionOf('1:20'), null, 'envelope fields stay');
    assert.equal(CI.optionOf('2:0'), null);
    assert.equal(CI.optionOf('2:135'), 'text');
  });

  it('keeps extended datasets intact and counts repeats', () => {
    const block = I.iim([[2, 120, 'c'.repeat(0x9000)], [2, 25, 'a'], [2, 25, 'b'], [2, 90, 'Porto']]);
    const { bytes, removed } = CI.removeFields(block, opts('location'));
    assert.deepEqual(removed, ['City']);
    assert.equal(X.parseIptc(bytes).fields.caption.length > 20000, true);
    assert.deepEqual(CI.removeFields(block, opts('text')).removed, ['Caption/Abstract', 'Keywords ×2']);
  });

  it('rebuilds Photoshop resources: names, padding, digest, thumbnail, flags and XMP', () => {
    const xmp = I.utf8(I.xmp({ creator: 'Ann', rights: 'CC0' }));
    const data = I.concat(
      I.psResource(0x03ed, [1, 2, 3], 'Res'), I.psResource(0x0404, I.iim([[2, 90, 'Porto'], [2, 5, 'T']]), 'IPTC'), I.psResource(0x0425, new Uint8Array(16)),
      I.psResource(0x040a, [1]), I.psResource(0x040b, 'http://x'), I.psResource(0x0424, xmp),
    );
    const out = CI.cleanPhotoshop(data, opts('location'));
    const ids = (bytes) => X.readResources(bytes).resources.map((r) => r.id);
    assert.deepEqual(ids(out.bytes), [0x03ed, 0x0404, 0x040a, 0x040b, 0x0424]);
    assert.deepEqual(out.removed, ['IPTC: City', 'Photoshop IPTC digest (16 bytes)']);
    assert.equal(X.readResources(out.bytes).damaged, null);
    assert.equal(X.parseIptc(X.iptcInResources(out.bytes)).fields.title, 'T');
    assert.deepEqual(out.bytes.subarray(0, 16), data.subarray(0, 16), 'the named resource is copied as it is');

    const owner = CI.cleanPhotoshop(data, opts('owner'));
    assert.deepEqual(ids(owner.bytes), [0x03ed, 0x0404, 0x0425, 0x0424], 'the IPTC is unchanged: its digest stays');
    assert.deepEqual(owner.removed, ['Photoshop copyright flag (1 byte)', 'Photoshop URL (8 bytes)', 'XMP: dc:creator', 'XMP: dc:rights']);
    assert.deepEqual(CI.cleanPhotoshop(data, opts('xmp')).removed, ['Photoshop XMP (' + xmp.length + ' bytes)']);
    assert.equal(CI.cleanPhotoshop(data, opts('camera')).bytes, data, 'nothing to remove: the same data');
    assert.deepEqual(CI.cleanPhotoshop(I.concat(data, 'junk!'), opts('owner')), { bytes: null, removed: [], damaged: 'unexpected data between resources' });
    assert.equal(CI.cleanPhotoshop(I.psResource(0x0404, I.concat(I.iim([[2, 5, 'T']]), 'x')), opts('text')).damaged, 'IPTC: unexpected data between fields');
    assert.deepEqual(CI.cleanPhotoshop(I.psResource(0x0404, I.iim([[2, 5, 'T']])), opts('text')), { bytes: null, removed: ['IPTC: Object Name (title)'], damaged: null });
  });
});
