/*!
 * PixelPeek – tiff.js
 *
 * TIFF/IFD structure reader, used by TIFF files and by the EXIF blocks in
 * JPEG, PNG and WebP. Every count, offset and loop is bounded: see the
 * MAX_* limits and the visited-offset set.
 *
 * Pure: bytes in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekTiff (also module.exports in Node).
 */
(function pixelPeekTiff(global) {
  'use strict';

  const { decodeText, ascii, cleanText, num, fmtInt } = global.PixelPeekBytes || require('./bytes.js');

  /* ================================================================== *
   * TIFF / EXIF structure reader
   * ================================================================== */

  const TYPE_SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];
  const COPYRIGHT_TAG = 0x8298;
  // Embedded thumbnails are small; anything larger is left out, not copied.
  const MAX_THUMBNAIL_BYTES = 256 * 1024;
  const MAX_IFD_ENTRIES = 1024;
  const MAX_ARRAY_VALUES = 4096;
  const MAX_DIRECTORIES = 512;
  // Entries of a sound file never overlap, so their values add up to less than
  // the file. Damaged or hostile files can point many entries at the same bytes;
  // twice the file size plus some slack stops them from multiplying memory.
  const VALUE_BUDGET_FACTOR = 2;
  const VALUE_BUDGET_SLACK = 64 * 1024;
  // Blocks that other readers parse (IPTC-NAA, Photoshop resources): kept as bytes, whatever
  // their declared type. Writers often call them LONG.
  const RAW_TAGS = new Set([0x83bb, 0x8649]);

  function getTag(ifd, tag) {
    const entry = ifd && ifd.tags.get(tag);
    return entry ? entry.value : undefined;
  }

  /**
   * Parse a TIFF structure (used by TIFF files and by EXIF blocks in
   * JPEG, PNG and WebP). `start`/`length` delimit the TIFF header region.
   */
  function parseTiff(buffer, start, length) {
    const view = new DataView(buffer, start, length);
    const len = view.byteLength;
    if (len < 8) throw new Error('TIFF header is too short');
    const order = view.getUint16(0, false);
    const le = order === 0x4949 ? true : order === 0x4d4d ? false : null;
    if (le === null) throw new Error('invalid TIFF byte order');
    if (view.getUint16(2, le) !== 42) throw new Error('invalid TIFF identifier');

    const u16 = (o) => view.getUint16(o, le);
    const u32 = (o) => view.getUint32(o, le);
    const visited = new Set();
    const warnings = [];
    let budget = len * VALUE_BUDGET_FACTOR + VALUE_BUDGET_SLACK;

    function readValue(type, count, off, tag) {
      const abs = start + off;
      if (type === 2) {
        const raw = new Uint8Array(buffer, abs, count);
        const text = (from) => {
          const end = raw.indexOf(0, from);
          return { end, value: cleanText(decodeText(raw.subarray(from, end < 0 ? count : end))) };
        };
        const { end, value } = text(0);
        // Copyright holds two texts: the photographer's and, after a NUL, the editor's.
        const editor = tag === COPYRIGHT_TAG && end >= 0 ? text(end + 1).value : '';
        return editor ? `${value}\0${editor}` : value;
      }
      if (type === 1 || type === 7) {
        if (count === 1 && type === 1) return view.getUint8(off);
        return new Uint8Array(buffer.slice(abs, abs + count));
      }
      if (count > MAX_ARRAY_VALUES) return { omitted: true, count };
      const size = TYPE_SIZES[type];
      const values = [];
      for (let i = 0; i < count; i++) {
        const p = off + i * size;
        switch (type) {
          case 3: values.push(u16(p)); break;
          case 4:
          case 13: values.push(u32(p)); break;
          case 5: {
            const d = u32(p + 4);
            values.push(d === 0 ? NaN : u32(p) / d);
            break;
          }
          case 6: values.push(view.getInt8(p)); break;
          case 8: values.push(view.getInt16(p, le)); break;
          case 9: values.push(view.getInt32(p, le)); break;
          case 10: {
            const d = view.getInt32(p + 4, le);
            values.push(d === 0 ? NaN : view.getInt32(p, le) / d);
            break;
          }
          case 11: values.push(view.getFloat32(p, le)); break;
          case 12: values.push(view.getFloat64(p, le)); break;
          default: break;
        }
      }
      return count === 1 ? values[0] : values;
    }

    const isReadable = (offset) => offset >= 8 && offset + 2 <= len && !visited.has(offset);

    function nextOf(offset) {
      const nextPos = offset + 2 + u16(offset) * 12;
      return nextPos + 4 <= len ? u32(nextPos) : 0;
    }

    function readIfd(offset) {
      if (!isReadable(offset)) return null;
      visited.add(offset);
      const count = u16(offset);
      const tags = new Map();
      const limit = Math.min(count, MAX_IFD_ENTRIES);
      // Entries that are declared but lie past the end of the data don't count as skipped.
      const present = Math.min(count, Math.floor((len - offset - 2) / 12));
      if (present > limit) warnings.push(`Only the first ${fmtInt(limit)} of ${fmtInt(present)} tags in a directory were read.`);
      for (let i = 0; i < limit; i++) {
        const entry = offset + 2 + i * 12;
        if (entry + 12 > len) break;
        const tag = u16(entry);
        const type = u16(entry + 2);
        const n = u32(entry + 4);
        const size = TYPE_SIZES[type];
        if (!size || !n) continue;
        const total = size * n;
        if (total > len) continue;
        const valueOffset = total <= 4 ? entry + 8 : u32(entry + 8);
        if (valueOffset + total > len) continue;
        if (total > budget) {
          warnings.push('Some tags were skipped because many of them point at the same data.');
          budget = 0;
          break;
        }
        budget -= total;
        try {
          const value = RAW_TAGS.has(tag)
            ? new Uint8Array(buffer.slice(start + valueOffset, start + valueOffset + total))
            : readValue(type, n, valueOffset, tag);
          const tagEntry = { type, count: n, value };
          // EXIF writes "infinity" as a fraction with this numerator.
          if (type === 5 && n === 1 && u32(valueOffset) === 0xffffffff) tagEntry.infinite = true;
          tags.set(tag, tagEntry);
        } catch (err) {
          /* skip unreadable entry */
        }
      }
      return { tags, next: nextOf(offset) };
    }

    const ifd0 = readIfd(u32(4));
    if (!ifd0) throw new Error('could not read the primary image directory');
    const pointer = (ifd, tag) => {
      const v = num(getTag(ifd, tag));
      return v && v > 0 ? v : 0;
    };
    const exif = readIfd(pointer(ifd0, 0x8769));
    const gps = readIfd(pointer(ifd0, 0x8825));
    const ifd1 = readIfd(ifd0.next);

    let directoryCount = 1;
    let next = ifd1 ? ifd1.next : 0;
    if (ifd1) directoryCount++;
    // Further directories (pages) are only counted; their tags are never shown.
    while (isReadable(next) && directoryCount < MAX_DIRECTORIES) {
      visited.add(next);
      directoryCount++;
      next = nextOf(next);
    }

    // IFD1 of an EXIF block describes its thumbnail: a JPEG at JPEGInterchangeFormat (0x0201).
    let thumbnail = null;
    const thumbAt = ifd1 ? num(getTag(ifd1, 0x0201)) : null;
    const thumbLength = ifd1 ? num(getTag(ifd1, 0x0202)) : null;
    if (thumbAt > 0 && thumbLength > 0 && thumbLength <= MAX_THUMBNAIL_BYTES && thumbAt + thumbLength <= len) {
      thumbnail = { offset: thumbAt, bytes: new Uint8Array(buffer.slice(start + thumbAt, start + thumbAt + thumbLength)) };
    }

    return { littleEndian: le, ifd0, exif, gps, ifd1, thumbnail, directoryCount, hasMoreDirectories: isReadable(next), warnings };
  }

  /** Parse an EXIF block (with or without the "Exif\0\0" prefix) into out.tiff; failures become warnings. */
  function tiffFromBytes(data, out, label) {
    let start = 0;
    if (ascii(data, 0, 6) === 'Exif\0\0') start = 6;
    try {
      const copy = data.slice(start);
      out.tiff = parseTiff(copy.buffer, 0, copy.byteLength);
    } catch (err) {
      out.warnings.push(`${label} is present but could not be read (${err.message}).`);
    }
  }

  const api = {
    TYPE_SIZES, RAW_TAGS, MAX_THUMBNAIL_BYTES, MAX_IFD_ENTRIES, MAX_ARRAY_VALUES, MAX_DIRECTORIES, VALUE_BUDGET_FACTOR, VALUE_BUDGET_SLACK, getTag, parseTiff, tiffFromBytes,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekTiff})` });

  global.PixelPeekTiff = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
