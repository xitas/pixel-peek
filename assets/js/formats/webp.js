/*!
 * PixelPeek – webp.js
 *
 * WebP RIFF chunk walk: VP8, VP8L and VP8X headers, alpha, animation,
 * ICC, EXIF and XMP.
 *
 * Pure: bytes in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekWebp (also module.exports in Node).
 */
(function pixelPeekWebp(global) {
  'use strict';

  const { decodeText, ascii, noteChunk, chunkLayout } = global.PixelPeekBytes || require('../bytes.js');
  const { tiffFromBytes } = global.PixelPeekTiff || require('../tiff.js');
  const { parseIcc } = global.PixelPeekIcc || require('../icc.js');

  /* ================================================================== *
   * WebP
   * ================================================================== */

  // The chunks whose data parseWebp reads in full, and the image bitstreams of
  // which it reads only a header. reader.js keeps these and drops the rest.
  const READ_CHUNKS = new Set(['VP8X', 'ICCP', 'EXIF', 'XMP ', 'ANIM', 'ANMF']);
  const BITSTREAM_CHUNKS = new Set(['VP8 ', 'VP8L']);
  const BITSTREAM_HEADER = 16;

  // Matches PixelPeekMetadata.PAUSE_EVERY; metadata.js loads after the formats.
  const PAUSE_EVERY = 1024;

  async function parseWebp(buffer, bytes, out) {
    const view = new DataView(buffer);
    const len = bytes.length;
    const chunks = [];
    let off = 12;
    let vp8x = null;
    let codec = null;
    let alphaChunk = false;
    let lossless = { alpha: false };
    let frames = 0;
    let duration = 0;
    let loop = null;
    let truncated = false;

    const readCodec = (p, type, size) => {
      if (type === 'VP8 ' && size >= 10 && bytes[p + 3] === 0x9d && bytes[p + 4] === 0x01 && bytes[p + 5] === 0x2a) {
        return { codec: 'VP8', width: view.getUint16(p + 6, true) & 0x3fff, height: view.getUint16(p + 8, true) & 0x3fff };
      }
      if (type === 'VP8L' && size >= 5 && bytes[p] === 0x2f) {
        const bits = view.getUint32(p + 1, true);
        return { codec: 'VP8L', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, alpha: !!((bits >>> 28) & 1) };
      }
      return null;
    };

    let steps = 0;
    while (off + 8 <= len) {
      if (out.pause && ++steps % PAUSE_EVERY === 0) await out.pause();
      const type = ascii(bytes, off, 4);
      const size = view.getUint32(off + 4, true);
      const d = off + 8;
      if (d + size > len) {
        out.warnings.push(`The WebP file appears truncated inside the "${type.trim()}" chunk.`);
        truncated = true;
        break;
      }
      noteChunk(chunks, type.trim());

      if (type === 'VP8X' && size >= 10) {
        const f = bytes[d];
        vp8x = {
          icc: !!(f & 0x20), alpha: !!(f & 0x10), exif: !!(f & 0x08), xmp: !!(f & 0x04), animation: !!(f & 0x02),
          width: 1 + (bytes[d + 4] | (bytes[d + 5] << 8) | (bytes[d + 6] << 16)),
          height: 1 + (bytes[d + 7] | (bytes[d + 8] << 8) | (bytes[d + 9] << 16)),
        };
      } else if ((type === 'VP8 ' || type === 'VP8L') && !codec) {
        codec = readCodec(d, type, size);
      } else if (type === 'ALPH') {
        alphaChunk = true;
      } else if (type === 'ICCP') {
        out.step('icc');
        out.icc = parseIcc(bytes.slice(d, d + size)) || { description: null };
      } else if (type === 'EXIF') {
        if (!out.tiff) tiffFromBytes(bytes.subarray(d, d + size), out, 'The EXIF chunk');
      } else if (type === 'XMP ') {
        out.xmpString = out.xmpString || decodeText(bytes.subarray(d, d + size));
      } else if (type === 'ANIM' && size >= 6) {
        loop = view.getUint16(d + 4, true);
      } else if (type === 'ANMF' && size >= 16) {
        frames++;
        duration += bytes[d + 12] | (bytes[d + 13] << 8) | (bytes[d + 14] << 16);
        if (!codec && size >= 24) {
          const inner = ascii(bytes, d + 16, 4);
          if (inner === 'ALPH') alphaChunk = true;
          // Look for the first frame's image bitstream inside the frame.
          let q = d + 16;
          while (q + 8 <= d + size) {
            const t = ascii(bytes, q, 4);
            const s = view.getUint32(q + 4, true);
            if (t === 'ALPH') alphaChunk = true;
            if (t === 'VP8 ' || t === 'VP8L') {
              codec = readCodec(q + 8, t, s);
              break;
            }
            q += 8 + s + (s & 1);
          }
        }
      }
      off = d + size + (size & 1);
    }

    if (!truncated && 8 + view.getUint32(4, true) > len) out.warnings.push('The WebP file is shorter than its header says; it may be truncated.');

    if (codec && codec.codec === 'VP8L') lossless = { alpha: codec.alpha };
    out.width = vp8x ? vp8x.width : codec ? codec.width : null;
    out.height = vp8x ? vp8x.height : codec ? codec.height : null;
    if (!out.width) throw new Error('no image bitstream header found');

    const isLossless = codec && codec.codec === 'VP8L';
    const hasAlpha = (vp8x && vp8x.alpha) || alphaChunk || lossless.alpha;
    out.alpha = !!hasAlpha;
    out.alphaDetail = hasAlpha ? 'Yes' : 'No';
    out.colorModel = isLossless ? 'ARGB' : 'YUV 4:2:0 (decoded as RGB)';
    out.bitsPerPixel = hasAlpha ? 32 : 24;
    out.colorDepth = hasAlpha ? '32-bit (8 bits × 4 channels, RGBA)' : '24-bit (8 bits × 3 channels)';
    out.encoding.push(['Container', vp8x ? 'Extended (VP8X)' : 'Simple']);
    let compression = 'Unknown';
    if (codec) compression = isLossless ? 'Lossless (VP8L)' : alphaChunk ? 'Lossy (VP8) with alpha (ALPH)' : 'Lossy (VP8)';
    out.encoding.push(['Compression', compression + (frames > 1 ? ' – first frame' : '')]);
    out.encoding.push(['Chunk layout', chunkLayout(chunks)]);
    if (vp8x && vp8x.animation) {
      out.animation = {
        type: 'Animated WebP',
        frames,
        durationMs: duration,
        loop: loop === null ? 'Unknown' : loop === 0 ? 'Infinite' : `${loop} time${loop === 1 ? '' : 's'}`,
      };
    }
  }

  const api = {
    parse: parseWebp, READ_CHUNKS, BITSTREAM_CHUNKS, BITSTREAM_HEADER,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekWebp})` });

  global.PixelPeekWebp = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
