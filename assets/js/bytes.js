/*!
 * PixelPeek – bytes.js
 *
 * Shared byte, text and number helpers, the text decoders, and a size-capped
 * zlib inflate.
 *
 * Pure: bytes in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekBytes (also module.exports in Node).
 */
(function (global) {
  'use strict';

  /* ================================================================== *
   * Utilities
   * ================================================================== */

  const utf8 = new TextDecoder('utf-8');
  const latin1 = new TextDecoder('iso-8859-1');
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

  function cleanText(value) {
    return String(value)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .trim();
  }

  function truncate(value, max = MAX_TEXT_LENGTH) {
    return value.length > max ? value.slice(0, max) + '… [truncated]' : value;
  }

  function round(value, digits = 2) {
    const f = Math.pow(10, digits);
    return Math.round(value * f) / f;
  }

  function fmtNum(x) {
    if (!Number.isFinite(x)) return 'Undefined';
    if (Number.isInteger(x)) return String(x);
    return String(Number(x.toPrecision(6)));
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

  const api = {
    utf8, latin1, MAX_TEXT_LENGTH, MAX_INFLATED_BYTES, MAX_INFLATED_TOTAL, MAX_TEXT_ENTRIES, MAX_KEY_LENGTH,
    MAX_LAYOUT_ENTRIES, ascii, cleanText, truncate, round, fmtNum, fmtInt, first, num,
    str, pad2, indexOfByte, isPrintable, inflateBudget, inflate, addText, noteChunk, chunkLayout,
  };

  global.PixelPeekBytes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
