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
  const MAX_INFLATED_BYTES = 8 * 1024 * 1024;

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

  /** zlib inflate via the browser's native DecompressionStream (size-capped). */
  async function inflate(data) {
    if (typeof DecompressionStream === 'undefined') return null;
    try {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
      const reader = stream.getReader();
      const chunks = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > MAX_INFLATED_BYTES) {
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
    }
  }

  const api = {
    utf8, latin1, MAX_TEXT_LENGTH, MAX_INFLATED_BYTES, ascii, cleanText, truncate, round, fmtNum, fmtInt, first, num,
    str, pad2, indexOfByte, isPrintable, inflate,
  };

  global.PixelPeekBytes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
