/*!
 * PixelPeek – hidden.js
 *
 * Looks through the whole file for data that metadata viewers usually miss:
 *   - data after the end of the image (after JPEG's end marker and any
 *     multi-picture images, PNG's IEND, the end of WebP's RIFF data, GIF's
 *     trailer or the last HEIF box), with its size and its type, told by its first bytes only:
 *     it is never opened or run
 *   - segments and chunks the app doesn't recognize, with their sizes
 * The first result comes from the parts reader.js reads; this needs the whole
 * file, so it runs afterwards, in the worker.
 *
 * Pure: no DOM; it only needs Blob. Global: PixelPeekHidden (also module.exports in Node).
 */
(function pixelPeekHidden(global) {
  'use strict';

  const { ascii } = global.PixelPeekBytes || require('./bytes.js');
  const { detectFormat } = global.PixelPeekMetadata || require('./metadata.js');
  const { createSource } = global.PixelPeekReader || require('./reader.js');
  const Jpeg = global.PixelPeekJpeg || require('./formats/jpeg.js');

  const MAX_UNKNOWN_KINDS = 50;
  const MAX_STEPS = 10000000; // segments, chunks or blocks: far more than any real file
  const SNIFF_BYTES = 512;

  // Everything the PNG, WebP and GIF formats define, read or not.
  const PNG_KNOWN = new Set([
    'IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'cICP', 'mDCV', 'cLLI', 'iTXt', 'tEXt', 'zTXt',
    'bKGD', 'hIST', 'pHYs', 'sPLT', 'eXIf', 'tIME', 'acTL', 'fcTL', 'fdAT', 'oFFs', 'pCAL', 'sCAL', 'sTER', 'gIFg', 'gIFx', 'gIFt', 'fRAc', 'dSIG',
  ]);
  const WEBP_KNOWN = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP', 'EXIF', 'XMP ']);
  const GIF_APPS = new Set(['NETSCAPE2.0', 'ANIMEXTS1.0', 'XMP DataXMP', 'ICCRGBG1012']);
  // Top-level boxes of HEIF files (and the image sequences in them).
  const HEIF_KNOWN = new Set(['ftyp', 'meta', 'mdat', 'moov', 'free', 'skip', 'wide', 'pdin', 'styp', 'sidx', 'ssix', 'moof', 'mfra', 'prft', 'emsg', 'meco', 'etyp', 'otyp']);

  /** What data is, from its first bytes. */
  function sniff(bytes) {
    const text = ascii(bytes, 0, 16);
    if (text.startsWith('PK\x03\x04') || text.startsWith('PK\x05\x06')) return 'ZIP archive';
    if (text.startsWith('%PDF')) return 'PDF document';
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'JPEG image';
    if (text.startsWith('\x89PNG')) return 'PNG image';
    if (text.startsWith('GIF8')) return 'GIF image';
    if (text.startsWith('RIFF')) return text.slice(8, 12) === 'WEBP' ? 'WebP image' : 'RIFF data';
    if (text.slice(4, 8) === 'ftyp') return 'Video or HEIF data (MP4 family)';
    if (text.startsWith('7z\xbc\xaf')) return '7-Zip archive';
    if (text.startsWith('Rar!')) return 'RAR archive';
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) return 'gzip data';
    if (bytes.every((b) => b === 0)) return 'zero bytes (padding)';
    let printable = 0;
    for (const b of bytes) if (b === 9 || b === 10 || b === 13 || (b >= 0x20 && b !== 0x7f)) printable++;
    return printable >= bytes.length * 0.95 ? 'text' : 'unknown data';
  }

  /** Unknown segments and chunks, counted by name. */
  function unknownList() {
    const byName = new Map();
    return {
      add(name, size) {
        const entry = byName.get(name);
        if (entry) {
          entry.count++;
          entry.size += size;
        } else if (byName.size < MAX_UNKNOWN_KINDS) {
          byName.set(name, { name, count: 1, size });
        }
      },
      list: () => [...byName.values()],
    };
  }

  async function bytesAt(src, pos, n) {
    if (!src.has(pos, n)) await src.load(pos, n);
    return src.view(pos, n);
  }

  /** A JPEG APP segment's name and whether the app knows it. */
  function appSegment(marker, id) {
    const n = marker - 0xe0;
    const known =
      (n === 0 && (id.startsWith('JFIF\0') || id.startsWith('JFXX\0'))) ||
      (n === 1 && (id.startsWith('Exif\0') || id.startsWith('http://ns.adobe.com/xap/1.0/\0') || id.startsWith('http://ns.adobe.com/xmp/extension/\0'))) ||
      (n === 2 && (id.startsWith('ICC_PROFILE\0') || id.startsWith('MPF\0') || id.startsWith('FPXR\0'))) ||
      (n === 13 && id.startsWith('Photoshop 3.0\0')) ||
      (n === 14 && id.startsWith('Adobe'));
    const label = id.split('\0')[0].replace(/[^\x20-\x7e]/g, '').slice(0, 24);
    return { known, name: label ? `APP${n} (${label})` : `APP${n}` };
  }

  /**
   * JPEG: walk the markers, through the image data of every scan, to the end
   * marker of the main image; then past any multi-picture images.
   */
  async function scanJpeg(src, unknown) {
    let off = 2;
    let mpf = null;
    for (let steps = 0; steps < MAX_STEPS; steps++) {
      if (off + 2 > src.size) return { end: null };
      const head = await bytesAt(src, off, 4);
      if (head[0] !== 0xff) return { end: null };
      const marker = head[1];
      if (marker === 0xff) { off += 1; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue; }
      if (marker === 0xd9) {
        off += 2;
        break;
      }
      if (off + 4 > src.size) return { end: null };
      const segLen = (head[2] << 8) | head[3];
      if (segLen < 2 || off + 2 + segLen > src.size) return { end: null };
      if (marker >= 0xe0 && marker <= 0xef) {
        const id = ascii(await bytesAt(src, off + 4, Math.min(40, segLen - 2)), 0, 40);
        const app = appSegment(marker, id);
        if (!app.known) unknown.add(app.name, segLen + 2);
        if (marker === 0xe2 && id.startsWith('MPF\0') && !mpf) {
          const seg = (await bytesAt(src, off, segLen + 2)).slice();
          try {
            mpf = Jpeg.readMpf(seg.buffer, 8, segLen - 6);
            // readMpf counts offsets from the start of the copied segment; make them count from the file's.
            if (mpf) mpf = mpf.map((m, i) => (i === 0 ? m : { ...m, offset: m.offset + off }));
          } catch (err) {
            mpf = null;
          }
        }
      } else if (marker === 0xc8 || (marker >= 0xf0 && marker <= 0xfd)) {
        unknown.add(`Marker 0x${marker.toString(16).toUpperCase()}`, segLen + 2);
      }
      off += 2 + segLen;
      if (marker === 0xda) {
        // Image data: skip to the next marker that isn't byte stuffing (FF 00) or a restart (FF D0-D7).
        for (;;) {
          if (!src.available(off)) {
            if (off >= src.size) return { end: null };
            await src.load(off, 1);
          }
          const chunk = src.view(off, src.available(off));
          const ff = chunk.indexOf(0xff);
          if (ff < 0 || ff + 1 >= chunk.length) {
            off += ff < 0 ? chunk.length : ff; // a marker may straddle two reads
            if (ff >= 0 && off + 1 >= src.size) return { end: null };
            if (ff >= 0) await src.load(off, 2);
            continue;
          }
          const next = chunk[ff + 1];
          if (next === 0x00 || next === 0xff || (next >= 0xd0 && next <= 0xd7)) {
            off += ff + (next === 0xff ? 1 : 2);
            continue;
          }
          off += ff;
          break;
        }
      }
    }
    let end = off;
    for (const image of (mpf || []).slice(1)) {
      // Images the index places past the main one belong to the file.
      if (image.offset >= end && image.offset + image.size <= src.size) end = Math.max(end, image.offset + image.size);
    }
    return { end };
  }

  /** PNG: chunk by chunk to IEND. */
  async function scanPng(src, unknown) {
    let off = 8;
    for (let steps = 0; steps < MAX_STEPS; steps++) {
      if (off + 12 > src.size) return { end: null };
      const head = await bytesAt(src, off, 8);
      const length = ((head[0] << 24) | (head[1] << 16) | (head[2] << 8) | head[3]) >>> 0;
      const type = ascii(head, 4, 4);
      if (off + 12 + length > src.size) return { end: null };
      if (!PNG_KNOWN.has(type)) unknown.add(`${type} chunk`, length + 12);
      off += 12 + length;
      if (type === 'IEND') return { end: off };
    }
    return { end: null };
  }

  /** WebP: the RIFF size says where the file ends; the chunks inside are listed. */
  async function scanWebp(src, unknown) {
    const head = await bytesAt(src, 0, 12);
    const end = 8 + (((head[4] | (head[5] << 8) | (head[6] << 16) | (head[7] << 24)) >>> 0) + (head[4] & 1));
    if (end > src.size) return { end: null };
    let off = 12;
    for (let steps = 0; steps < MAX_STEPS && off + 8 <= end; steps++) {
      const chunk = await bytesAt(src, off, 8);
      const size = (chunk[4] | (chunk[5] << 8) | (chunk[6] << 16) | (chunk[7] << 24)) >>> 0;
      const type = ascii(chunk, 0, 4);
      if (!WEBP_KNOWN.has(type)) unknown.add(`${type.trim() || '(unnamed)'} chunk`, size + 8);
      off += 8 + size + (size & 1);
    }
    return { end };
  }

  /** GIF: block by block to the trailer (0x3B). */
  async function scanGif(src, unknown) {
    const screen = await bytesAt(src, 0, 13);
    let off = 13 + (screen[10] & 0x80 ? 3 << ((screen[10] & 7) + 1) : 0);
    const skipBlocks = async (p) => {
      for (let steps = 0; steps < MAX_STEPS; steps++) {
        if (p >= src.size) return null;
        const n = (await bytesAt(src, p, 1))[0];
        if (n === 0) return p + 1;
        p += n + 1;
      }
      return null;
    };
    for (let steps = 0; steps < MAX_STEPS; steps++) {
      if (off >= src.size) return { end: null };
      const b = (await bytesAt(src, off, 1))[0];
      if (b === 0x3b) return { end: off + 1 };
      if (b === 0x21) {
        if (off + 3 > src.size) return { end: null };
        const head = await bytesAt(src, off, 14);
        const label = head[1];
        if (label === 0xff && head[2] === 11) {
          const app = ascii(head, 3, 11);
          const next = await skipBlocks(off + 14);
          if (next === null) return { end: null };
          if (!GIF_APPS.has(app)) unknown.add(`Application extension (${app.replace(/[^\x20-\x7e]/g, '')})`, next - off);
          off = next;
          continue;
        }
        const next = await skipBlocks(off + 2);
        if (next === null) return { end: null };
        if (![0xf9, 0xfe, 0x01, 0xff].includes(label)) unknown.add(`Extension 0x${label.toString(16).toUpperCase()}`, next - off);
        off = next;
      } else if (b === 0x2c) {
        if (off + 10 > src.size) return { end: null };
        const desc = await bytesAt(src, off, 10);
        const table = desc[9] & 0x80 ? 3 << ((desc[9] & 7) + 1) : 0;
        const next = await skipBlocks(off + 10 + table + 1);
        if (next === null) return { end: null };
        off = next;
      } else {
        return { end: null };
      }
    }
    return { end: null };
  }

  /**
   * HEIC and AVIF: box by box. What doesn't start like a box (a size and a
   * printable type) is data after the end; a box past the end of the file is damage.
   */
  async function scanHeif(src, unknown) {
    let off = 0;
    for (let steps = 0; steps < MAX_STEPS; steps++) {
      if (off + 8 > src.size) return { end: off };
      const head = await bytesAt(src, off, 16);
      const type = ascii(head, 4, 4);
      if (!/^[\x20-\x7e]{4}$/.test(type)) return { end: off };
      let size = ((head[0] << 24) | (head[1] << 16) | (head[2] << 8) | head[3]) >>> 0;
      if (size === 1) {
        if (head.length < 16) return { end: null };
        size = (((head[8] << 24) | (head[9] << 16) | (head[10] << 8) | head[11]) >>> 0) * 2 ** 32 + (((head[12] << 24) | (head[13] << 16) | (head[14] << 8) | head[15]) >>> 0);
      } else if (size === 0) {
        size = src.size - off;
      }
      if (size < 8 || off + size > src.size) return { end: null };
      if (!HEIF_KNOWN.has(type)) unknown.add(`${type.replace(/[^\x21-\x7e]/g, ' ').trim() || '(unnamed)'} box`, size);
      off += size;
    }
    return { end: null };
  }

  const SCANNERS = { jpeg: scanJpeg, png: scanPng, webp: scanWebp, gif: scanGif, heic: scanHeif, avif: scanHeif };

  /**
   * Look through a whole Blob or File.
   * @returns {Promise<{ end: number|null, trailing: { offset, size, type }|null, unknown: { name, count, size }[] }>}
   *   `end` is where the image data ends, or null where that can't be said
   *   (a TIFF, an unsupported or damaged file).
   */
  async function scanHidden(blob, options = {}) {
    const src = createSource(blob, options);
    const head = await bytesAt(src, 0, Math.min(src.size, 16));
    const scan = SCANNERS[detectFormat(head)];
    const unknown = unknownList();
    const { end } = scan ? await scan(src, unknown) : { end: null };
    let trailing = null;
    if (end !== null && end < src.size) {
      trailing = { offset: end, size: src.size - end, type: sniff(await bytesAt(src, end, Math.min(SNIFF_BYTES, src.size - end))) };
    }
    return { end, trailing, unknown: unknown.list() };
  }

  const api = {
    PNG_KNOWN, WEBP_KNOWN, GIF_APPS, HEIF_KNOWN, sniff, appSegment, scanHidden,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekHidden})` });

  global.PixelPeekHidden = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
