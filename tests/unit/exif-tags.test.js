'use strict';
/* Every enum value and every tag formatter, checked through formatTagValue(). */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const TIFF = require('../../assets/js/tiff.js');
const E = require('../../assets/js/exif.js');

const { T } = I;
const parse = (opts) => {
  const u8 = I.tiff({ ifd0: [], ...opts });
  return TIFF.parseTiff(u8.buffer, 0, u8.length);
};
const exif = (...tags) => E.interpretExif(parse({ exif: tags })).fields;
const gps = (...tags) => E.interpretGps(parse({ gps: tags }).gps);
const show = (name, value, extra = {}) => E.formatTagValue(name, { value, count: 1, ...extra }, true);

// Expected texts, written out from the EXIF 2.32 and TIFF 6.0 tables.
const RESOLUTION_UNITS = { 1: 'None', 2: 'Inches', 3: 'Centimeters' };
const EXPECTED = {
  Orientation: {
    1: 'Horizontal (normal)', 2: 'Mirrored horizontally', 3: 'Rotated 180°', 4: 'Mirrored vertically',
    5: 'Mirrored horizontally, rotated 270° CW', 6: 'Rotated 90° CW', 7: 'Mirrored horizontally, rotated 90° CW', 8: 'Rotated 270° CW',
  },
  ResolutionUnit: RESOLUTION_UNITS,
  FocalPlaneResolutionUnit: RESOLUTION_UNITS,
  Compression: {
    1: 'Uncompressed', 2: 'CCITT modified Huffman RLE', 3: 'CCITT Group 3 fax', 4: 'CCITT Group 4 fax', 5: 'LZW',
    6: 'JPEG (old-style)', 7: 'JPEG', 8: 'Deflate (Adobe)', 32773: 'PackBits', 32946: 'Deflate', 34712: 'JPEG 2000',
    34887: 'LERC', 34925: 'LZMA', 50000: 'Zstandard', 50001: 'WebP',
  },
  PhotometricInterpretation: {
    0: 'WhiteIsZero', 1: 'BlackIsZero', 2: 'RGB', 3: 'Palette', 4: 'Transparency mask', 5: 'CMYK', 6: 'YCbCr',
    8: 'CIE L*a*b*', 9: 'ICC L*a*b*', 10: 'ITU L*a*b*', 32844: 'LogL', 32845: 'LogLuv', 34892: 'Linear raw',
  },
  PlanarConfiguration: { 1: 'Chunky (interleaved)', 2: 'Planar' },
  YCbCrPositioning: { 1: 'Centered', 2: 'Co-sited' },
  ExposureProgram: {
    0: 'Not defined', 1: 'Manual', 2: 'Normal program', 3: 'Aperture priority', 4: 'Shutter priority',
    5: 'Creative program', 6: 'Action program', 7: 'Portrait mode', 8: 'Landscape mode',
  },
  MeteringMode: {
    0: 'Unknown', 1: 'Average', 2: 'Center-weighted average', 3: 'Spot', 4: 'Multi-spot',
    5: 'Multi-segment (pattern)', 6: 'Partial', 255: 'Other',
  },
  LightSource: {
    0: 'Unknown', 1: 'Daylight', 2: 'Fluorescent', 3: 'Tungsten (incandescent)', 4: 'Flash', 9: 'Fine weather', 10: 'Cloudy',
    11: 'Shade', 12: 'Daylight fluorescent', 13: 'Day white fluorescent', 14: 'Cool white fluorescent', 15: 'White fluorescent',
    17: 'Standard light A', 18: 'Standard light B', 19: 'Standard light C', 20: 'D55', 21: 'D65', 22: 'D75', 23: 'D50',
    24: 'ISO studio tungsten', 255: 'Other',
  },
  ColorSpace: { 1: 'sRGB', 2: 'Adobe RGB', 65535: 'Uncalibrated' },
  SensingMethod: {
    1: 'Not defined', 2: 'One-chip color area', 3: 'Two-chip color area', 4: 'Three-chip color area',
    5: 'Color sequential area', 7: 'Trilinear', 8: 'Color sequential linear',
  },
  CustomRendered: { 0: 'Normal process', 1: 'Custom process' },
  ExposureMode: { 0: 'Auto', 1: 'Manual', 2: 'Auto bracket' },
  WhiteBalance: { 0: 'Auto', 1: 'Manual' },
  SceneCaptureType: { 0: 'Standard', 1: 'Landscape', 2: 'Portrait', 3: 'Night scene' },
  GainControl: { 0: 'None', 1: 'Low gain up', 2: 'High gain up', 3: 'Low gain down', 4: 'High gain down' },
  Contrast: { 0: 'Normal', 1: 'Low', 2: 'High' },
  Saturation: { 0: 'Normal', 1: 'Low', 2: 'High' },
  Sharpness: { 0: 'Normal', 1: 'Soft', 2: 'Hard' },
  SubjectDistanceRange: { 0: 'Unknown', 1: 'Macro', 2: 'Close', 3: 'Distant' },
  SensitivityType: {
    0: 'Unknown', 1: 'Standard output sensitivity', 2: 'Recommended exposure index', 3: 'ISO speed', 4: 'SOS + REI',
    5: 'SOS + ISO speed', 6: 'REI + ISO speed', 7: 'SOS + REI + ISO speed',
  },
  CompositeImage: { 0: 'Unknown', 1: 'Not a composite image', 2: 'General composite image', 3: 'Composite captured while shooting' },
  SampleFormat: { 1: 'Unsigned integer', 2: 'Signed integer', 3: 'Floating point', 4: 'Undefined' },
  Predictor: { 1: 'None', 2: 'Horizontal differencing', 3: 'Floating point' },
  ExtraSamples: { 0: 'Unspecified', 1: 'Associated alpha', 2: 'Unassociated alpha' },
  GPSAltitudeRef: { 0: 'Above sea level', 1: 'Below sea level' },
  GPSDifferential: { 0: 'No correction', 1: 'Differential corrected' },
};

describe('exif.js: enums', () => {
  it('covers every enum', () => {
    assert.deepEqual(Object.keys(E.ENUMS).sort(), Object.keys(EXPECTED).sort());
  });

  for (const [name, values] of Object.entries(EXPECTED)) {
    it(`${name}: every value, and unknown ones by number`, () => {
      assert.deepEqual(Object.keys(E.ENUMS[name]), Object.keys(values), 'no value is missing from this test');
      for (const [n, text] of Object.entries(values)) assert.equal(show(name, Number(n)), text);
      assert.equal(show(name, 4242), 'Unknown (4242)');
    });
  }

  it('every enum belongs to a tag that can be read', () => {
    const names = new Set([E.IFD0_TAGS, E.EXIF_TAGS, E.GPS_TAGS].flatMap((d) => Object.values(d)));
    for (const name of Object.keys(E.ENUMS)) assert.ok(names.has(name), name);
    assert.equal(E.ENUMS.Compression, E.TIFF_COMPRESSION);
    assert.ok(E.SKIP_TAGS.has(0x8769) && E.SKIP_TAGS.has(0x8825));
  });
});

describe('exif.js: formatTagValue', () => {
  const cases = [
    ['ExposureTime', 0.004, '1/250 s'], ['ExposureTime', 0, '0'],
    ['ShutterSpeedValue', 8, '8 APEX (≈ 1/256 s)'], ['ShutterSpeedValue', 'x', 'x'],
    ['FNumber', 2.8, 'f/2.8'], ['FNumber', 0, '0'],
    ['ApertureValue', 4, '4 APEX (≈ f/4)'], ['MaxApertureValue', 2, '2 APEX (≈ f/2)'], ['ApertureValue', 'x', 'x'],
    ['FocalLength', 23.456, '23.46 mm'], ['FocalLength', NaN, 'Undefined'],
    ['FocalLengthIn35mmFilm', 35, '35 mm'], ['FocalLengthIn35mmFilm', 'x', 'x'],
    ['ExposureBiasValue', 0.333333, '+0.33 EV'], ['ExposureBiasValue', NaN, 'Undefined'],
    ['SubjectDistance', 1.234, '1.23 m'], ['SubjectDistance', NaN, 'Undefined'],
    ['Flash', 0, 'Did not fire'], ['Flash', 'x', 'x'],
    ['ExifVersion', I.bytes('0300'), '3.00'], ['FlashpixVersion', I.bytes('0100'), '1.00'], ['ExifVersion', 'x', 'x'],
    ['ComponentsConfiguration', Uint8Array.of(1, 2, 3, 0), 'Y, Cb, Cr'], ['ComponentsConfiguration', Uint8Array.of(4, 5, 6, 0), 'R, G, B'],
    ['ComponentsConfiguration', new Uint8Array(4), '—'], ['ComponentsConfiguration', 5, '5'],
    ['FileSource', Uint8Array.of(3), 'Digital still camera'], ['FileSource', Uint8Array.of(1), '1'],
    ['SceneType', Uint8Array.of(1), 'Directly photographed'], ['SceneType', Uint8Array.of(2), '2'],
    ['UserComment', I.concat('ASCII\0\0\0', 'note'), 'note'], ['UserComment', new Uint8Array(8), '(empty)'],
    ['GPSProcessingMethod', I.concat('ASCII\0\0\0', 'GPS'), 'GPS'], ['GPSAreaInformation', I.concat('ASCII\0\0\0', 'Park'), 'Park'],
    ['GPSLatitude', [48, 51, 29.88], '48° 51′ 29.88″'], ['GPSLongitude', [2, 17.67, 0], '2° 17.67′ 0″'],
    ['GPSDestLatitude', [1, 2, 3], '1° 2′ 3″'], ['GPSDestLongitude', [1, 2], '1, 2'], ['GPSLatitude', [1, NaN, 3], '1, Undefined, 3'],
    ['GPSTimeStamp', [1, 2, 3], '01:02:03 UTC'], ['GPSTimeStamp', [1, 2], '1, 2'],
    ['GPSAltitude', 35.456, '35.46 m'], ['GPSAltitude', NaN, 'Undefined'],
    ['GPSVersionID', Uint8Array.of(2, 3, 0, 0), '2.3.0.0'], ['GPSVersionID', 2, '2'],
    ['LensSpecification', [24, 70, 2.8, 2.8], '24–70 mm f/2.8'], ['LensSpecification', [0, 0, 0, 0], '0, 0, 0, 0'],
    ['Software', 'App 1.0', 'App 1.0'],
  ];
  for (const name of ['XPTitle', 'XPComment', 'XPAuthor', 'XPKeywords', 'XPSubject']) {
    cases.push([name, Uint8Array.from(Buffer.from('Zoë\0', 'utf16le')), 'Zoë'], [name, new Uint8Array(2), '(empty)']);
  }
  it('formats each special tag, with a fallback for unusable values', () => {
    for (const [name, value, text] of cases) assert.equal(show(name, value), text, `${name} ${value}`);
    assert.equal(show('MakerNote', new Uint8Array(3), { count: 3 }), '3 bytes (proprietary, not decoded)');
    assert.equal(show('Software', { omitted: true, count: 70 }), '70 values (omitted)');
  });
});

describe('exif.js: remaining formatter cases', () => {
  it('describes every flash mode and return state', () => {
    for (const [n, text] of [
      [0x00, 'Did not fire'], [0x01, 'Fired'], [0x05, 'Fired, return not detected'], [0x07, 'Fired, return detected'],
      [0x09, 'Fired, compulsory'], [0x10, 'Did not fire, suppressed'], [0x18, 'Did not fire, auto mode'],
      [0x41, 'Fired, red-eye reduction'], [0x5f, 'Fired, auto mode, return detected, red-eye reduction'],
    ]) assert.equal(E.formatFlash(n), text);
    assert.equal(E.formatFlash(undefined), null);
  });

  it('formats dates with either separator and ignores bad offsets and sub-seconds', () => {
    assert.equal(E.formatExifDate('2024-05-06T07:08:09', null, '-09:30'), '2024-05-06 07:08:09 (UTC-09:30)');
    assert.equal(E.formatExifDate('2024:05:06 07:08:09', 'ab', 'Z'), '2024-05-06 07:08:09');
  });

  it('formats lenses and resolution with partly unknown values', () => {
    assert.equal(E.formatLensSpec([24, 70]), '24–70 mm');
    assert.equal(E.formatLensSpec([24, 70, NaN, NaN]), '24–70 mm');
    assert.equal(E.formatLensSpec([24, 70, 2.8, NaN]), '24–70 mm f/2.8');
    assert.equal(E.formatLensSpec([50]), null);
    assert.equal(E.formatLensSpec('x'), null);
    assert.equal(E.formatResolution(0, 0, 2), null);
    assert.equal(E.formatResolution(undefined, 300, 2), null);
    assert.equal(E.formatResolution(300, undefined, undefined), '300 dpi', 'inches are the default unit');
    assert.equal(E.formatResolution(300, 0, 2), '300 dpi');
  });

  it('converts GPS degrees in all four hemispheres and at the poles', () => {
    for (const [ref, max, sign] of [['N', 90, 1], ['S', 90, -1], ['E', 180, 1], ['W', 180, -1]]) {
      assert.equal(E.toDecimalDegrees([10, 30, 36], ref, max), sign * 10.51);
      assert.equal(E.toDecimalDegrees([max, 0, 0], ref, max), sign * max);
      assert.equal(E.toDecimalDegrees([max, 0, 1], ref, max), null);
    }
    assert.equal(E.toDecimalDegrees(12.5, 'w', 180), -12.5);
    assert.equal(E.toDecimalDegrees([12], 'N', 90), 12);
    assert.equal(E.toDecimalDegrees(undefined, 'N', 90), null);
    assert.equal(E.formatDms(-33.8568, 'N', 'S'), '33° 51′ 24.48″ S');
    assert.equal(E.formatDms(151.2153, 'E', 'W'), '151° 12′ 55.08″ E');
    assert.equal(E.formatDms(-151.2153, 'E', 'W'), '151° 12′ 55.08″ W');
    assert.equal(E.formatDmsArray([1.5, 0, 0]), '1.5° 0′ 0″');
  });

  it('formats GPS time and rejects unusable text blocks', () => {
    assert.equal(E.formatGpsTime([0, 0, 0]), '00:00:00');
    assert.equal(E.formatGpsTime([23, 59, NaN]), null);
    assert.equal(E.formatGpsTime('x'), null);
    assert.equal(E.decodeXp('x'), null);
    assert.equal(E.decodeXp(new Uint8Array(2)), null);
    assert.equal(E.decodeUserComment('  plain '), 'plain');
    assert.equal(E.decodeUserComment(I.concat('UNICODE\0', [0, 0xe9])), 'é', 'big-endian');
    assert.equal(E.decodeUserComment(I.concat(new Uint8Array(8), I.utf8('Zoë'))), 'Zoë');
    assert.equal(E.enumText('Flash', undefined), null);
    assert.equal(E.genericValue(true), 'true');
  });
});

describe('exif.js: interpretation fallbacks', () => {
  it('uses the recommended exposure index and 35 mm focal length when the main tags are missing', () => {
    assert.equal(exif({ tag: 0x8832, type: T.LONG, value: 800 }).iso, '800');
    assert.equal(exif({ tag: 0x8827, type: T.SHORT, value: 0 }).iso, undefined);
    assert.equal(exif({ tag: 0xa405, type: T.SHORT, value: 28 }).focalLength, '28 mm (35 mm equiv.)');
    assert.equal(exif({ tag: 0x920a, type: T.RATIONAL, value: [[50, 1]] }, { tag: 0xa405, type: T.SHORT, value: 50 }).focalLength, '50 mm');
    assert.equal(exif({ tag: 0xa404, type: T.RATIONAL, value: [[25, 10]] }).digitalZoom, '2.5×');
  });

  it('uses Windows XP tags when the standard text tags are missing', () => {
    const xp = (tag, s) => ({ tag, type: T.BYTE, value: Uint8Array.from(Buffer.from(`${s}\0`, 'utf16le')) });
    const run = (...ifd0) => E.interpretExif(parse({ ifd0 })).fields;
    assert.deepEqual(run(xp(0x9c9b, 'Title'), xp(0x9c9c, 'Comment'), xp(0x9c9d, 'Ann')), { artist: 'Ann', description: 'Title' });
    assert.deepEqual(run(xp(0x9c9c, 'Comment')), { description: 'Comment' });
  });

  it('interprets southern and western positions, units, references and extras', () => {
    const rat = (tag, ...v) => ({ tag, type: T.RATIONAL, value: v });
    const text = (tag, value) => ({ tag, type: T.ASCII, value });
    const g = gps(
      text(1, 'S'), rat(2, [33, 1], [51, 1], [2448, 100]), text(3, 'W'), rat(4, [70, 1], [30, 1], [0, 1]),
      { tag: 5, type: T.BYTE, value: 1 }, rat(6, [12, 1]), text(8, '7'), rat(0x0b, [15, 10]),
      text(0x0c, 'N'), rat(0x0d, [10, 1]), text(0x10, 'M'), rat(0x11, [90, 1]),
      { tag: 0x1b, type: T.UNDEFINED, value: I.concat('ASCII\0\0\0', 'GPS') },
    );
    assert.deepEqual(g, {
      latitude: -33.8568, longitude: -70.5, latitudeDms: '33° 51′ 24.48″ S', longitudeDms: '70° 30′ 0.00″ W',
      coordinates: '-33.856800, -70.500000', altitude: '12 m below sea level', direction: '90° (magnetic north)',
      speed: '10 knots', dop: '1.5', satellites: '7', processingMethod: 'GPS',
    });
    assert.deepEqual(gps(text(0x0c, 'M'), rat(0x0d, [10, 1])), { speed: '10 mph' });
    assert.equal(gps(rat(2, [1, 1], [0, 1], [0, 1])), null, 'a latitude alone is not a position');
    assert.equal(gps({ tag: 0, type: T.BYTE, value: [2, 3, 0, 0] }), null);
  });
});
