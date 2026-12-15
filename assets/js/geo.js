/*!
 * PixelPeek – geo.js
 *
 * Offline geography for the GPS card, from the bundled world map
 * (data/world.js, Natural Earth 1:110m):
 *   decodeWorld(world)          country shapes as rings of [lon, lat]
 *   project(lon, lat)           equirectangular: 1 unit per degree, x 0–360, y 0–180
 *   countryAt(lon, lat, list)   the country whose shape holds the point; near
 *                               the one country within 25 km of a point in the
 *                               sea; else none (the sea, a border): never a guess
 *   viewBox(lon, lat, zoom)     the part of the map each zoom level shows
 *   formats: decimal degrees, degrees-minutes-seconds, geo: URI, OpenStreetMap link
 *
 * Pure: data in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekGeo (also module.exports in Node).
 */
(function pixelPeekGeo(global) {
  'use strict';

  // A point this close to another country's shape is on a border: the 1:110m
  // shapes are too coarse to say which side it is on.
  const BORDER_KM = 5;
  // The detailed shapes (1:10m) are accurate to about this, so only this close is a border with them.
  const DETAILED_BORDER_KM = 0.5;
  // A point in the sea this close to exactly one country is near it: coastlines
  // at 1:110m can be kilometres off, so harbors and beaches often fall outside.
  const NEAR_KM = 25;
  const KM_PER_DEGREE = 111.2;
  const ZOOMS = [
    { key: 'world', label: 'World', width: 360 },
    { key: 'region', label: 'Region', width: 40 },
    { key: 'close', label: 'Close', width: 8 },
  ];

  const decoded = new WeakMap();

  /**
   * The countries of a world map: [{ name, code, detailed, polygons: [[outer, ...holes]], bbox }],
   * rings as [[lon, lat], …]. Detailed countries come from the 1:50m set.
   */
  function decodeWorld(world) {
    if (decoded.has(world)) return decoded.get(world);
    const countries = world.countries.map((c) => {
      const scale = c.k || world.scale;
      const polygons = c.p.map((rings) =>
        rings.map((deltas) => {
          const ring = [];
          let x = 0;
          let y = 0;
          for (let i = 0; i + 1 < deltas.length; i += 2) {
            x += deltas[i];
            y += deltas[i + 1];
            ring.push([x / scale, y / scale]);
          }
          return ring;
        }),
      );
      const bbox = [Infinity, Infinity, -Infinity, -Infinity];
      for (const rings of polygons) {
        for (const [lon, lat] of rings[0]) {
          bbox[0] = Math.min(bbox[0], lon);
          bbox[1] = Math.min(bbox[1], lat);
          bbox[2] = Math.max(bbox[2], lon);
          bbox[3] = Math.max(bbox[3], lat);
        }
      }
      return { name: c.n, code: c.c, detailed: !!c.d, polygons, bbox };
    });
    decoded.set(world, countries);
    return countries;
  }

  /** Longitude in [-180, 180]; 180 stays 180. */
  function normalizeLon(lon) {
    if (lon >= -180 && lon <= 180) return lon;
    return ((((lon + 180) % 360) + 360) % 360) - 180;
  }

  /** Map coordinates: x from 0 (180° W) to 360 (180° E), y from 0 (north pole) to 180 (south pole). */
  const project = (lon, lat) => ({ x: normalizeLon(lon) + 180, y: 90 - Math.max(-90, Math.min(90, lat)) });

  /** Is the point inside the ring? (Even-odd rule; points on an edge may go either way.) */
  function inRing(lon, lat, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  /**
   * Distance in kilometres from the point to the nearest edge of the ring, on
   * a flat map around the point (east-west shrinks with the latitude): close
   * enough at the distances that matter here.
   */
  function edgeDistanceKm(lon, lat, ring) {
    const kx = KM_PER_DEGREE * Math.cos((lat * Math.PI) / 180);
    const ky = KM_PER_DEGREE;
    let best = Infinity;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const ax = (ring[j][0] - lon) * kx;
      const ay = (ring[j][1] - lat) * ky;
      const bx = (ring[i][0] - lon) * kx;
      const by = (ring[i][1] - lat) * ky;
      const dx = bx - ax;
      const dy = by - ay;
      const t = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
    return best;
  }

  /** The distance (km) from the point to a country's shape, and whether the shape holds it. */
  function measure(c, lon, lat) {
    let km = Infinity;
    let inside = false;
    for (const [outer, ...holes] of c.polygons) {
      for (const ring of [outer, ...holes]) km = Math.min(km, edgeDistanceKm(lon, lat, ring));
      if (inRing(lon, lat, outer) && !holes.some((hole) => inRing(lon, lat, hole))) inside = true;
    }
    return { km: inside ? 0 : km, inside };
  }

  /**
   * The country for a point. Detailed countries (small ones from the 1:50m
   * set, which the coarse shapes around them often cover) are checked first.
   *   inside   a shape holds it, and no other country is within 5 km (0.5 km
   *            for detailed ones; a detailed country only looks at detailed ones)
   *   near     no shape holds it, and exactly one country is within 25 km
   *   border   it is in or by two shapes, or by another country's edge
   *   sea      no shape holds it, and no country, or several, are within 25 km
   * @returns {{ country: object|null, reason: 'inside'|'near'|'border'|'sea'|'invalid' }}
   */
  function countryAt(lon, lat, countries) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || lat < -90 || lat > 90) return { country: null, reason: 'invalid' };
    lon = normalizeLon(lon);
    // Only countries whose box comes within 25 km are measured (a degree of longitude can be short near the poles).
    const marginLat = NEAR_KM / KM_PER_DEGREE;
    const marginLon = Math.min(360, marginLat / Math.max(0.01, Math.cos((lat * Math.PI) / 180)));
    const nearby = [];
    for (const c of countries) {
      const [w, s2, e, n] = c.bbox;
      if (lon < w - marginLon || lon > e + marginLon || lat < s2 - marginLat || lat > n + marginLat) continue;
      const m = measure(c, lon, lat);
      if (m.km <= NEAR_KM) nearby.push({ c, ...m });
    }
    const decide = (holding, others) => {
      if (holding.length > 1) return { country: null, reason: 'border' };
      const onBorder = others.some((o) => o.km < (o.c.detailed ? DETAILED_BORDER_KM : BORDER_KM));
      if (holding.length === 1) return onBorder ? { country: null, reason: 'border' } : { country: holding[0].c, reason: 'inside' };
      return null;
    };
    const detailed = nearby.filter((x) => x.c.detailed);
    const inDetailed = decide(detailed.filter((x) => x.inside), detailed.filter((x) => !x.inside));
    if (inDetailed) return inDetailed;
    const inCoarse = decide(nearby.filter((x) => x.inside && !x.c.detailed), nearby.filter((x) => !x.inside));
    if (inCoarse) return inCoarse;
    const close = nearby.filter((x) => !x.inside);
    if (close.length === 1) return { country: close[0].c, reason: 'near' };
    return { country: null, reason: 'sea' };
  }

  /** An SVG path for a country, in map coordinates. */
  function pathData(country) {
    const r = (v) => Math.round(v * 100) / 100;
    return country.polygons
      .map((rings) => rings.map((ring) => `M${ring.map(([lon, lat]) => `${r(lon + 180)} ${r(90 - lat)}`).join('L')}Z`).join(''))
      .join('');
  }

  /** The area each zoom level shows around the point: [x, y, width, height], always 2:1. */
  function viewBox(lon, lat, zoom) {
    const level = ZOOMS.find((z) => z.key === zoom) || ZOOMS[0];
    if (level.key === 'world') return [0, 0, 360, 180];
    const { x, y } = project(lon, lat);
    const w = level.width;
    const hgt = w / 2;
    // North and south stop at the poles; east and west wrap around (the map is drawn three times).
    const top = Math.max(0, Math.min(180 - hgt, y - hgt / 2));
    return [x - w / 2, top, w, hgt];
  }

  const fixed = (v) => String(Number(v.toFixed(6)));

  /** "48.858300, 2.294500": latitude first, as most maps take it. */
  const decimal = (lat, lon) => `${lat.toFixed(6)}, ${lon.toFixed(6)}`;

  /** 48° 51′ 29.88″ N */
  function dms(value, positive, negative) {
    const abs = Math.abs(value);
    let d = Math.floor(abs);
    let m = Math.floor((abs - d) * 60);
    let s = Math.round(((abs - d) * 60 - m) * 60 * 100) / 100;
    if (s >= 60) {
      s = 0;
      m += 1;
    }
    if (m >= 60) {
      m = 0;
      d += 1;
    }
    return `${d}° ${m}′ ${s.toFixed(2)}″ ${value < 0 ? negative : positive}`;
  }
  const dmsPair = (lat, lon) => `${dms(lat, 'N', 'S')}, ${dms(lon, 'E', 'W')}`;

  /** RFC 5870: geo:lat,lon */
  const geoUri = (lat, lon) => `geo:${fixed(lat)},${fixed(lon)}`;

  /** The OpenStreetMap page for the point, with a marker. Only ever opened by the user. */
  const osmUrl = (lat, lon, zoom = 15) =>
    `https://www.openstreetmap.org/?mlat=${fixed(lat)}&mlon=${fixed(lon)}#map=${zoom}/${fixed(lat)}/${fixed(lon)}`;

  /** The direction the camera faced, in degrees clockwise from north, from the GPS card's text. */
  function directionDegrees(text) {
    const n = parseFloat(text);
    return Number.isFinite(n) ? ((n % 360) + 360) % 360 : null;
  }

  const api = {
    BORDER_KM, DETAILED_BORDER_KM, NEAR_KM, ZOOMS, decodeWorld, normalizeLon, project, inRing, edgeDistanceKm, countryAt, pathData, viewBox, decimal, dms, dmsPair,
    geoUri, osmUrl, directionDegrees,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekGeo})` });

  global.PixelPeekGeo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
