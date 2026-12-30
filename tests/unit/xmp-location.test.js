'use strict';
/*
 * A location stored only in XMP (exif:GPSLatitude and exif:GPSLongitude):
 * read, reported, listed and exported like an EXIF one, and removed by every
 * preset that removes the location. The places are made up: open sea.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const R = require('../helpers/real.js');
const MD = require('../helpers/load.js').metadata();
const X = require('../../assets/js/xmp.js');
const V = require('../../assets/js/view.js');
const P = require('../../assets/js/privacy.js');
const B = require('../../assets/js/batch.js');
const C = require('../../assets/js/clean/clean.js');

const { J, P: Png, W } = I;
const analyze = (u8) => MD.analyze(Uint8Array.from(u8).buffer);

// In the open North Atlantic, far from any coast: 47°30.5′ N, 35°15.25′ W.
const LATITUDE = 47 + 30.5 / 60;
const LONGITUDE = -(35 + 15.25 / 60);
const COORDINATES = `${LATITUDE.toFixed(6)}, ${LONGITUDE.toFixed(6)}`;
// One as an element, one as an attribute: both are written in the wild.
const gpsXmp = () => I.xmp({ extra: '<exif:GPSLatitude>47,30.5N</exif:GPSLatitude><rdf:Description exif:GPSLongitude="35,15.25W" exif:GPSAltitude="0/1"/>' });

const gifXmp = (xml) => {
  const trailer = [1];
  for (let i = 255; i >= 0; i--) trailer.push(i);
  trailer.push(0);
  return I.concat([0x21, 0xff, 11], 'XMP DataXMP', I.utf8(xml), trailer);
};

/** Real, decodable files of each cleanable format whose only location is in XMP. */
const FILES = {
  jpeg: async () => I.injectJpeg(R.u8(await R.encode.jpeg(32, 24)), [J.xmp(gpsXmp())]),
  png: async () => {
    const real = R.u8(await R.encode.png(16, 12));
    return I.concat(real.subarray(0, 33), Png.itxt('XML:com.adobe.xmp', gpsXmp()), real.subarray(33));
  },
  webp: async () => {
    const inner = W.chunksOf(R.u8(await R.encode.webp(16, 12)));
    return W.riff([W.vp8x({ width: 16, height: 12, xmp: true }), inner, W.chunk('XMP ', gpsXmp())]);
  },
  gif: async () => {
    const real = R.u8(await R.encode.animated('gif', 2, 16, 12));
    const at = 13 + (real[10] & 0x80 ? 3 << ((real[10] & 7) + 1) : 0);
    return I.concat(real.subarray(0, at), gifXmp(gpsXmp()), real.subarray(at));
  },
};

describe('xmp location: reading', () => {
  it('reads degrees and minutes, with or without seconds, as elements or attributes', () => {
    const at = (lat, lon) => X.xmpPosition(`<x exif:GPSLatitude="${lat}" exif:GPSLongitude="${lon}"/>`);
    assert.deepEqual(at('10,30N', '20,15E'), { latitude: 10.5, longitude: 20.25 });
    assert.deepEqual(at('10,30,36S', '20,15,0W'), { latitude: -10.51, longitude: -20.25 });
    assert.deepEqual(at('10,30.5n', '020,15.25w'), { latitude: 10 + 30.5 / 60, longitude: -(20 + 15.25 / 60) });
    assert.deepEqual(X.xmpPosition('<exif:GPSLatitude> 1,6N </exif:GPSLatitude><exif:GPSLongitude>2,12E</exif:GPSLongitude>'), { latitude: 1.1, longitude: 2.2 });
  });

  it('gives no position for damaged, impossible or half values', () => {
    const at = (lat, lon) => X.xmpPosition(`<x exif:GPSLatitude="${lat}" exif:GPSLongitude="${lon}"/>`);
    for (const [lat, lon] of [['91,0N', '0,0E'], ['0,0N', '181,0E'], ['10,30E', '20,15N'], ['10.5N', '20,15E'], ['10,30', '20,15E'], ['', '20,15E'], ['10,30N', 'x'], ['1e3,0N', '0,0E']]) {
      assert.equal(at(lat, lon), null, `${lat} ${lon}`);
    }
    assert.equal(X.xmpPosition('<x exif:GPSLatitude="10,30N"/>'), null, 'a latitude without a longitude');
    assert.equal(X.xmpPosition(''), null);
  });

  for (const kind of Object.keys(FILES)) {
    it(`finds the position in the XMP of a ${kind.toUpperCase()} file`, async () => {
      const result = await analyze(await FILES[kind]());
      assert.equal(result.exif, null, 'no EXIF in the file');
      assert.equal(result.gps && result.gps.coordinates, COORDINATES);
      assert.equal(result.gps.latitude, Math.round(LATITUDE * 1e6) / 1e6);
      assert.equal(result.gps.longitude, Math.round(LONGITUDE * 1e6) / 1e6);
      assert.equal(result.gps.latitudeDms, '47° 30′ 30.00″ N');
      assert.equal(result.gps.longitudeDms, '35° 15′ 15.00″ W');
    });
  }

  it('keeps an EXIF position, which is the camera\'s own, over the XMP one', async () => {
    const result = await analyze(I.injectJpeg(R.u8(await R.encode.jpeg(32, 24)), [J.exif(I.cameraExif()), J.xmp(gpsXmp())]));
    const exifOnly = await analyze(I.injectJpeg(R.u8(await R.encode.jpeg(32, 24)), [J.exif(I.cameraExif())]));
    assert.ok(exifOnly.gps.coordinates);
    assert.deepEqual(result.gps, exifOnly.gps);
  });

  it('reports the XMP position as High, lists it and exports it', async () => {
    const result = await analyze(await FILES.jpeg());
    const report = P.privacyReport(result, { hidden: null, thumbnails: null });
    const location = report.findings.find((f) => f.id === 'location');
    assert.equal(location && location.level, 'high');
    assert.match(location.detail, new RegExp(COORDINATES.replace('.', '\\.')));

    const file = { name: 'at-sea.jpg', size: 1, type: 'image/jpeg', lastModified: 0 };
    const row = B.listRow(file, result, report, null);
    assert.equal(row.location, true);
    assert.equal(row.level, 'high');
    assert.match(B.csvSummary([row]), /,Yes,/);

    const model = V.buildModel(file, result, { ok: false }, null);
    assert.ok(model.gps.some((r) => r.key === 'coordinates' && r.value === COORDINATES), 'the GPS card, which holds the map');
    const exported = V.buildExport(file, result, model, null);
    assert.equal(exported.gps.coordinates, COORDINATES);
    const fields = new Map(B.flatten(exported));
    assert.ok([...fields.values()].includes(COORDINATES), 'the comparison of several files');
    assert.ok(V.summaryModel(file, result, model).items.some((s) => s.label === 'GPS location' && s.status === 'warn'));
    assert.ok(C.previewRemoval(result, C.optionsFor('location')).items.includes('GPS location'), 'the Remove metadata dialog names it');
  });
});

describe('xmp location: removing it', () => {
  const PRESETS = Object.keys(C.PRESETS).filter((p) => C.PRESETS[p].keys.includes('location'));

  it('every preset that removes the location is tested', () => {
    assert.deepEqual(PRESETS, ['location', 'personal', 'everything']);
  });

  it('removes extended XMP in a JPEG, which may hold a location too', async () => {
    const extended = I.jpegSeg(0xe1, I.concat('http://ns.adobe.com/xmp/extension/\0', '0123456789ABCDEF0123456789ABCDEF', I.be32(60), I.be32(0), '<x exif:GPSLatitude="47,30.5N" exif:GPSLongitude="35,15.25W"/>'));
    const original = I.injectJpeg(R.u8(await R.encode.jpeg(32, 24)), [J.xmp(gpsXmp()), extended]);
    for (const preset of PRESETS) {
      const { bytes } = await C.cleanFile(original, C.optionsFor(preset));
      assert.doesNotMatch(Buffer.from(bytes).toString('latin1'), /GPSLatitude|GPSLongitude|xmp\/extension/, preset);
    }
  });

  for (const kind of Object.keys(FILES)) {
    for (const preset of PRESETS) {
      it(`${preset} removes it from a ${kind.toUpperCase()} file, read back to prove it`, async () => {
        const original = await FILES[kind]();
        const { bytes } = await C.cleanFile(original, C.optionsFor(preset));
        const text = Buffer.from(bytes).toString('latin1');
        assert.doesNotMatch(text, /GPSLatitude|GPSLongitude|GPSAltitude|47,30\.5N|35,15\.25W/);
        const after = await analyze(bytes);
        assert.equal(after.gps, null);
        assert.ok(!P.privacyReport(after, { hidden: null, thumbnails: null }).findings.some((f) => f.id === 'location'));
        // The rest of the XMP stays unless the preset removes all of it.
        if (preset === 'location') assert.equal(after.xmp.fields.find((f) => f.key === 'dc:creator').value, 'Ada Example');
        const [a, b] = [await R.decode(original), await R.decode(bytes)];
        assert.equal(a.pages, b.pages);
        assert.ok(a.data.equals(b.data), 'the same pixels');
      });
    }
  }
});
