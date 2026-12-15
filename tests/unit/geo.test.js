'use strict';
/* The offline map: projection, which country holds a point, the bundled data, and the coordinate formats. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../../assets/js/geo.js');
const W = require('../../assets/data/world.js');

const countries = G.decodeWorld(W);
const at = (lat, lon) => {
  const r = G.countryAt(lon, lat, countries);
  return r.reason === 'near' ? `near ${r.country.name}` : r.country ? r.country.name : r.reason;
};

describe('geo: projection and zoom', () => {
  it('projects longitude and latitude to the 360 × 180 map', () => {
    assert.deepEqual(G.project(-180, 90), { x: 0, y: 0 });
    assert.deepEqual(G.project(180, -90), { x: 360, y: 180 });
    assert.deepEqual(G.project(0, 0), { x: 180, y: 90 });
    assert.deepEqual(G.project(2.5, 48.5), { x: 182.5, y: 41.5 });
    assert.deepEqual(G.project(190, 0), { x: 10, y: 90 }, 'longitudes wrap');
    assert.deepEqual(G.project(-190, 0), { x: 350, y: 90 });
    assert.deepEqual(G.project(0, 95), { x: 180, y: 0 }, 'latitudes stop at the poles');
    assert.equal(G.normalizeLon(180), 180);
    assert.equal(G.normalizeLon(540), -180);
  });

  it('frames each zoom level around the point, 2:1, never past the poles', () => {
    assert.deepEqual(G.viewBox(2, 48, 'world'), [0, 0, 360, 180]);
    assert.deepEqual(G.viewBox(2, 48, 'region'), [162, 32, 40, 20]);
    assert.deepEqual(G.viewBox(2, 48, 'close'), [178, 40, 8, 4]);
    assert.deepEqual(G.viewBox(0, 89, 'region'), [160, 0, 40, 20], 'north pole');
    assert.deepEqual(G.viewBox(0, -89, 'region'), [160, 160, 40, 20], 'south pole');
    assert.deepEqual(G.viewBox(179, 0, 'region'), [339, 80, 40, 20], 'past the date line: the map is drawn again on each side');
    assert.deepEqual(G.ZOOMS.map((z) => z.label), ['World', 'Region', 'Close']);
  });

  it('draws each country as a closed SVG path in map coordinates', () => {
    const france = countries.find((c) => c.name === 'France');
    const d = G.pathData(france);
    assert.match(d, /^M[\d. L]+Z(M[\d. L]+Z)*$/);
    const nums = d.match(/[\d.]+/g).map(Number);
    assert.ok(nums.every((n) => n >= 0 && n <= 360));
  });
});

describe('geo: which country holds a point', () => {
  it('finds countries for points well inside them', () => {
    assert.equal(at(48.8583, 2.2945), 'France');
    assert.equal(at(35.68, 139.69), 'Japan');
    assert.equal(at(-33.9, 18.6), 'South Africa');
    assert.equal(at(-29.5, 28.2), 'Lesotho', 'a country inside another');
    assert.equal(at(-25, 133), 'Australia');
    assert.equal(at(39, -98), 'United States of America');
    assert.equal(at(-80, 30), 'Antarctica');
  });

  it('says the sea, and a border, instead of guessing', () => {
    assert.equal(at(30, -40), 'sea', 'open sea: no country within 25 km');
    assert.equal(at(0, 0), 'sea', 'null island');
    const lesotho = countries.find((c) => c.name === 'Lesotho');
    const [lon, lat] = lesotho.polygons[0][0][0];
    assert.equal(at(lat, lon), 'border', 'on a shape corner');
    assert.equal(at(lat + 0.01, lon), 'border', 'a kilometre from it');
  });

  it('says near the one country within 25 km of a point outside every shape', () => {
    assert.equal(at(57.14, -2.08), 'near United Kingdom', "Aberdeen's harbour, just off the coarse coastline");
    assert.equal(at(43.25, 5.3), 'near France', 'off Marseille');
    assert.equal(at(35.95, -5.6), 'sea', 'the Strait of Gibraltar: Spain and Morocco are both that close');
    assert.equal(at(51.0, 1.45), 'sea', 'the Strait of Dover: England and France');
    assert.equal(at(57.14, -1.4), 'sea', 'further out from Aberdeen, over 25 km from the coastline: too far');
    assert.ok(G.NEAR_KM === 25 && G.BORDER_KM === 5);
  });

  it('measures distances in kilometres, east-west shrinking with latitude', () => {
    const ring = [[10, 0], [10, 1], [11, 1], [11, 0]];
    assert.ok(Math.abs(G.edgeDistanceKm(9, 0.5, ring) - 111.2) < 0.5, 'a degree at the equator');
    const north = [[10, 60], [10, 61], [11, 61], [11, 60]];
    assert.ok(Math.abs(G.edgeDistanceKm(9, 60.5, north) - 111.2 * Math.cos((60.5 * Math.PI) / 180)) < 0.1, 'about half that at 60°');
    assert.equal(G.edgeDistanceKm(10.5, 1, ring), 0, 'on an edge');
  });

  it('checks the small countries from the 1:10m shapes first', () => {
    assert.equal(at(1.352, 103.82), 'Singapore', 'not Malaysia, whose coarse shape covers it');
    assert.equal(at(43.7396, 7.4276), 'Monaco', 'the Casino, not France');
    assert.equal(at(41.9033, 12.4535), 'Vatican', 'the Apostolic Palace, not Italy');
    assert.equal(at(35.8989, 14.5146), 'Malta', 'Valletta');
    assert.equal(at(43.94, 12.45), 'San Marino');
    assert.equal(at(22.32, 114.17), 'Hong Kong');
    // Their neighbours still find themselves.
    assert.equal(at(41.9, 12.5), 'Italy', 'Rome, 4 km from the Vatican');
    assert.equal(at(1.48, 103.76), 'Malaysia', 'Johor Bahru, across the strait from Singapore');
    assert.equal(at(43.70, 7.27), 'France', 'Nice');
  });

  it('applies the same near and border rules to them', () => {
    assert.equal(at(35.85, 14.65), 'near Malta', 'off Malta: the only country within 25 km');
    // Just off Singapore, Malaysia's coarse coastline is also within 25 km: two countries, so no guess.
    assert.equal(at(1.24, 103.83), 'sea', '2.7 km south of Singapore, 1.8 km from the 1:110m Malaysia');
    assert.equal(at(41.9022, 12.4572), 'border', "St Peter's Square: within 0.5 km of the Vatican's shape, inside Italy's");
    assert.equal(G.DETAILED_BORDER_KM, 0.5);
  });

  it('handles both poles and the date line', () => {
    assert.equal(at(90, 0), 'sea', 'the north pole is in the sea');
    assert.equal(at(-90, 0), 'Antarctica', 'the south pole');
    assert.equal(at(66, -175), 'Russia', 'east of the date line');
    assert.equal(at(68, 179), 'Russia', 'west of it');
    assert.equal(at(68, 180), 'near Russia', 'on it: the shapes are cut there, both sides Russian');
    assert.equal(at(68, -180), 'Russia');
    assert.equal(at(-16.5, 179.5), 'Fiji');
    assert.equal(at(68, 539), 'Russia', 'longitudes wrap');
  });

  it('rejects impossible coordinates', () => {
    assert.equal(at(91, 0), 'invalid');
    assert.equal(at(NaN, 0), 'invalid');
    assert.equal(at(0, Infinity), 'invalid');
  });

  it('is fast enough to run on the page', () => {
    const start = performance.now();
    for (let i = 0; i < 100; i++) G.countryAt(2.29 + i / 1000, 48.85, countries);
    assert.ok(performance.now() - start < 200);
  });
});

describe('geo: the bundled world map', () => {
  it('matches its checksum and credits Natural Earth', () => {
    const data = JSON.stringify(W.countries);
    assert.equal(crypto.createHash('sha256').update(data).digest('hex'), W.checksum);
    assert.match(W.source, /^Natural Earth 1:110m .*1:50m.*1:10m/);
    const file = fs.readFileSync(path.join(__dirname, '..', '..', 'assets', 'data', 'world.js'), 'utf8');
    assert.match(file, /public domain/);
    assert.ok(file.length < 150 * 1024, `compact: ${file.length} bytes`);
  });

  it('holds the 177 countries of 1:110m and the 65 that 1:50m adds', () => {
    assert.equal(countries.length, 242);
    assert.equal(new Set(countries.map((c) => c.name)).size, 242, 'names are unique');
    const detailed = countries.filter((c) => c.detailed).map((c) => c.name);
    assert.equal(detailed.length, 65);
    for (const name of ['Singapore', 'Bahrain', 'Malta', 'Monaco', 'Andorra', 'Liechtenstein', 'San Marino', 'Vatican', 'Maldives', 'Tonga', 'Hong Kong']) assert.ok(detailed.includes(name), name);
    assert.ok(!detailed.includes('Malaysia') && !detailed.includes('Italy'));
    assert.ok(countries.filter((c) => /^[A-Z]{2}$/.test(c.code)).length >= 170);
    for (const c of countries) {
      assert.ok(c.polygons.length > 0, c.name);
      for (const rings of c.polygons) {
        for (const ring of rings) {
          assert.ok(ring.length >= 3, `${c.name}: a ring of at least 3 points`);
          for (const [lon, lat] of ring) assert.ok(lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90, `${c.name}: ${lon}, ${lat}`);
        }
      }
      const [w, s, e, n] = c.bbox;
      assert.ok(w <= e && s <= n, c.name);
    }
  });

  it('rounds tiny countries more finely, so they keep their shape', () => {
    const { countriesOf, DETAILED_SCALE, TINY_SCALE } = require('../../tools/build-world.js');
    const square = (size) => ({ type: 'Feature', properties: { NAME: 'X', ISO_A2: 'XX', ADM0_A3: 'XXX' }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [size, 0], [size, size], [0, size], [0, 0]]] } });
    assert.equal(countriesOf({ features: [square(0.004)] }, DETAILED_SCALE, true)[0].k, TINY_SCALE);
    assert.equal(countriesOf({ features: [square(0.2)] }, DETAILED_SCALE, true)[0].k, DETAILED_SCALE);
    assert.equal(countriesOf({ features: [square(0.2)] }, 100, false)[0].k, undefined, '1:110m countries use the map scale');
    const vatican = countries.find((c) => c.name === 'Vatican');
    assert.ok(vatican.polygons[0][0].length >= 5, 'the Vatican still has its outline');
  });

  it('rebuilds the same rings from GeoJSON with the build tool', () => {
    const { ringData } = require('../../tools/build-world.js');
    // Rounded to 0.01°, repeats dropped, closed implicitly, as differences.
    assert.deepEqual(ringData([[1, 2], [1.001, 2.001], [3.456, 4], [1, 2]]), [100, 200, 246, 200]);
  });
});

describe('geo: coordinate formats', () => {
  it('writes decimal degrees, degrees-minutes-seconds, geo: links and OpenStreetMap links', () => {
    assert.equal(G.decimal(48.8583, 2.2945), '48.858300, 2.294500');
    assert.equal(G.dmsPair(48.8583, 2.2945), '48° 51′ 29.88″ N, 2° 17′ 40.20″ E');
    assert.equal(G.dmsPair(-33.86785, -151.20732), '33° 52′ 4.26″ S, 151° 12′ 26.35″ W');
    assert.equal(G.dms(10.99999999, 'N', 'S'), '11° 0′ 0.00″ N', 'rounding carries into minutes and degrees');
    assert.equal(G.geoUri(48.8583, 2.2945), 'geo:48.8583,2.2945');
    assert.equal(G.geoUri(-0.0000001, 179.9999999), 'geo:0,180');
    assert.equal(G.osmUrl(48.8583, 2.2945), 'https://www.openstreetmap.org/?mlat=48.8583&mlon=2.2945#map=15/48.8583/2.2945');
  });

  it('reads the direction the camera faced', () => {
    assert.equal(G.directionDegrees('180.5° (true north)'), 180.5);
    assert.equal(G.directionDegrees('370° (magnetic north)'), 10);
    assert.equal(G.directionDegrees(undefined), null);
  });
});
