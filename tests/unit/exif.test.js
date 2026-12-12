'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const TIFF = require('../../assets/js/tiff.js');
const E = require('../../assets/js/exif.js');

const { T } = I;
const parse = (u8) => TIFF.parseTiff(u8.buffer, u8.byteOffset, u8.byteLength);

describe('exif.js: value formatting', () => {
  it('formats exposure, EV, flash and versions', () => {
    assert.equal(E.formatExposureTime(1 / 250), '1/250 s');
    assert.equal(E.formatExposureTime(2.5), '2.5 s');
    assert.equal(E.formatExposureTime(0.4), '0.4 s');
    assert.equal(E.formatExposureTime(0), null);
    assert.equal(E.formatEv(0), '0 EV');
    assert.equal(E.formatEv(-2 / 3), '−0.67 EV');
    assert.equal(E.formatEv(1), '+1 EV');
    assert.equal(E.formatFlash(0x19), 'Fired, auto mode');
    assert.equal(E.formatFlash(0x20), 'No flash function');
    assert.equal(E.formatFlash(0x4f), 'Fired, compulsory, return detected, red-eye reduction');
    assert.equal(E.formatVersion(I.bytes('0232')), '2.32');
    assert.equal(E.formatVersion(I.bytes('ab12')), 'ab12');
  });

  it('formats dates with sub-seconds and offsets, and drops empty ones', () => {
    assert.equal(E.formatExifDate('2024:05:06 07:08:09', '45', '+02:00'), '2024-05-06 07:08:09.45 (UTC+02:00)');
    assert.equal(E.formatExifDate('0000:00:00 00:00:00'), null);
    assert.equal(E.formatExifDate('    :  :     :  :  '), null);
    assert.equal(E.formatExifDate('sometime'), 'sometime');
    assert.equal(E.formatExifDate(5), null);
  });

  it('formats lens, resolution and GPS values', () => {
    assert.equal(E.formatLensSpec([24, 70, 2.8, 4]), '24–70 mm f/2.8–4');
    assert.equal(E.formatLensSpec([50, 50, 1.8, 1.8]), '50 mm f/1.8');
    assert.equal(E.formatLensSpec([0, 0]), null);
    assert.equal(E.formatResolution(300, 300, 2), '300 dpi');
    assert.equal(E.formatResolution(118, 120, 3), '118 × 120 dots/cm');
    assert.equal(E.formatResolution(72, 72, 1), '72 (no unit)');
    assert.equal(E.toDecimalDegrees([48, 30, 0], 'S', 90), -48.5);
    assert.equal(E.toDecimalDegrees([200, 0, 0], 'N', 90), null);
    assert.equal(E.toDecimalDegrees([NaN, 0, 0], 'N', 90), null);
    assert.equal(E.formatDms(-0.5, 'N', 'S'), '0° 30′ 0.00″ S');
    assert.equal(E.formatDms(10.999999999, 'E', 'W'), '11° 0′ 0.00″ E');
    assert.equal(E.formatGpsTime([7, 5, 3.5]), '07:05:03.50');
    assert.equal(E.formatGpsTime([1, 2]), null);
  });

  it('decodes user comments and Windows XP tags', () => {
    assert.equal(E.decodeUserComment(I.concat('ASCII\0\0\0', 'hi there')), 'hi there');
    assert.equal(E.decodeUserComment(I.concat('UNICODE\0', Buffer.from('é', 'utf16le')), true), 'é');
    assert.equal(E.decodeUserComment(I.concat('JIS\0\0\0\0\0', [0x93, 0xfa, 0x96, 0x7b])), '日本', 'Shift JIS');
    assert.equal(E.decodeUserComment(I.concat(new Uint8Array(8), '\0\0')), null);
    assert.equal(E.decodeXp(Uint8Array.from(Buffer.from('Hello\0', 'utf16le'))), 'Hello');
  });

  it('formats generic values and caps long lists', () => {
    assert.equal(E.genericValue({ omitted: true, count: 5000 }), '5,000 values (omitted)');
    assert.equal(E.genericValue(''), '(empty)');
    assert.equal(E.genericValue(I.bytes('ABC')), 'ABC');
    assert.equal(E.genericValue(Uint8Array.of(1, 2, 3)), '1 2 3');
    assert.equal(E.genericValue(new Uint8Array(100)), '100 bytes (binary)');
    assert.equal(E.genericValue(Array.from({ length: 20 }, (_, i) => i)), '0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, … (20 values)');
    assert.equal(E.enumText('MeteringMode', 5), 'Multi-segment (pattern)');
    assert.equal(E.enumText('MeteringMode', 77), 'Unknown (77)');
  });
});

describe('exif.js: tag lists', () => {
  it('names known tags, labels unknown ones and hides structural pointers', () => {
    const r = parse(I.tiff({ ifd0: [
      { tag: 0x010f, type: T.ASCII, value: 'Make' },
      { tag: 0xabcd, type: T.SHORT, value: 3 },
      { tag: 0x0111, type: T.LONG, value: 8 },
      { tag: 0x0112, type: T.SHORT, value: 6 },
      { tag: 0x010e, type: T.ASCII, value: 'd'.repeat(3000) },
    ] }));
    const rows = E.listTags(r.ifd0, E.IFD0_TAGS, true);
    assert.deepEqual(rows.map((t) => [t.id, t.name]), [['0x010E', 'ImageDescription'], ['0x010F', 'Make'], ['0x0112', 'Orientation'], ['0xABCD', 'Unknown tag']]);
    assert.equal(rows[2].value, 'Rotated 90° CW');
    assert.equal(rows[0].value.length, 2000 + '… [truncated]'.length, 'raw values are capped at 2,000 characters');
  });
});

describe('exif.js: interpretation', () => {
  it('builds display fields from a camera EXIF block', () => {
    const x = E.interpretExif(parse(I.cameraExif({ orientation: 6 })));
    assert.equal(x.orientation, 6);
    assert.equal(x.thumbnailBytes, 2048);
    assert.equal(x.hasMakerNote, true);
    assert.equal(x.hasExifIfd, true);
    assert.deepEqual(x.groups.map((g) => g.name), ['IFD0 · Main image', 'EXIF sub-IFD', 'GPS sub-IFD']);
    assert.equal(x.tagCount, x.groups.reduce((n, g) => n + g.tags.length, 0));
    assert.deepEqual(
      [x.fields.make, x.fields.iso, x.fields.shutterSpeed, x.fields.aperture, x.fields.focalLength, x.fields.orientation, x.fields.keywords, x.fields.userComment],
      ['TestCam', '400', '1/250 s', 'f/2.8', '50 mm (75 mm in 35 mm equiv.)', 'Rotated 90° CW (6)', 'red;green', 'Hello <script>alert(1)</script>'],
    );
  });

  it('falls back to APEX shutter and aperture values', () => {
    const x = E.interpretExif(parse(I.tiff({ ifd0: [], exif: [{ tag: 0x9201, type: T.SRATIONAL, value: [[8, 1]] }, { tag: 0x9202, type: T.RATIONAL, value: [[4, 1]] }] })));
    assert.equal(x.fields.shutterSpeed, '1/256 s');
    assert.equal(x.fields.aperture, 'f/4');
  });

  it('interprets GPS position, altitude, time, direction and speed', () => {
    const g = E.interpretGps(parse(I.cameraExif()).gps);
    assert.deepEqual(g, {
      latitude: 48.8583,
      longitude: 2.2945,
      latitudeDms: '48° 51′ 29.88″ N',
      longitudeDms: '2° 17′ 40.20″ E',
      coordinates: '48.858300, 2.294500',
      altitude: '35.5 m above sea level',
      timestamp: '2024-05-06 12:34:56 UTC',
      direction: '180.5° (true north)',
      speed: '5 km/h',
      horizontalError: '5 m',
      mapDatum: 'WGS-84',
    });
    assert.equal(E.interpretGps(null), null);
  });
});
