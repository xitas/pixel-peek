/*!
 * PixelPeek – clean/gif.js
 *
 * Removes metadata from a GIF without re-encoding it: comment extensions,
 * the XMP extension (rewritten or dropped), the ICC profile extension when
 * asked, and unknown application extensions. Every frame, its timing and
 * the loop count are copied as is.
 *
 * Pure. Global: PixelPeekCleanGif (also module.exports in Node).
 */
(function pixelPeekCleanGif(global) {
  'use strict';

  const { ascii, decodeText } = global.PixelPeekBytes || require('../bytes.js');
  const CE = global.PixelPeekCleanExif || require('./exif.js');
  const CX = global.PixelPeekCleanXmp || require('./xmp.js');
  const { PERSONAL } = global.PixelPeekCleanJpeg || require('./jpeg.js');

  const { CleanRefused } = CE;
  const refuse = (why) => {
    throw new CleanRefused(`This GIF is unclear (${why}), so it was left as it is.`);
  };
  const KEPT_APPS = new Set(['NETSCAPE2.0', 'ANIMEXTS1.0']);

  /** XMP's "magic trailer": lets decoders that skip sub-blocks step over the raw packet. */
  const MAGIC_TRAILER = Uint8Array.from({ length: 258 }, (_, i) => (i === 0 ? 1 : i === 257 ? 0 : 256 - i));

  /**
   * Clean a whole GIF file.
   * @returns {{ bytes: Uint8Array, removed: string[] }}
   */
  function cleanGif(bytes, options) {
    const sig = ascii(bytes, 0, 6);
    if ((sig !== 'GIF87a' && sig !== 'GIF89a') || bytes.length < 13) refuse('no GIF header');
    const personal = PERSONAL.some((o) => options[o]);
    const table = bytes[10] & 0x80 ? 3 << ((bytes[10] & 7) + 1) : 0;
    if (13 + table > bytes.length) refuse('a cut-off color table');
    const parts = [bytes.subarray(0, 13 + table)];
    const removed = [];
    let off = 13 + table;
    let ended = false;

    // The end of the sub-blocks that start at p.
    const subBlocksEnd = (p) => {
      while (p < bytes.length && bytes[p] !== 0) p += bytes[p] + 1;
      if (p >= bytes.length) refuse('cut-off data blocks');
      return p + 1;
    };

    while (off < bytes.length) {
      const b = bytes[off];
      if (b === 0x3b) {
        parts.push(bytes.subarray(off, off + 1));
        off += 1;
        ended = true;
        break;
      }
      if (b === 0x2c) {
        if (off + 10 > bytes.length) refuse('a cut-off frame');
        const local = bytes[off + 9] & 0x80 ? 3 << ((bytes[off + 9] & 7) + 1) : 0;
        const end = subBlocksEnd(off + 10 + local + 1);
        parts.push(bytes.subarray(off, end));
        off = end;
        continue;
      }
      if (b !== 0x21 || off + 2 > bytes.length) refuse('data where a block should be');
      const label = bytes[off + 1];
      const end = subBlocksEnd(off + 2);
      const whole = bytes.subarray(off, end);
      let keep = true;
      let replacement = null;
      let what = null;
      if (label === 0xfe) {
        keep = !options.text;
        what = 'GIF comment';
      } else if (label === 0xff && bytes[off + 2] === 11) {
        const app = ascii(bytes, off + 3, 11);
        if (app === 'XMP DataXMP') {
          what = 'XMP packet';
          if (options.xmp) keep = false;
          else if (personal) {
            // The packet is raw bytes up to the magic trailer, not sub-blocks.
            const packet = bytes.subarray(off + 14, Math.max(off + 14, end - MAGIC_TRAILER.length));
            const result = CX.removeProperties(decodeText(packet), options);
            if (result.removed.length) {
              removed.push(...result.removed.map((p) => `XMP: ${p}`));
              const xml = new TextEncoder().encode(result.xml);
              if (xml.includes(0)) refuse('XMP with a NUL byte');
              replacement = new Uint8Array(14 + xml.length + MAGIC_TRAILER.length);
              replacement.set(bytes.subarray(off, off + 14));
              replacement.set(xml, 14);
              replacement.set(MAGIC_TRAILER, 14 + xml.length);
            }
          }
        } else if (app.startsWith('ICCRGBG1')) {
          keep = !options.colorProfile;
          what = 'color profile';
        } else if (!KEPT_APPS.has(app)) {
          keep = !options.unknown;
          what = `application extension "${app.replace(/[^\x20-\x7e]/g, '')}"`;
        }
      } else if (![0xf9, 0x01, 0xff].includes(label)) {
        keep = !options.unknown;
        what = `extension 0x${label.toString(16)}`;
      }
      if (!keep) removed.push(`${what} (${whole.length} bytes)`);
      else parts.push(replacement || whole);
      off = end;
    }
    if (!ended) refuse('no trailer');
    if (off < bytes.length) {
      if (options.trailing) removed.push(`data after the end of the image (${bytes.length - off} bytes)`);
      else parts.push(bytes.subarray(off));
    }
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return { bytes: out, removed };
  }

  const api = {
    MAGIC_TRAILER, cleanGif,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekCleanGif})` });

  global.PixelPeekCleanGif = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
