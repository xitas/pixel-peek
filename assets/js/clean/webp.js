/*!
 * PixelPeek – clean/webp.js
 *
 * Removes metadata from a WebP without re-compressing it: the EXIF and XMP
 * chunks are rewritten or dropped (and the color profile when asked), the
 * VP8X flags are set to match, and the RIFF size is fixed. Image data
 * (VP8, VP8L, ALPH and every animation frame) is copied as is.
 *
 * Pure. Global: PixelPeekCleanWebp (also module.exports in Node).
 */
(function pixelPeekCleanWebp(global) {
  'use strict';

  const { ascii, decodeText } = global.PixelPeekBytes || require('../bytes.js');
  const { WEBP_KNOWN } = global.PixelPeekHidden || require('../hidden.js');
  const CE = global.PixelPeekCleanExif || require('./exif.js');
  const CX = global.PixelPeekCleanXmp || require('./xmp.js');
  const { PERSONAL } = global.PixelPeekCleanJpeg || require('./jpeg.js');

  const { CleanRefused } = CE;
  const refuse = (why) => {
    throw new CleanRefused(`This WebP is unclear (${why}), so it was left as it is.`);
  };
  const FLAGS = { ICCP: 0x20, EXIF: 0x08, 'XMP ': 0x04 };

  function chunk(type, data) {
    const out = new Uint8Array(8 + data.length + (data.length & 1));
    out.set(Uint8Array.from(type, (c) => c.charCodeAt(0)));
    new DataView(out.buffer).setUint32(4, data.length, true);
    out.set(data, 8);
    return out;
  }

  /**
   * Clean a whole WebP file.
   * @returns {{ bytes: Uint8Array, removed: string[] }}
   */
  function cleanWebp(bytes, options) {
    if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') refuse('no RIFF header');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const riffEnd = 8 + view.getUint32(4, true);
    if (riffEnd > bytes.length) refuse('the file is shorter than its header says');
    const personal = PERSONAL.some((o) => options[o]);
    const parts = [];
    const removed = [];
    let vp8x = -1;
    let off = 12;

    while (off < riffEnd) {
      if (off + 8 > riffEnd) refuse('a cut-off chunk');
      const type = ascii(bytes, off, 4);
      const size = view.getUint32(off + 4, true);
      const end = off + 8 + size + (size & 1);
      if (off + 8 + size > riffEnd) refuse(`a "${type.trim()}" chunk longer than the file`);
      const whole = bytes.subarray(off, Math.min(end, riffEnd));
      const data = bytes.subarray(off + 8, off + 8 + size);
      let keep = true;
      let replacement = null;
      let what = `${type.trim()} chunk`;

      if (type === 'VP8X') {
        if (size < 10) refuse('a short VP8X chunk');
        vp8x = parts.length;
      } else if (type === 'ICCP') {
        keep = !options.colorProfile;
        what = 'color profile';
      } else if (type === 'EXIF') {
        const prefix = ascii(data, 0, 6) === 'Exif\0\0' ? 6 : 0;
        const result = CE.cleanExifBlock(data.subarray(prefix), options);
        if (result.removed.length) {
          removed.push(...result.removed.map((t) => `EXIF: ${t}`));
          what = null;
          if (result.bytes) {
            const block = new Uint8Array(prefix + result.bytes.length);
            block.set(data.subarray(0, prefix));
            block.set(result.bytes, prefix);
            replacement = chunk('EXIF', block);
          } else keep = false;
        }
      } else if (type === 'XMP ') {
        if (options.xmp) {
          keep = false;
          what = 'XMP packet';
        } else if (personal) {
          const result = CX.removeProperties(decodeText(data), options);
          if (result.removed.length) {
            removed.push(...result.removed.map((p) => `XMP: ${p}`));
            replacement = chunk('XMP ', new TextEncoder().encode(result.xml));
          }
        }
      } else if (!WEBP_KNOWN.has(type)) {
        keep = !options.unknown;
      }

      if (!keep) {
        if (what) removed.push(`${what} (${whole.length} bytes)`);
      } else parts.push(replacement || whole);
      off = end;
    }

    // The VP8X flags say which of these chunks are there.
    if (vp8x >= 0) {
      const head = Uint8Array.from(parts[vp8x]);
      for (const [type, bit] of Object.entries(FLAGS)) {
        const present = parts.some((p) => ascii(p, 0, 4) === type);
        head[8] = present ? head[8] | bit : head[8] & ~bit;
      }
      parts[vp8x] = head;
    }
    const body = parts.reduce((n, p) => n + p.length, 0);
    const trailing = bytes.length - riffEnd;
    const out = new Uint8Array(12 + body + (trailing > 0 && !options.trailing ? trailing : 0));
    out.set(bytes.subarray(0, 12));
    new DataView(out.buffer).setUint32(4, 4 + body, true);
    let o = 12;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    if (trailing > 0) {
      if (options.trailing) removed.push(`data after the end of the image (${trailing} bytes)`);
      else out.set(bytes.subarray(riffEnd), o);
    }
    return { bytes: out, removed };
  }

  const api = {
    FLAGS, cleanWebp,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekCleanWebp})` });

  global.PixelPeekCleanWebp = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
