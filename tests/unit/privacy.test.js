'use strict';
/* Every privacy finding, its level and its wording. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const MD = require('../helpers/load.js').metadata();
const P = require('../../assets/js/privacy.js');

const { T, J } = I;
const analyze = (u8) => MD.analyze(Uint8Array.from(u8).buffer);
const ascii = (tag, value) => ({ tag, type: T.ASCII, value });
const jpegWith = (opts, ...segments) => analyze(I.jpeg([J.exif(I.tiff({ ifd0: [], ...opts })), ...segments, J.sof()]));
const report = (result, checks = { hidden: null, thumbnails: null }) => P.privacyReport(result, checks);
const finding = (r, id) => r.findings.find((f) => f.id === id);
const levelOf = (r, id) => (finding(r, id) || {}).level;

describe('privacy: wording', () => {
  it('writes dates without nested parentheses', async () => {
    const withZone = report(await jpegWith({ exif: [ascii(0x9003, '2024:05:06 07:08:09'), ascii(0x9011, '+02:00')] }));
    assert.equal(finding(withZone, 'date').detail, 'When the photo was taken (2024-05-06 07:08:09 UTC+02:00). It can show where someone was and when.');
    const noZone = report(await jpegWith({ exif: [ascii(0x9003, '2024:05:06 07:08:09')] }));
    assert.equal(finding(noZone, 'date').detail, 'When the photo was taken (2024-05-06 07:08:09 in an unknown time zone). It can show where someone was and when.');
  });
});

describe('privacy: high', () => {
  it('GPS location', async () => {
    const r = report(await analyze(I.jpeg([J.exif(I.cameraExif()), J.sof()])));
    assert.deepEqual(finding(r, 'location'), { level: 'high', id: 'location', title: 'GPS location', detail: 'The place the photo was taken (48.858300, 2.294500). Anyone with the file can find it on a map.' });
  });

  it('camera and lens serial numbers', async () => {
    const r = report(await jpegWith({ exif: [ascii(0xa431, 'SN1'), ascii(0xa435, 'LN2')] }));
    assert.equal(levelOf(r, 'serials'), 'high');
    assert.match(finding(r, 'serials').detail, /\(camera SN1, lens LN2\)/);
  });

  it('owner, artist and author names from EXIF, XMP and PNG text', async () => {
    const r = report(await jpegWith({ ifd0: [ascii(0x013b, 'Ann'), ascii(0x8298, 'Ann Co')], exif: [ascii(0xa430, 'Owner O')] }, J.xmp(I.xmp({ rights: 'CC0' }))));
    assert.equal(levelOf(r, 'names'), 'high');
    assert.match(finding(r, 'names').detail, /artist: Ann, owner: Owner O, copyright: Ann Co, creator: Ada Example, rights: CC0/);
    const png = report(await analyze(I.png({ before: [I.P.text('Author', 'Bo'), I.P.text('Comment', 'hi')] })));
    assert.match(finding(png, 'names').detail, /author: Bo/);
    assert.match(finding(png, 'text').detail, /\(Comment\)/, 'the author is not listed again as text');
  });

  it('a thumbnail that differs, in the exact words', async () => {
    const result = await analyze(I.jpeg([J.exif(I.cameraExif({ thumbnail: Uint8Array.of(0xff, 0xd8, 0xff, 0xd9) })), J.sof()]));
    const r = report(result, { hidden: null, thumbnails: [{ source: 'EXIF', same: false, score: 0.1 }] });
    assert.equal(levelOf(r, 'thumbnail'), 'high');
    assert.equal(finding(r, 'thumbnail').detail, 'The embedded thumbnail shows a different picture. It may reveal what was cropped out (EXIF thumbnail).');
    assert.equal(finding(r, 'thumbnails'), undefined);
    const same = report(result, { hidden: null, thumbnails: [{ source: 'EXIF', same: true, score: 0.9 }] });
    assert.deepEqual([levelOf(same, 'thumbnails'), finding(same, 'thumbnails').detail], ['info', 'EXIF thumbnail: it shows the same picture as the image.']);
    const unchecked = report(result, { hidden: null, thumbnails: [{ source: 'EXIF', same: null, score: null }] });
    assert.equal(finding(unchecked, 'thumbnails').detail, "EXIF thumbnail: it couldn't be compared with the image, so it may show a different picture.");
    const uncompared = report(result, { hidden: null, thumbnails: null });
    assert.equal(finding(uncompared, 'thumbnails').detail, "EXIF thumbnail: it couldn't be compared with the image, so it may show a different picture.", 'the browser could not compare at all');
    assert.equal(finding(report(result, {}), 'thumbnails').detail, 'EXIF thumbnail: a small copy of the image.', 'while the checks run');
  });
});

describe('privacy: medium', () => {
  it('capture date, from EXIF, GPS and XMP', async () => {
    const r = report(await analyze(I.jpeg([J.exif(I.cameraExif()), J.sof()])));
    assert.equal(levelOf(r, 'date'), 'medium');
    assert.match(finding(r, 'date').detail, /2024-05-06 07:08:09\.123 UTC\+02:00, GPS 2024-05-06 12:34:56 UTC/);
    const xmpOnly = report(await analyze(I.jpeg([J.xmp(I.xmp({ extra: '<x exif:DateTimeOriginal="2020-01-01T10:00"/>' })), J.sof()])));
    assert.match(finding(xmpOnly, 'date').detail, /2020-01-01T10:00/);
  });

  it('camera make and model, maker notes, software and history', async () => {
    const r = report(await analyze(I.jpeg([J.exif(I.cameraExif()), J.xmp(I.xmp({ extra: I.XMP_HISTORY })), J.sof()])));
    assert.match(finding(r, 'camera').detail, /\(TestCam, TestCam Model 7, LensCo 24-70mm\)/);
    assert.equal(levelOf(r, 'maker-notes'), 'medium');
    assert.match(finding(r, 'software').detail, /\(PixelPeek test suite, PixelPeek Builder 1\.0\)/);
    assert.match(finding(r, 'history').detail, /\(3 recorded edit steps, 3 document IDs\)/);
  });

  it('comments and text, GPS without a position', async () => {
    const r = report(await analyze(I.jpeg([J.exif(I.tiff({ ifd0: [ascii(0x010e, 'Desc')], gps: [{ tag: 6, type: T.RATIONAL, value: [[5, 1]] }] })), J.com('a note'), J.photoshop({ iptc: true }), J.sof()])));
    assert.match(finding(r, 'text').detail, /\(JPEG comment, description\)/);
    assert.equal(levelOf(r, 'gps-other'), 'medium');
    assert.equal(levelOf(r, 'location'), undefined);
  });

  it('IPTC: creators and places are High, its date and text Medium', async () => {
    const r = report(await analyze(I.jpeg([J.photoshop({ iptc: I.iim(I.IPTC_FIELDS) }), J.sof()])));
    assert.equal(finding(r, 'names').detail, 'Names can identify who took or owns the photo (IPTC creator: Ann Example, IPTC credit: Example Agency, IPTC copyright: (c) 2024 Ann Example).');
    assert.deepEqual(finding(r, 'places'), { level: 'high', id: 'places', title: 'Place names', detail: 'Where the photo was taken or what it shows (Ribeira, Porto, Norte, Portugal), written in the IPTC data.' });
    assert.match(finding(r, 'date').detail, /\(IPTC 2024-05-06 19:30:00 \+01:00\)/);
    assert.match(finding(r, 'text').detail, /\(IPTC title, IPTC caption, IPTC keywords, IPTC instructions\)/);
    const only = report(await analyze(I.jpeg([J.photoshop({ iptc: I.iim([[2, 95, 'Norte'], [2, 25, 'k'], [2, 25, 'j']]) }), J.sof()])));
    assert.match(finding(only, 'places').detail, /\(Norte\)/);
    assert.equal(levelOf(only, 'names'), undefined);
    assert.equal(finding(only, 'iptc'), undefined, 'there is no catch-all IPTC finding any more');
  });

  it('extra images, data after the end and unknown segments', async () => {
    const result = await analyze(I.jpeg([J.mpfIndex([[0x030000, 5000, 0], [0x000000, 2048, 6000]]), J.sof()]));
    const r = report(result, { hidden: { trailing: { offset: 9, size: 3000, type: 'ZIP archive' }, unknown: [{ name: 'APP4 (Meta)', count: 1, size: 20 }] }, thumbnails: null });
    assert.deepEqual([finding(r, 'extra-images').title, finding(r, 'extra-images').detail], ['1 extra image', 'The file holds more images than the one shown (Unspecified image (often a depth or gain map), 2.0 KB).']);
    assert.equal(finding(r, 'trailing').detail, "2.9 KB after the image ends, which looks like ZIP archive. PixelPeek doesn't open it.");
    assert.equal(levelOf(r, 'trailing'), 'medium');
    assert.match(finding(r, 'unknown').detail, /\(APP4 \(Meta\), 20 bytes\)/);
    const padding = report(result, { hidden: { trailing: { offset: 9, size: 10, type: 'zero bytes (padding)' }, unknown: [] }, thumbnails: null });
    assert.equal(levelOf(padding, 'trailing'), 'info');
  });
});

describe('privacy: info and the summary', () => {
  it('a clean file: no personal details, but never called safe', async () => {
    const r = report(await analyze(I.png({ before: [I.P.iccp('n', I.icc())] })));
    assert.equal(r.nothingPersonal, true);
    assert.deepEqual(r.counts, { high: 0, medium: 0, info: 3 });
    assert.deepEqual(r.findings.map((x) => x.id), ['color-profile', 'dimensions', 'technical']);
    assert.equal(P.NOTHING_FOUND, 'No personal details found');
    assert.equal(P.DISCLAIMER, 'These checks look for common metadata. Other hidden data may exist.');
    assert.doesNotMatch(JSON.stringify(r) + P.NOTHING_FOUND + P.DISCLAIMER, /\bsafe\b/i);
  });

  it('orders findings High, Medium, Info, and counts them', async () => {
    const r = report(await analyze(I.jpeg([J.exif(I.cameraExif()), J.sof()])));
    const levels = r.findings.map((x) => x.level);
    assert.deepEqual(levels, [...levels].sort((a, b) => P.LEVELS.indexOf(a) - P.LEVELS.indexOf(b)));
    assert.equal(r.nothingPersonal, false);
    assert.equal(r.counts.high, 3);
    assert.deepEqual(P.LEVEL_WORDS, { high: 'High', medium: 'Medium', info: 'Info' });
  });

  it('says when the hidden-data checks are still running', async () => {
    const result = await analyze(I.png());
    assert.equal(P.privacyReport(result).checking, true);
    assert.equal(P.privacyReport(result, { hidden: null, thumbnails: [] }).checking, false);
  });
});
