/*!
 * PixelPeek – clean/iptc.js
 *
 * Removes IPTC fields one by one, and rebuilds Photoshop data around them:
 *   removeFields(iim, options)     the IIM block without the chosen fields
 *   cleanPhotoshop(data, options)  Photoshop resources with the IPTC block
 *                                  rewritten, every other resource kept as it
 *                                  is, and the IPTC digest (0x0425) dropped
 *                                  once the IPTC changes, as it no longer matches
 * Fields and resources are copied byte for byte. Damaged data is never
 * edited: the caller decides whether to remove it whole.
 *
 * Pure. Global: PixelPeekCleanIptc (also module.exports in Node).
 */
(function pixelPeekCleanIptc(global) {
  'use strict';

  const { decodeText } = global.PixelPeekBytes || require('../bytes.js');
  const { readResources, readDatasets, idOf, NAMES, PHOTOSHOP_IPTC, PHOTOSHOP_DIGEST } = global.PixelPeekIptc || require('../iptc.js');
  const CX = global.PixelPeekCleanXmp || require('./xmp.js');

  /** Which option removes each IPTC dataset; see optionOf for the others. */
  const DATASETS = {
    location: ['2:26', '2:27', '2:90', '2:92', '2:95', '2:100', '2:101'],
    owner: ['2:80', '2:85', '2:110', '2:115', '2:116', '2:118', '2:122'],
    dates: ['1:70', '1:80', '2:30', '2:35', '2:37', '2:38', '2:55', '2:60', '2:62', '2:63'],
    software: ['2:65', '2:70'],
    text: ['2:5', '2:7', '2:12', '2:15', '2:20', '2:22', '2:25', '2:40', '2:103', '2:105', '2:120', '2:121'],
  };
  const MAPPED = new Map(Object.entries(DATASETS).flatMap(([option, ids]) => ids.map((id) => [id, option])));
  // Fields that only describe the block: a block with nothing else left is dropped.
  const STRUCTURE = new Set(['1:0', '1:90', '2:0']);
  /** The option for a dataset: the other editorial fields (record 2) go with the text. */
  const optionOf = (id) => MAPPED.get(id) || (id.startsWith('2:') && !STRUCTURE.has(id) ? 'text' : null);

  /** Photoshop resources removed with an option, besides the IPTC block. */
  const RESOURCES = {
    0x0409: ['thumbnails', 'thumbnail (Photoshop 4)'],
    0x040c: ['thumbnails', 'thumbnail'],
    0x040a: ['owner', 'copyright flag'],
    0x040b: ['owner', 'URL'],
  };
  const PHOTOSHOP_XMP = 0x0424;
  const PERSONAL = ['location', 'camera', 'dates', 'owner', 'software', 'text', 'thumbnails'];

  const concat = (parts) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  };

  const sizeText = (n) => `${n} byte${n === 1 ? '' : 's'}`;

  /** "Keywords ×3" for repeated names. */
  function countNames(names) {
    const counts = new Map();
    for (const n of names) counts.set(n, (counts.get(n) || 0) + 1);
    return [...counts].map(([n, c]) => (c > 1 ? `${n} ×${c}` : n));
  }

  /**
   * The IIM block without the fields the options remove.
   * @returns {{ bytes: Uint8Array|null, removed: string[], damaged: string|null }}
   *   bytes is null when nothing but structure is left; unchanged when nothing was removed
   */
  function removeFields(iim, options) {
    const { datasets, damaged, skipped } = readDatasets(iim);
    if (damaged || skipped) return { bytes: null, removed: [], damaged: damaged || 'too many fields' };
    const gone = (d) => !!options[optionOf(idOf(d))];
    const removed = countNames(datasets.filter(gone).map((d) => NAMES[idOf(d)] || `Field ${idOf(d)}`));
    if (!removed.length) return { bytes: iim, removed, damaged: null };
    const kept = datasets.filter((d) => !gone(d));
    if (kept.every((d) => STRUCTURE.has(idOf(d)))) return { bytes: null, removed, damaged: null };
    return { bytes: concat(kept.map((d) => iim.subarray(d.start, d.end))), removed, damaged: null };
  }

  /** A resource with new data: the same signature, id and name, then the new size and data. */
  function rewrite(data, r, body) {
    const head = data.subarray(r.start, r.dataStart - 4);
    const size = Uint8Array.of(body.length >>> 24, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255);
    return concat([head, size, body, body.length & 1 ? Uint8Array.of(0) : new Uint8Array(0)]);
  }

  /**
   * Photoshop resources without what the options remove.
   * @param {Uint8Array} data the resources (after "Photoshop 3.0\0" in a JPEG)
   * @returns {{ bytes: Uint8Array|null, removed: string[], damaged: string|null }}
   *   bytes is null when no resource is left; unchanged when nothing was removed
   */
  function cleanPhotoshop(data, options) {
    const { resources, damaged } = readResources(data);
    if (damaged) return { bytes: null, removed: [], damaged };
    const personal = PERSONAL.some((o) => options[o]);
    const removed = [];
    const parts = [];
    // The IPTC block first: whether it changes decides about the digest.
    const iptc = new Map();
    for (const r of resources.filter((x) => x.id === PHOTOSHOP_IPTC)) {
      const result = removeFields(data.subarray(r.dataStart, r.dataEnd), options);
      if (result.damaged) return { bytes: null, removed: [], damaged: `IPTC: ${result.damaged}` };
      if (result.removed.length) iptc.set(r, result);
    }
    for (const r of resources) {
      const size = r.dataEnd - r.dataStart;
      const option = RESOURCES[r.id];
      if (iptc.has(r)) {
        const result = iptc.get(r);
        removed.push(...result.removed.map((n) => `IPTC: ${n}`));
        if (result.bytes) parts.push(rewrite(data, r, result.bytes));
      } else if (r.id === PHOTOSHOP_DIGEST && iptc.size) {
        removed.push(`Photoshop IPTC digest (${sizeText(size)})`);
      } else if (option && options[option[0]]) {
        removed.push(`Photoshop ${option[1]} (${sizeText(size)})`);
      } else if (r.id === PHOTOSHOP_XMP && options.xmp) {
        removed.push(`Photoshop XMP (${sizeText(size)})`);
      } else if (r.id === PHOTOSHOP_XMP && personal) {
        const result = CX.removeProperties(decodeText(data.subarray(r.dataStart, r.dataEnd)), options);
        removed.push(...result.removed.map((p) => `XMP: ${p}`));
        parts.push(result.removed.length ? rewrite(data, r, new TextEncoder().encode(result.xml)) : data.subarray(r.start, r.end));
      } else {
        parts.push(data.subarray(r.start, r.end));
      }
    }
    if (!removed.length) return { bytes: data, removed, damaged: null };
    return { bytes: parts.length ? concat(parts) : null, removed, damaged: null };
  }

  const api = {
    DATASETS, STRUCTURE, optionOf, RESOURCES, countNames, removeFields, cleanPhotoshop,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekCleanIptc})` });

  global.PixelPeekCleanIptc = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
