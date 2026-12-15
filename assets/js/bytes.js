/*!
 * PixelPeek – bytes.js
 *
 * Shared byte, text and number helpers, the text decoders, and a size-capped
 * zlib inflate.
 *
 * Pure: bytes in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekBytes (also module.exports in Node).
 */
(function pixelPeekBytes(global) {
  'use strict';

  /* ================================================================== *
   * Utilities
   * ================================================================== */

  const utf8 = new TextDecoder('utf-8');
  const latin1 = new TextDecoder('iso-8859-1');
  const strictUtf8 = new TextDecoder('utf-8', { fatal: true });
  const MAX_TEXT_LENGTH = 20000;
  const MAX_INFLATED_BYTES = 8 * 1024 * 1024; // one compressed block
  const MAX_INFLATED_TOTAL = 32 * 1024 * 1024; // all blocks of one file
  const MIN_INFLATE_COST = 16 * 1024; // so that countless tiny blocks use up the total too
  const MAX_TEXT_ENTRIES = 2000;
  const MAX_KEY_LENGTH = 200;
  const MAX_LAYOUT_ENTRIES = 500;

  function ascii(bytes, start, length) {
    let out = '';
    const end = Math.min(bytes.length, start + length);
    for (let i = start; i < end; i++) out += String.fromCharCode(bytes[i]);
    return out;
  }

  /**
   * Text whose encoding the file doesn't reliably state. Valid UTF-8 is
   * almost never anything else, so it is tried first; other bytes are read
   * as Latin-1, which never fails. A byte order mark means UTF-16.
   */
  function decodeText(bytes) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    try {
      return strictUtf8.decode(bytes);
    } catch (err) {
      return latin1.decode(bytes);
    }
  }

  /** Length of a string in UTF-8 bytes. */
  function utf8Length(s) {
    let n = s.length;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c > 0x7f) n += c > 0x7ff ? 2 : 1;
      if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) {
        i++; // a surrogate pair is 2 units and 4 bytes
      }
    }
    return n;
  }

  function cleanText(value) {
    return String(value)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .trim();
  }

  const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter() : null;
  const SEGMENT_WINDOW = 64;

  /** The last position up to `max` that doesn't split a character (an emoji can be many units long). */
  function cutPosition(value, max) {
    const isLow = (i) => value.charCodeAt(i) >= 0xdc00 && value.charCodeAt(i) < 0xe000;
    if (!segmenter) return isLow(max) ? max - 1 : max;
    let start = Math.max(0, max - SEGMENT_WINDOW);
    if (isLow(start)) start++;
    // Only a small window is segmented: whole texts can be megabytes long.
    const found = segmenter.segment(value.slice(start, max + SEGMENT_WINDOW)).containing(max - start);
    return found.index > 0 ? start + found.index : isLow(max) ? max - 1 : max;
  }

  function truncate(value, max = MAX_TEXT_LENGTH) {
    return value.length > max ? value.slice(0, cutPosition(value, max)) + '… [truncated]' : value;
  }

  function round(value, digits = 2) {
    const f = Math.pow(10, digits);
    return Math.round(value * f) / f;
  }

  function fmtNum(x) {
    if (!Number.isFinite(x)) return 'Undefined';
    if (Number.isInteger(x)) return String(x);
    // Six digits, but always the whole part and three decimals of large values.
    const wholeDigits = Math.max(1, Math.floor(Math.log10(Math.abs(x))) + 1);
    return String(Number(x.toPrecision(Math.min(100, Math.max(6, wholeDigits + 3)))));
  }

  /** Whole numbers with separators, the same in every browser language. */
  const fmtInt = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');

  function first(v) {
    return Array.isArray(v) || ArrayBuffer.isView(v) ? v[0] : v;
  }

  function num(v) {
    const n = first(v);
    return typeof n === 'number' && Number.isFinite(n) ? n : null;
  }

  function str(v) {
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function indexOfByte(bytes, value, start, end) {
    for (let i = start; i < end; i++) if (bytes[i] === value) return i;
    return -1;
  }

  function isPrintable(bytes) {
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (b === 0 && i === bytes.length - 1) continue;
      if (b < 0x20 || b > 0x7e) return false;
    }
    return true;
  }

  /** What one file may still inflate. Share one budget between all its blocks. */
  const inflateBudget = () => ({ left: MAX_INFLATED_TOTAL, exceeded: false });

  /**
   * zlib inflate via the browser's native DecompressionStream, capped per
   * block and, through `budget`, per file. Null when it can't be decoded.
   */
  async function inflate(data, budget = inflateBudget()) {
    if (typeof DecompressionStream === 'undefined') return null;
    if (budget.left <= 0) {
      budget.exceeded = true;
      return null;
    }
    const limit = Math.min(MAX_INFLATED_BYTES, budget.left);
    let total = 0;
    try {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
      const reader = stream.getReader();
      const chunks = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > limit) {
          if (limit < MAX_INFLATED_BYTES) budget.exceeded = true;
          await reader.cancel();
          return null;
        }
        chunks.push(value);
      }
      const out = new Uint8Array(total);
      let o = 0;
      for (const c of chunks) {
        out.set(c, o);
        o += c.length;
      }
      return out;
    } catch (err) {
      return null;
    } finally {
      budget.left -= Math.max(total, MIN_INFLATE_COST);
    }
  }

  /** Add an embedded text to the result, capped in length and number. */
  function addText(out, key, value) {
    if (out.text.length >= MAX_TEXT_ENTRIES) out.textSkipped = true;
    else out.text.push({ key: truncate(key, MAX_KEY_LENGTH), value: truncate(value) });
  }

  /** Note a chunk for the "Chunk layout" row: repeats are counted, the list is capped. */
  function noteChunk(layout, type) {
    const last = layout[layout.length - 1];
    if (last && last.type === type) last.count++;
    else if (layout.length < MAX_LAYOUT_ENTRIES) layout.push({ type, count: 1 });
    else layout.more = true;
  }

  const chunkLayout = (layout) =>
    layout.map((c) => (c.count > 1 ? `${c.type} ×${c.count}` : c.type)).join(', ') + (layout.more ? ', … (more chunks)' : '');

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  /** CRC-32 (as in PNG and ZIP), continuing from `crc` when given. */
  function crc32(bytes, crc = 0) {
    let c = (crc ^ 0xffffffff) >>> 0;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  const api = {
    utf8, latin1, crc32, MAX_TEXT_LENGTH, MAX_INFLATED_BYTES, MAX_INFLATED_TOTAL, MAX_TEXT_ENTRIES, MAX_KEY_LENGTH,
    MAX_LAYOUT_ENTRIES, ascii, decodeText, utf8Length, cleanText, truncate, round, fmtNum, fmtInt, first, num,
    str, pad2, indexOfByte, isPrintable, inflateBudget, inflate, addText, noteChunk, chunkLayout,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekBytes})` });

  global.PixelPeekBytes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
