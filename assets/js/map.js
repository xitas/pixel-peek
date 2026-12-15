/*!
 * PixelPeek – map.js
 *
 * The offline map in the GPS card: an SVG world map drawn from the bundled
 * Natural Earth shapes (data/world.js, loaded only when a file has GPS),
 * a marker at the location with an arrow for the direction the camera
 * faced, three zoom levels (buttons, + and − keys, double-click), the
 * country found offline, coordinates to copy, and a link to OpenStreetMap
 * that only the user can open. No tiles are loaded and no server is contacted.
 *
 * DOM. Global: PixelPeekMap.
 */
(function (global) {
  'use strict';

  const Geo = global.PixelPeekGeo;
  const { h, announce, copyText, toast } = global.PixelPeekRender;

  const SVG = 'http://www.w3.org/2000/svg';
  const WORLD_SRC = 'assets/data/world.js';
  const OSM_NOTE = 'This opens OpenStreetMap and sends it these coordinates.';
  let worldPromise = null;
  let mapCount = 0;

  /** The bundled world map, loaded once, on first use. */
  function loadWorld() {
    if (global.PixelPeekWorld) return Promise.resolve(global.PixelPeekWorld);
    if (!worldPromise) {
      worldPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = WORLD_SRC;
        script.onload = () => (global.PixelPeekWorld ? resolve(global.PixelPeekWorld) : reject(new Error('no map data')));
        script.onerror = () => {
          worldPromise = null;
          script.remove();
          reject(new Error('the map file could not be loaded'));
        };
        document.head.appendChild(script);
      });
    }
    return worldPromise;
  }

  const svg = (tag, attrs = {}) => {
    const el = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  };

  const PLACE = {
    inside: (c) => `In ${c.name}, by the offline map.`,
    near: (c) => `Near ${c.name} (coastline is approximate).`,
    sea: () => 'Not inside a country shape: the point is in the sea, or between countries.',
    border: () => 'Not inside a country shape: the point is on or near a border.',
    invalid: () => 'Not inside a country shape: the coordinates are out of range.',
  };

  /**
   * The map for GPS data with coordinates.
   * @param {{ latitude: number, longitude: number, latitudeDms: string, longitudeDms: string, direction?: string }} gps
   * @returns {HTMLElement} filled in once the map data has loaded
   */
  function createMap(gps) {
    const { latitude: lat, longitude: lon } = gps;
    const id = `pp-map-${++mapCount}`;
    const direction = Geo.directionDegrees(gps.direction);
    const place = h('p', { class: 'map-place', id: `${id}-place`, text: 'Loading the offline map…' });
    const drawing = svg('svg', {
      class: 'map-svg', role: 'img', tabindex: '0', viewBox: '0 0 360 180', preserveAspectRatio: 'xMidYMid meet',
      'aria-label': 'Map of where the photo was taken. Press plus or minus to zoom.', 'aria-describedby': `${id}-place`,
    });
    let zoom = 'world';
    const buttons = Geo.ZOOMS.map((z) =>
      h('button', { type: 'button', class: 'btn btn-sm map-zoom', 'aria-pressed': String(z.key === zoom), text: z.label, onclick: () => setZoom(z.key) }),
    );
    const marker = svg('g', { class: 'map-marker' });

    function setZoom(next, { say = true } = {}) {
      zoom = next;
      const box = Geo.viewBox(lon, lat, zoom);
      drawing.setAttribute('viewBox', box.join(' '));
      // The marker keeps its size on screen at every zoom.
      const { x, y } = Geo.project(lon, lat);
      marker.setAttribute('transform', `translate(${x} ${y}) scale(${box[2] / 360})`);
      Geo.ZOOMS.forEach((z, i) => buttons[i].setAttribute('aria-pressed', String(z.key === zoom)));
      drawing.dataset.zoom = zoom;
      if (say) announce(`Map zoom: ${Geo.ZOOMS.find((z) => z.key === zoom).label}.`);
    }
    const step = (by) => {
      const i = Geo.ZOOMS.findIndex((z) => z.key === zoom);
      const next = Geo.ZOOMS[Math.max(0, Math.min(Geo.ZOOMS.length - 1, i + by))].key;
      if (next !== zoom) setZoom(next);
    };
    drawing.addEventListener('keydown', (e) => {
      if (e.key === '+' || e.key === '=') step(1);
      else if (e.key === '-' || e.key === '_') step(-1);
      else if (e.key === '0' || e.key === 'Home') setZoom('world');
      else return;
      e.preventDefault();
    });
    drawing.addEventListener('dblclick', () => step(zoom === 'close' ? -2 : 1));

    // The marker: a dot in a ring, and an arrow for the direction the camera faced.
    marker.append(svg('circle', { r: '7', class: 'map-marker-ring' }), svg('circle', { r: '2.6', class: 'map-marker-dot' }));
    if (direction !== null) {
      const arrow = svg('g', { class: 'map-arrow', transform: `rotate(${direction})` });
      arrow.append(svg('line', { x1: '0', y1: '-7', x2: '0', y2: '-19' }), svg('path', { d: 'M-4 -16 L0 -23 L4 -16 Z' }));
      marker.append(arrow);
    }

    const decimal = Geo.decimal(lat, lon);
    const dms = Geo.dmsPair(lat, lon);
    const geo = Geo.geoUri(lat, lon);
    const copy = (label, value) => {
      const btn = h('button', {
        type: 'button', class: 'btn btn-sm', text: label,
        onclick: async () => {
          const ok = await copyText(value);
          toast(ok ? `Copied ${value}` : 'Copy failed – your browser blocked clipboard access', ok ? 'default' : 'error');
          if (ok) announce(`Copied ${value}`);
        },
      });
      return btn;
    };

    const root = h(
      'div',
      { class: 'gps-map', 'data-state': 'loading' },
      h('div', { class: 'map-toolbar', role: 'group', 'aria-label': 'Map zoom' }, buttons),
      h('div', { class: 'map-frame' }, drawing),
      place,
      h('div', { class: 'map-actions', role: 'group', 'aria-label': 'Copy the coordinates' }, copy('Copy decimal', decimal), copy('Copy degrees, minutes, seconds', dms), copy('Copy geo: link', geo)),
      h(
        'p',
        { class: 'map-osm' },
        h('a', { href: Geo.osmUrl(lat, lon), target: '_blank', rel: 'noopener noreferrer', class: 'map-osm-link', text: 'Open in OpenStreetMap' }),
        h('span', { class: 'map-osm-note', text: OSM_NOTE }),
      ),
    );

    loadWorld().then(
      (world) => {
        const countries = Geo.decodeWorld(world);
        const land = svg('g', { id: `${id}-land`, class: 'map-land' });
        for (const c of countries) land.append(svg('path', { d: Geo.pathData(c) }));
        // Drawn three times, so a view across the date line has land on both sides.
        drawing.append(
          svg('rect', { class: 'map-sea', x: '-360', y: '0', width: '1080', height: '180' }),
          land,
          svg('use', { href: `#${id}-land`, x: '-360' }),
          svg('use', { href: `#${id}-land`, x: '360' }),
          marker,
        );
        const found = Geo.countryAt(lon, lat, countries);
        place.textContent = PLACE[found.reason](found.country);
        root.dataset.state = 'ready';
        setZoom(zoom, { say: false });
      },
      () => {
        place.textContent = "The offline map couldn't be loaded; the coordinates are still below.";
        root.dataset.state = 'failed';
      },
    );
    return root;
  }

  global.PixelPeekMap = { WORLD_SRC, OSM_NOTE, loadWorld, createMap };
})(typeof window !== 'undefined' ? window : globalThis);
