/*!
 * PixelPeek – gif.js
 *
 * GIF block walk: screen descriptor, color tables, frames, delays, loop
 * count, comments and XMP.
 *
 * Pure: bytes in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekGif (also module.exports in Node).
 */
(function pixelPeekGif(global) {
  'use strict';

  const { decodeText, ascii, cleanText, addText } = global.PixelPeekBytes || require('../bytes.js');

  /* ================================================================== *
   * GIF
   * ================================================================== */

  // Matches PixelPeekMetadata.PAUSE_EVERY; metadata.js loads after the formats.
  const PAUSE_EVERY = 1024;

  async function parseGif(buffer, bytes, out) {
    const view = new DataView(buffer);
    const len = bytes.length;
    const version = ascii(bytes, 0, 6);
    out.width = view.getUint16(6, true);
    out.height = view.getUint16(8, true);
    const packed = bytes[10];
    const hasGct = !!(packed & 0x80);
    const colorRes = ((packed >> 4) & 7) + 1;
    const gctBits = (packed & 7) + 1;
    const gctSize = hasGct ? 2 ** gctBits : 0;

    let off = 13 + gctSize * 3;
    let frames = 0;
    let delay = 0;
    let pendingDelay = 0;
    let loop = null;
    let transparent = false;
    let interlaced = null;
    let localTables = 0;
    let complete = false;

    const skipSubBlocks = (p) => {
      while (p < len && bytes[p] !== 0) p += bytes[p] + 1;
      return p + 1;
    };

    /** The data of consecutive sub-blocks, so a character split between two stays whole. */
    const joinSubBlocks = (p) => {
      const joined = new Uint8Array(skipSubBlocks(p) - p);
      let size = 0;
      while (p < len && bytes[p] !== 0) {
        const block = bytes.subarray(p + 1, p + 1 + bytes[p]);
        joined.set(block, size);
        size += block.length;
        p += bytes[p] + 1;
      }
      return joined.subarray(0, size);
    };

    let steps = 0;
    while (off < len) {
      if (out.pause && ++steps % PAUSE_EVERY === 0) await out.pause();
      const b = bytes[off];
      if (b === 0x3b) { complete = true; break; }
      if (b === 0x21) {
        const label = bytes[off + 1];
        const p = off + 2;
        if (p + bytes[p] >= len || (label === 0xff && p + 16 > len)) {
          off = len; // the block's fixed part is cut off
          break;
        }
        if (label === 0xf9 && bytes[p] >= 4) {
          const flags = bytes[p + 1];
          pendingDelay = view.getUint16(p + 2, true);
          if (flags & 1) transparent = true;
        } else if (label === 0xff && bytes[p] === 11) {
          const id = ascii(bytes, p + 1, 11);
          const sub = p + 12;
          if ((id === 'NETSCAPE2.0' || id === 'ANIMEXTS1.0') && bytes[sub] >= 3 && bytes[sub + 1] === 1) {
            loop = view.getUint16(sub + 2, true);
          } else if (id === 'XMP DataXMP') {
            // XMP in GIF is stored as raw sub-blocks followed by a "magic trailer".
            const end = skipSubBlocks(sub);
            const raw = decodeText(bytes.subarray(sub, Math.max(sub, end - 258)));
            const close = raw.lastIndexOf('<?xpacket end');
            out.xmpString = out.xmpString || (close > 0 ? raw.slice(0, raw.indexOf('>', close) + 1) : raw);
          }
        } else if (label === 0xfe) {
          out.step('text');
          const text = cleanText(decodeText(joinSubBlocks(p)));
          if (text) addText(out, 'GIF comment', text);
        }
        off = skipSubBlocks(p);
      } else if (b === 0x2c) {
        if (off + 10 > len) {
          off = len;
          break;
        }
        frames++;
        delay += pendingDelay;
        pendingDelay = 0;
        const ip = bytes[off + 9];
        if (interlaced === null) interlaced = !!(ip & 0x40);
        const lct = ip & 0x80 ? 2 ** ((ip & 7) + 1) : 0;
        if (lct) localTables++;
        off = skipSubBlocks(off + 10 + lct * 3 + 1);
      } else {
        out.warnings.push('Unexpected data in the GIF block stream; frame count may be incomplete.');
        break;
      }
    }
    if (!complete && off >= len) out.warnings.push('The GIF trailer is missing; the file may be truncated.');

    out.colorModel = 'Indexed color';
    out.alpha = transparent;
    out.alphaDetail = transparent ? 'Yes (1-bit transparency index)' : 'No';
    out.bitsPerPixel = hasGct ? gctBits : null;
    out.colorDepth = hasGct ? `${gctBits}-bit indexed (${gctSize}-color palette)` : 'Indexed (local color tables only)';
    out.encoding.push(['Version', version]);
    out.encoding.push(['Compression', 'LZW']);
    out.encoding.push(['Global color table', hasGct ? `${gctSize} colors` : 'None']);
    out.encoding.push(['Color resolution', `${colorRes} bits per primary`]);
    if (localTables) out.encoding.push(['Local color tables', `${localTables} frame${localTables === 1 ? '' : 's'}`]);
    if (interlaced !== null) out.encoding.push(['Interlaced', interlaced ? 'Yes' : 'No']);
    out.encoding.push(['Frames', String(frames)]);
    if (frames > 1) {
      out.animation = {
        type: 'Animated GIF',
        frames,
        durationMs: delay * 10,
        loop: loop === null ? 'Plays once' : loop === 0 ? 'Infinite' : `${loop} repeat${loop === 1 ? '' : 's'}`,
      };
    }
  }

  const api = {
    parse: parseGif,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekGif})` });

  global.PixelPeekGif = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
