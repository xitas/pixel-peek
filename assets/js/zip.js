/*!
 * PixelPeek – zip.js
 *
 * A small ZIP writer. Files are stored, not compressed: images are already
 * compressed, so deflating them would cost time and save nothing. Names are
 * UTF-8 (general purpose flag bit 11). Each file is kept as a Blob once
 * added, so a browser can keep large batches out of memory.
 *   const zip = createZip(); zip.add(name, bytes, date); const blob = zip.finish();
 *
 * Pure (needs only Blob). Global: PixelPeekZip (also module.exports in Node).
 */
(function pixelPeekZip(global) {
  'use strict';

  const { crc32 } = global.PixelPeekBytes || require('./bytes.js');

  // Without ZIP64, sizes, offsets and the number of files have these limits.
  const MAX_ENTRIES = 0xffff;
  const MAX_OFFSET = 0xffffffff;
  const MAX_NAME_BYTES = 0xffff;
  const UTF8_FLAG = 0x0800;

  class ZipError extends Error {
    constructor(message) {
      super(message);
      this.name = 'ZipError';
    }
  }

  /** MS-DOS time and date, which ZIP uses (local time, 2-second steps, 1980–2107). */
  function dosDateTime(date) {
    const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date(1980, 0, 1);
    const year = Math.min(2107, Math.max(1980, d.getFullYear()));
    return {
      time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
      date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    };
  }

  /** A name safe to unpack: no folders, no leading dots, no control characters. */
  function safeName(name) {
    const clean = String(name || '')
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/^[.\s]+/, '')
      .trim();
    return clean || 'file';
  }

  function header(size) {
    const bytes = new Uint8Array(size);
    return { bytes, view: new DataView(bytes.buffer) };
  }

  function createZip() {
    const parts = [];
    const central = [];
    const names = new Set();
    let offset = 0;

    return {
      get count() {
        return central.length;
      },
      get size() {
        return offset;
      },
      /**
       * Add a file. Names are made safe, and unique within the archive.
       * @param {string} name
       * @param {Uint8Array} data
       * @param {Date} [date]
       * @returns {string} the name used
       */
      add(name, data, date = new Date()) {
        if (central.length >= MAX_ENTRIES) throw new ZipError('too many files for one archive');
        let unique = safeName(name);
        if (names.has(unique.toLowerCase())) {
          const m = /^(.*?)(\.[^.]*)?$/.exec(unique);
          for (let n = 2; names.has(unique.toLowerCase()); n++) unique = `${m[1]} (${n})${m[2] || ''}`;
        }
        names.add(unique.toLowerCase());
        const nameBytes = new TextEncoder().encode(unique);
        if (nameBytes.length > MAX_NAME_BYTES) throw new ZipError('a file name is too long');
        const crc = crc32(data);
        const { time, date: day } = dosDateTime(date);
        if (offset + 30 + nameBytes.length + data.length > MAX_OFFSET) throw new ZipError('the archive would be larger than 4 GB');

        const local = header(30 + nameBytes.length);
        local.view.setUint32(0, 0x04034b50, true);
        local.view.setUint16(4, 20, true); // version needed: 2.0
        local.view.setUint16(6, UTF8_FLAG, true);
        local.view.setUint16(8, 0, true); // stored
        local.view.setUint16(10, time, true);
        local.view.setUint16(12, day, true);
        local.view.setUint32(14, crc, true);
        local.view.setUint32(18, data.length, true);
        local.view.setUint32(22, data.length, true);
        local.view.setUint16(26, nameBytes.length, true);
        local.view.setUint16(28, 0, true);
        local.bytes.set(nameBytes, 30);

        const entry = header(46 + nameBytes.length);
        entry.view.setUint32(0, 0x02014b50, true);
        entry.view.setUint16(4, 20, true); // made by: 2.0
        entry.view.setUint16(6, 20, true);
        entry.view.setUint16(8, UTF8_FLAG, true);
        entry.view.setUint16(10, 0, true);
        entry.view.setUint16(12, time, true);
        entry.view.setUint16(14, day, true);
        entry.view.setUint32(16, crc, true);
        entry.view.setUint32(20, data.length, true);
        entry.view.setUint32(24, data.length, true);
        entry.view.setUint16(28, nameBytes.length, true);
        entry.view.setUint32(42, offset, true);
        entry.bytes.set(nameBytes, 46);

        parts.push(local.bytes, new Blob([data]));
        central.push(entry.bytes);
        offset += local.bytes.length + data.length;
        return unique;
      },
      /** The archive, as a Blob. */
      finish() {
        const centralSize = central.reduce((n, c) => n + c.length, 0);
        if (offset + centralSize > MAX_OFFSET) throw new ZipError('the archive would be larger than 4 GB');
        const end = header(22);
        end.view.setUint32(0, 0x06054b50, true);
        end.view.setUint16(8, central.length, true);
        end.view.setUint16(10, central.length, true);
        end.view.setUint32(12, centralSize, true);
        end.view.setUint32(16, offset, true);
        return new Blob([...parts, ...central, end.bytes], { type: 'application/zip' });
      },
    };
  }

  const api = { MAX_ENTRIES, MAX_OFFSET, ZipError, dosDateTime, safeName, createZip };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekZip})` });

  global.PixelPeekZip = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
