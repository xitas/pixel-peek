/*!
 * PixelPeek – iptc.js
 *
 * IPTC (IIM) records, and the Photoshop resource blocks ("8BIM") that carry
 * them in JPEG (APP13), TIFF (tag 34377) and PNG raw profiles.
 *   readResources(bytes, start, end)  the Photoshop resources, with their places
 *   readDatasets(bytes)               the IIM datasets, with their places
 *   parseIptc(bytes)                  the common fields, with plain labels
 * Text is UTF-8 when the character set field (1:90) says so, else Latin-1.
 * Every count and length is bounded, and damage is reported, never guessed at.
 *
 * Pure: bytes in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekIptc (also module.exports in Node).
 */
(function pixelPeekIptc(global) {
  'use strict';

  const { utf8, latin1, ascii, cleanText, truncate } = global.PixelPeekBytes || require('./bytes.js');

  const MAX_RESOURCES = 1000;
  const MAX_DATASETS = 4096;
  const PHOTOSHOP_IPTC = 0x0404;
  const PHOTOSHOP_DIGEST = 0x0425;
  // Signatures Photoshop and other programs give their resource blocks.
  const SIGNATURES = new Set(['8BIM', 'PHUT', 'AgHg', 'DCSR', 'MeSa']);

  /**
   * The resource blocks of Photoshop data in bytes[start, end):
   * { resources: [{ id, start, dataStart, dataEnd, end }], damaged }.
   * `end` includes the padding byte when there is one. Zero bytes after the
   * last block are padding; anything else, or a block that doesn't fit, is
   * damage (a reason, or null).
   */
  function readResources(bytes, start = 0, end = bytes.length) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const resources = [];
    let p = start;
    while (p < end) {
      if (!SIGNATURES.has(ascii(bytes, p, 4))) {
        for (let i = p; i < end; i++) if (bytes[i] !== 0) return { resources, damaged: 'unexpected data between resources' };
        break;
      }
      if (resources.length >= MAX_RESOURCES) return { resources, damaged: 'too many resources' };
      if (p + 7 > end) return { resources, damaged: 'a cut-off resource' };
      const id = view.getUint16(p + 4);
      // A Pascal string padded to an even length.
      const sizeAt = p + 6 + ((bytes[p + 6] + 2) & ~1);
      if (sizeAt + 4 > end) return { resources, damaged: 'a cut-off resource' };
      const size = view.getUint32(sizeAt);
      const dataStart = sizeAt + 4;
      if (size > end - dataStart) return { resources, damaged: 'a resource longer than the data' };
      const dataEnd = dataStart + size;
      const next = Math.min(end, dataEnd + (size & 1));
      resources.push({ id, start: p, dataStart, dataEnd, end: next });
      p = next;
    }
    return { resources, damaged: null };
  }

  /**
   * The datasets of an IIM block: { datasets: [{ record, number, start,
   * dataStart, end }], damaged, skipped }. Extended (long) datasets are read
   * too; anything that doesn't fit is damage (a reason, or null).
   */
  function readDatasets(bytes) {
    const datasets = [];
    let p = 0;
    while (p < bytes.length) {
      if (bytes[p] !== 0x1c) {
        for (let i = p; i < bytes.length; i++) if (bytes[i] !== 0) return { datasets, damaged: 'unexpected data between fields', skipped: false };
        break;
      }
      if (datasets.length >= MAX_DATASETS) return { datasets, damaged: null, skipped: true };
      if (p + 5 > bytes.length) return { datasets, damaged: 'a cut-off field', skipped: false };
      let size = (bytes[p + 3] << 8) | bytes[p + 4];
      let dataStart = p + 5;
      if (size & 0x8000) {
        // An extended dataset: the low bits say how many bytes hold its length.
        const n = size & 0x7fff;
        if (n < 1 || n > 4 || p + 5 + n > bytes.length) return { datasets, damaged: 'an unreadable field length', skipped: false };
        size = 0;
        for (let i = 0; i < n; i++) size = size * 256 + bytes[p + 5 + i];
        dataStart += n;
      }
      if (size > bytes.length - dataStart) return { datasets, damaged: 'a field longer than the data', skipped: false };
      datasets.push({ record: bytes[p + 1], number: bytes[p + 2], start: p, dataStart, end: dataStart + size });
      p = dataStart + size;
    }
    return { datasets, damaged: null, skipped: false };
  }

  /** The fields shown, with their datasets. `many` fields may repeat. */
  const FIELDS = [
    { key: 'title', label: 'Title', id: '2:5' },
    { key: 'caption', label: 'Caption', id: '2:120' },
    { key: 'keywords', label: 'Keywords', id: '2:25', many: true },
    { key: 'creator', label: 'Creator', id: '2:80', many: true },
    { key: 'credit', label: 'Credit', id: '2:110' },
    { key: 'source', label: 'Source', id: '2:115' },
    { key: 'copyright', label: 'Copyright', id: '2:116' },
    { key: 'city', label: 'City', id: '2:90' },
    { key: 'region', label: 'Region', id: '2:95' },
    { key: 'country', label: 'Country', id: '2:101' },
    { key: 'location', label: 'Location', id: '2:92' },
    { key: 'dateCreated', label: 'Date created', id: '2:55' },
    { key: 'instructions', label: 'Instructions', id: '2:40' },
  ];

  /** Names of the datasets, for lists of what was removed. */
  const NAMES = {
    '1:70': 'Date Sent', '1:80': 'Time Sent', '1:90': 'Coded Character Set', '2:0': 'Record Version', '2:4': 'Object Attribute Reference',
    '2:5': 'Object Name (title)', '2:7': 'Edit Status', '2:10': 'Urgency', '2:12': 'Subject Reference', '2:15': 'Category',
    '2:20': 'Supplemental Categories', '2:22': 'Fixture Identifier', '2:25': 'Keywords', '2:26': 'Content Location Code',
    '2:27': 'Content Location Name', '2:30': 'Release Date', '2:35': 'Release Time', '2:37': 'Expiration Date', '2:38': 'Expiration Time',
    '2:40': 'Special Instructions', '2:55': 'Date Created', '2:60': 'Time Created', '2:62': 'Digital Creation Date',
    '2:63': 'Digital Creation Time', '2:65': 'Originating Program', '2:70': 'Program Version', '2:80': 'By-line (creator)',
    '2:85': 'By-line Title', '2:90': 'City', '2:92': 'Sub-location', '2:95': 'Province/State', '2:100': 'Country Code',
    '2:101': 'Country', '2:103': 'Original Transmission Reference', '2:105': 'Headline', '2:110': 'Credit', '2:115': 'Source',
    '2:116': 'Copyright Notice', '2:118': 'Contact', '2:120': 'Caption/Abstract', '2:121': 'Local Caption', '2:122': 'Writer/Editor',
  };

  const idOf = (d) => `${d.record}:${d.number}`;

  /** "ESC % G" in the character set field (1:90) means UTF-8. */
  function isUtf8(bytes, datasets) {
    const charset = datasets.find((d) => d.record === 1 && d.number === 90);
    if (!charset) return false;
    const v = bytes.subarray(charset.dataStart, charset.end);
    return v.length >= 3 && v[0] === 0x1b && v[1] === 0x25 && v[2] === 0x47;
  }

  /** "20240506" → "2024-05-06", "134510+0200" → "13:45:10 +02:00"; anything else as it is. */
  function formatDate(date, time) {
    const d = /^(\d{4})(\d{2})(\d{2})$/.exec(date || '');
    const t = /^(\d{2})(\d{2})(\d{2})([+-]\d{2})?(\d{2})?$/.exec(time || '');
    const day = d ? `${d[1]}-${d[2]}-${d[3]}` : date;
    const clock = t ? `${t[1]}:${t[2]}:${t[3]}${t[4] ? ` ${t[4]}:${t[5] || '00'}` : ''}` : time;
    return [day, clock].filter(Boolean).join(' ') || null;
  }

  /**
   * The common fields of an IIM block.
   * @returns {{ fields: object, charset: string, count: number, damaged: string|null, skipped: boolean }}
   *   fields: { title, caption, keywords: [], creator: [], …, dateCreated }, null where absent
   */
  function parseIptc(bytes) {
    const { datasets, damaged, skipped } = readDatasets(bytes);
    const decoder = isUtf8(bytes, datasets) ? utf8 : latin1;
    const text = (d) => truncate(cleanText(decoder.decode(bytes.subarray(d.dataStart, d.end))));
    const fields = {};
    for (const f of FIELDS) {
      const values = datasets.filter((d) => idOf(d) === f.id).map(text).filter(Boolean);
      fields[f.key] = f.many ? (values.length ? values : null) : values[0] || null;
    }
    const time = datasets.find((d) => idOf(d) === '2:60');
    if (fields.dateCreated || time) fields.dateCreated = formatDate(fields.dateCreated, time && text(time));
    return { fields, charset: decoder === utf8 ? 'UTF-8' : 'Latin-1', count: datasets.length, damaged, skipped };
  }

  /** The IIM block in Photoshop data (resource 0x0404), or null. */
  function iptcInResources(bytes, start = 0, end = bytes.length) {
    const found = readResources(bytes, start, end).resources.find((r) => r.id === PHOTOSHOP_IPTC);
    return found ? bytes.subarray(found.dataStart, found.dataEnd) : null;
  }

  const api = {
    MAX_RESOURCES, MAX_DATASETS, PHOTOSHOP_IPTC, PHOTOSHOP_DIGEST, FIELDS, NAMES, idOf, readResources, readDatasets, isUtf8,
    formatDate, parseIptc, iptcInResources,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekIptc})` });

  global.PixelPeekIptc = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
