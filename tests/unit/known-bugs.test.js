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

/** Linear work on these inputs takes a few ms; the bugs take hundreds. */
function assertFast(fn) {
  const start = performance.now();
  fn();
  const ms = performance.now() - start;
  assert.ok(ms < 60, `took ${Math.round(ms)} ms`);
}

describe('known bugs: hangs and memory', () => {
  bug('U1: XMP with many unclosed tags is read in linear time', () => {
    assertFast(() => parseXmp('<dc:title>'.repeat(20000)));
  });
  bug('U2: XMP with many "<" characters is read in linear time', () => {
    assertFast(() => parseXmp(`<dc:title>${'<'.repeat(30000)}</dc:title>`));
  });
  bug('U3: text with a long run of NULs is cleaned in linear time', () => {
    assertFast(() => B.cleanText(`${'\0'.repeat(30000)}x`));
  });
  bug('U4: TIFF entries sharing the same bytes do not multiply memory use', () => {
    const imageData = new Uint8Array(64 * 1024);
    const ifd0 = Array.from({ length: 1000 }, (_, i) => ({ tag: 0xc000 + i, type: T.UNDEFINED, count: 65000, offset: 8 }));
    const { tags } = parse({ ifd0, imageData }).ifd0;
    const buffers = new Set([...tags.values()].map((e) => e.value.buffer).filter(Boolean));
    const held = [...buffers].reduce((n, b) => n + b.byteLength, 0);
    assert.ok(held < 1024 * 1024, `a 78 KB file makes the parser hold ${Math.round(held / 1048576)} MB`);
  });
  bug('U5: inflated data is capped per file, not only per chunk', async () => {
    const chunk = P.ztxt('k', 'a'.repeat(B.MAX_INFLATED_BYTES));
    const r = await analyze(I.png({ before: new Array(12).fill(chunk) }));
    const decoded = r.text.filter((t) => t.value.startsWith('aaa')).length;
    assert.ok(decoded < 12, '12 chunks of 8 KB inflate to 96 MB');
  });
  bug('U6: the number of embedded text entries is capped', async () => {
    const r = await analyze(I.jpeg(new Array(20000).fill(J.com('x'))));
    assert.ok(r.text.length < 20000, '20,000 comments become 20,000 rows');
  });
  bug('U7: the chunk layout text is capped', async () => {
    const chunks = Array.from({ length: 10000 }, (_, i) => I.pngChunk(i % 2 ? 'aaAa' : 'bbBb'));
    assert.ok(enc(await analyze(I.png({ before: chunks })))['Chunk layout'].length <= B.MAX_TEXT_LENGTH);
  });
  bug('U8: EXIF fields are capped like other text', () => {
    assert.ok(exif({ ifd0: [ascii(0x010e, 'd'.repeat(50000))] }).fields.description.length < 25000);
  });
  bug('U9: ICC descriptions are capped like other text', async () => {
    assert.ok((await analyze(I.png({ before: [P.iccp('n', I.icc({ description: 'd'.repeat(50000) }))] }))).icc.description.length < 25000);
  });
  bug('U10: PNG text keywords are capped (the format allows 79 characters)', async () => {
    assert.ok((await analyze(I.png({ before: [P.text('k'.repeat(50000), 'v')] }))).text[0].key.length < 25000);
  });
  bug('U11: skipping directory entries over the limit adds a warning', async () => {
    const ifd0 = Array.from({ length: 1025 }, (_, i) => short(0x1000 + i, 1));
    assert.equal((await analyze(I.tiff({ ifd0: [short(0x0100, 1), short(0x0101, 1), ...ifd0] }))).warnings.length, 1);
  });
  bug('U12: a page count cut off at the limit is not shown as exact', async () => {
    assert.notEqual(enc(await analyze(I.tiff({ ifd0: [short(0x0100, 1), short(0x0101, 1)], pages: 600 })))['Image directories (pages)'], '512');
  });
});

describe('known bugs: text encodings', () => {
  bug('U13: Latin-1 bytes in EXIF text are readable', () => {
    assert.equal(exif({ ifd0: [{ tag: 0x8298, type: T.ASCII, value: I.bytes('\xa9 Zo\xeb') }] }).fields.copyright, '© Zoë');
  });
  bug('U14: Latin-1 bytes in JPEG comments are readable', async () => {
    assert.equal((await analyze(I.jpeg([I.jpegSeg(0xfe, 'Zo\xeb'), J.sof()]))).text[0].value, 'Zoë');
  });
  bug('U15: UTF-8 in a user comment marked ASCII is readable', () => {
    assert.equal(E.decodeUserComment(I.concat('ASCII\0\0\0', I.utf8('Zoë'))), 'Zoë');
  });
  bug('U16: UTF-8 GIF comments are readable', async () => {
    assert.equal((await analyze(I.gif({ comment: I.utf8('Zoë') }))).text[0].value, 'Zoë');
  });
  bug('U17: XMP in GIF files is decoded as UTF-8', async () => {
    const r = await analyze(I.gif({ xmpPacket: I.xmp({ creator: 'Zoë' }) }));
    assert.equal(r.xmp.fields.find((f) => f.key === 'dc:creator').value, 'Zoë');
  });
  bug('U18: a JIS user comment is not reported as empty', () => {
    const x = exif({ exif: [{ tag: 0x9286, type: T.UNDEFINED, value: I.concat('JIS\0\0\0\0\0', [0x1b, 0x24, 0x42, 0x46, 0x7c]) }] });
    assert.notEqual(raw(x, '0x9286'), '(empty)');
  });
  bug('U19: a little-endian Unicode GPS processing method is readable', () => {
    assert.equal(gps({ tag: 0x1b, type: T.UNDEFINED, value: I.concat('UNICODE\0', Buffer.from('GPS', 'utf16le')) }).processingMethod, 'GPS');
  });
  bug('U20: truncating text does not cut an emoji in half', () => {
    assert.ok(B.truncate('a😀', 2).isWellFormed());
  });
  bug('U21: one invalid character reference does not drop all XMP fields', async () => {
    assert.ok((await analyze(I.jpeg([J.xmp(I.xmp({ title: 'x &#x110000;' }))]))).xmp.fields.length > 0);
  });
  bug('U22: the XMP packet size is counted in bytes', async () => {
    const xml = I.xmp({ creator: '日本' });
    assert.equal((await analyze(I.jpeg([J.xmp(xml)]))).xmp.size, I.utf8(xml).length);
  });
  bug('U23: translations of an XMP title are not joined into one title', () => {
    const r = parseXmp('<dc:title><rdf:Alt><rdf:li xml:lang="x-default">Sea</rdf:li><rdf:li xml:lang="fr">Mer</rdf:li></rdf:Alt></dc:title>');
    assert.notEqual(r.fields[0].value, 'Sea, Mer');
  });
  bug('U24: the editor in a two-part EXIF copyright is kept', () => {
    assert.match(exif({ ifd0: [ascii(0x8298, 'Ann\0Ed')] }).fields.copyright, /Ann.*Ed/);
  });
  bug('U25: XMP in an ImageMagick APP1 profile is read without a false EXIF warning', async () => {
    const r = await analyze(I.png({ before: [P.rawProfile('APP1', I.concat('http://ns.adobe.com/xap/1.0/\0', I.xmp()))] }));
    assert.deepEqual(r.warnings, []);
    assert.ok(r.xmp);
  });
});

describe('known bugs: EXIF and GPS values', () => {
  bug('U26: a date without a time zone says so', async () => {
    const r = await analyze(I.jpeg([J.exif(I.tiff({ ifd0: [], exif: [ascii(0x9003, '2024:05:06 07:08:09')] }))]));
    assert.match(view(r).model.exifRows.find((x) => x.key === 'dateTaken').value, /time ?zone/i);
  });
  bug('U27: a date without a time uses the same format', () => {
    assert.equal(E.formatExifDate('2024:05:06'), '2024-05-06');
  });
  bug('U28: ISO above 65,535 is read from the sensitivity tags', () => {
    assert.equal(exif({ exif: [short(0x8827, 65535), short(0x8830, 2), { tag: 0x8832, type: T.LONG, value: 102400 }] }).fields.iso, '102400');
  });
  bug('U29: exposures just under a second are not shown as 1/1 s', () => {
    assert.notEqual(E.formatExposureTime(0.97), '1/1 s');
  });
  bug('U30: an absurd APEX shutter speed is not shown as Infinity', () => {
    assert.notEqual(exif({ exif: [{ tag: 0x9201, type: T.SRATIONAL, value: [[-2000, 1]] }] }).fields.shutterSpeed, 'Infinity s');
  });
  bug('U31: an APEX shutter speed too small to compute is not shown as null', () => {
    assert.doesNotMatch(E.formatTagValue('ShutterSpeedValue', { value: 2000, count: 1 }, true), /null/);
  });
  bug('U32: an infinite subject distance is shown as infinity', () => {
    assert.match(raw(exif({ exif: [rat(0x9206, [0xffffffff, 1])] }), '0x9206'), /infinity/i);
  });
  bug('U33: an unknown subject distance (0) is not shown as 0 m', () => {
    assert.notEqual(raw(exif({ exif: [rat(0x9206, [0, 10])] }), '0x9206'), '0 m');
  });
  bug('U34: light source 16 has a name', () => {
    assert.equal(E.enumText('LightSource', 16), 'Warm white fluorescent');
  });
  bug('U35: a tiny exposure compensation has no misleading sign', () => {
    assert.equal(E.formatEv(0.001), '0 EV');
  });
  bug('U36: large fractions keep their whole part', () => {
    assert.equal(B.fmtNum(1234567.5), '1234567.5');
  });
  bug('U37: GPS seconds never round up to 60', () => {
    assert.doesNotMatch(E.formatGpsTime([1, 2, 59.999]), /:60/);
  });
  bug('U38: a position without hemisphere references is not claimed to be north and east', () => {
    const g = gps(...POSITION);
    assert.ok(!g || !/[NE]$/.test(g.latitudeDms + g.longitudeDms));
  });
  bug('U39: a direction without a reference is not claimed to be true north', () => {
    assert.doesNotMatch(gps(rat(0x11, [90, 1])).direction, /true north/);
  });
  bug('U40: EXIF 3.0 altitude reference 3 is below the reference surface', () => {
    assert.doesNotMatch(gps({ tag: 5, type: T.BYTE, value: 3 }, rat(6, [9, 1])).altitude, /above/);
  });
});

describe('known bugs: format details', () => {
  bug('U41: a zero JFIF density is not shown as 0 dpi', async () => {
    assert.equal((await analyze(I.jpeg([J.jfif(1, 0, 0), J.sof()]))).resolution, null);
  });
  bug('U42: a zero PNG density is not shown as 0 dpi', async () => {
    assert.equal((await analyze(I.png({ before: [P.phys(0, 0)] }))).resolution, null);
  });
  bug('U43: JPEG quality 100 is estimated as 100', async () => {
    assert.match(enc(await analyze(I.jpeg([J.dqt(100), J.sof()])))['Estimated quality'], /≈ 100/);
  });
  bug('U44: low JPEG quality is not overestimated', async () => {
    const q = Number(/\d+/.exec(enc(await analyze(I.jpeg([J.dqt(5), J.sof()])))['Estimated quality'])[0]);
    assert.ok(q <= 7, `quality 5 is estimated as ${q}`);
  });
  bug('U45: differential progressive JPEG is marked progressive', async () => {
    assert.equal(enc(await analyze(I.jpeg([J.sof(0xc6)]))).Progressive, 'Yes');
  });
  bug('U46: a PNG cut off between chunks gets a warning', async () => {
    assert.equal((await analyze(I.png().subarray(0, -12))).warnings.length, 1);
  });
  bug('U47: a WebP cut off between chunks gets a warning', async () => {
    const whole = W.riff([W.vp8x({ width: 4, height: 4, exif: true }), W.vp8(4, 4), W.chunk('EXIF', I.cameraExif())]);
    assert.equal((await analyze(whole.subarray(0, 12 + 18 + 26))).warnings.length, 1);
  });
  bug('U48: a GIF cut off inside a frame header gets a warning', async () => {
    // 13-byte header, 4-color table, then 5 of the 10 frame header bytes.
    assert.equal((await analyze(I.gif().subarray(0, 13 + 12 + 5))).warnings.length, 1);
  });
  bug('U49: an unreadable TIFF bit depth is not shown as [object Object]', async () => {
    const r = await analyze(I.tiff({ ifd0: [short(0x0100, 1), short(0x0101, 1), short(0x0102, new Array(5000).fill(8))] }));
    assert.doesNotMatch(r.colorDepth, /object/);
  });
  bug('U50: unequal TIFF channel depths are not shown as equal', async () => {
    const r = await analyze(I.tiff({ ifd0: [short(0x0100, 1), short(0x0101, 1), short(0x0102, [5, 6, 5]), short(0x0115, 3)] }));
    assert.notEqual(r.colorDepth, '16-bit (5 bits × 3 channels)');
  });
  bug('U51: the message for videos reads correctly', async () => {
    await assert.rejects(analyze(I.concat([0, 0, 0, 24], 'ftypisom', [0, 0, 0, 0])), (err) => !/^This video\/ISO-media files/.test(err.message));
  });
});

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
