/*!
 * PixelPeek – reader.js
 *
 * Reads only the part of a file that the parsers need, in pieces with
 * Blob.slice, instead of loading the whole file at once:
 *   JPEG  everything before the image data (the metadata segments come first)
 *   PNG   every chunk header, and the data of the chunks the PNG parser reads
 *   WebP  every chunk header, the chunks the WebP parser reads, and the first
 *         bytes of each image bitstream
 *   other the first 4 KB when the format isn't supported (enough for its name)
 *   TIFF, HEIC, AVIF and GIF need the whole file: TIFF tags and HEIF items
 *   can point anywhere, and GIF frames can only be skipped by reading
 *   through them.
 *
 * For PNG and WebP the skipped data is left out of a rebuilt, smaller file
 * whose chunk lengths say what was kept. Each parser reads that file exactly
 * as it would read the whole one: same values, same warnings, same limits.
 *
 * Pure: no DOM; it only needs Blob. Global: PixelPeekReader (also module.exports in Node).
 */
(function pixelPeekReader(global) {
  'use strict';

  const { detectFormat } = global.PixelPeekMetadata || require('./metadata.js');
  const Png = global.PixelPeekPng || require('./formats/png.js');
  const Webp = global.PixelPeekWebp || require('./formats/webp.js');

  const HEAD_SIZE = 4096; // enough to name an unsupported format
  const PAUSE_EVERY = 1024; // chunks between offers to pause (see the pause option)
  const FIRST_READ = 256 * 1024;
  // Separate reads have a cost of their own, so data less than this far ahead is
  // read straight through instead of skipped. Each read is at most this big.
  const WINDOW = 1024 * 1024;

  class ReadCancelled extends Error {
    constructor() {
      super('Reading was cancelled.');
      this.name = 'ReadCancelled';
    }
  }

  /**
   * Random access to a Blob through one buffer of up to WINDOW bytes.
   * `has()` is synchronous, so walking many small chunks inside the buffer
   * costs no extra reads or waits.
   */
  function createSource(blob, { onProgress = null, isCancelled = null } = {}) {
    const size = blob.size;
    let start = 0;
    let bytes = new Uint8Array(0);
    let read = 0;
    const end = () => start + bytes.length;

    return {
      size,
      get bytesRead() {
        return read;
      },
      /** How many bytes from `pos` on are in the buffer. */
      available(pos) {
        return pos >= start && pos < end() ? end() - pos : 0;
      },
      /** True if [pos, pos + n) (cut at the end of the file) is in the buffer. */
      has(pos, n) {
        return pos >= start && Math.min(pos + n, size) <= end();
      },
      /** Read [pos, pos + n), and at least `ahead` bytes from there on. */
      async load(pos, n, ahead = WINDOW) {
        if (isCancelled && isCancelled()) throw new ReadCancelled();
        // Read on from the end of the buffer if the gap is small, else jump.
        const from = pos >= end() && pos - end() < WINDOW ? end() : pos;
        const to = Math.min(size, Math.max(pos + n, from + ahead));
        bytes = new Uint8Array(await blob.slice(from, to).arrayBuffer());
        start = from;
        read += to - from;
        if (onProgress) onProgress(read, size);
        return true;
      },
      /** A 32-bit number at `pos`; only valid after has() or load(). */
      u32(pos, littleEndian = false) {
        const i = pos - start;
        return littleEndian
          ? (bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) >>> 0
          : ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
      },
      /** [pos, pos + n), cut at the end of the file; only valid after has() or load(). */
      view(pos, n) {
        return bytes.subarray(pos - start, Math.min(pos + n, size) - start);
      },
    };
  }

  /** A byte buffer that grows as it is written, never beyond `limit` (a rebuilt file is no larger than the original). */
  function createWriter(capacity = 64 * 1024, limit = Infinity) {
    let buf = new Uint8Array(capacity);
    let view = new DataView(buf.buffer);
    let length = 0;
    const room = (n) => {
      if (length + n <= buf.length) return;
      const next = new Uint8Array(Math.max(Math.min(buf.length * 2, limit), length + n));
      next.set(buf.subarray(0, length));
      buf = next;
      view = new DataView(buf.buffer);
    };
    return {
      get length() {
        return length;
      },
      write(part) {
        room(part.length);
        buf.set(part, length);
        length += part.length;
      },
      zeros(n) {
        room(n);
        buf.fill(0, length, length + n);
        length += n;
      },
      u32(value, littleEndian = false) {
        room(4);
        view.setUint32(length, value, littleEndian);
        length += 4;
      },
      setUint32(at, value, littleEndian) {
        view.setUint32(at, value, littleEndian);
      },
      finish() {
        if (length === buf.length) return buf.buffer;
        // transfer() can shrink in place; copying tens of megabytes would hold up the page.
        return typeof buf.buffer.transfer === 'function' ? buf.buffer.transfer(length) : buf.slice(0, length).buffer;
      },
    };
  }

  /** Copy [from, to) of the source into the writer, reading as needed. */
  async function copyRange(src, out, from, to) {
    if (from === to) return;
    for (let pos = from; pos < to; ) {
      // Use what is already read before reading on.
      if (!src.available(pos)) await src.load(pos, Math.min(to - pos, WINDOW));
      const n = Math.min(to - pos, src.available(pos));
      out.write(src.view(pos, n));
      pos += n;
    }
  }

  /** A chunk type such as "IHDR" as the number the file stores it as. */
  const fourcc = (type) => [...type].reduce((n, c) => n * 256 + c.charCodeAt(0), 0);
  const codes = (types) => new Set([...types].map(fourcc));
  // Millions of chunks may need walking, so types are compared as numbers.
  const PNG_READ = codes(Png.READ_CHUNKS);
  const PNG_IEND = fourcc('IEND');
  const WEBP_READ = codes([...Webp.READ_CHUNKS].map((t) => [...t].reverse().join('')));
  const WEBP_BITSTREAM = codes([...Webp.BITSTREAM_CHUNKS].map((t) => [...t].reverse().join('')));

  /** Make [pos, pos + n) readable, reading only if it isn't in the buffer. */
  function need(src, pos, n) {
    return src.has(pos, n) || src.load(pos, n);
  }

  /** Bytes [pos, pos + n), reading only if they aren't in the buffer. */
  async function at(src, pos, n, ahead) {
    if (!src.has(pos, n)) await src.load(pos, n, ahead);
    return src.view(pos, n);
  }

  /**
   * JPEG: walk the markers the way parseJpeg does, up to where it stops (the
   * start of the image data, the end marker, damage or the end of the file).
   * It never reads further than 4 bytes past that point.
   */
  async function readJpeg(src) {
    let off = 2;
    while (off + 4 <= src.size) {
      const head = await at(src, off, 4);
      const marker = head[1];
      if (head[0] !== 0xff) break;
      if (marker === 0xff) { off += 1; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue; }
      if (marker === 0xd9 || marker === 0xda) break;
      const segLen = (head[2] << 8) | head[3];
      if (segLen < 2 || off + 2 + segLen > src.size) break;
      off += 2 + segLen;
    }
    const out = createWriter();
    // At least 12 bytes, which format detection needs; more than the parser reads changes nothing.
    await copyRange(src, out, 0, Math.min(src.size, Math.max(12, off + 4)));
    return out.finish();
  }

  /**
   * PNG: copy each chunk header; keep the data of the chunks parsePng reads,
   * and write the others with length 0. Stops after IEND like the parser.
   */
  async function readPng(src, pause) {
    const out = createWriter(64 * 1024, src.size + 16);
    let steps = 0;
    await copyRange(src, out, 0, 8);
    let off = 8;
    for (;;) {
      if (pause && ++steps % PAUSE_EVERY === 0) await pause();
      if (off + 12 > src.size) {
        // Too short for a chunk: the parser stops here too.
        await copyRange(src, out, off, src.size);
        break;
      }
      const ready = need(src, off, 8);
      if (ready !== true) await ready;
      const cLen = src.u32(off);
      const type = src.u32(off + 4);
      const d = off + 8;
      if (d + cLen + 4 > src.size) {
        // A chunk cut off by the end of the file: the parser only needs to see
        // that its length runs past the end, and needs 12 bytes to look at it.
        out.u32(cLen);
        out.u32(type);
        out.zeros(4);
        break;
      }
      if (PNG_READ.has(type)) {
        out.u32(cLen);
        out.u32(type);
        await copyRange(src, out, d, d + cLen + 4);
      } else {
        out.u32(0);
        out.u32(type);
        out.zeros(4);
      }
      if (type === PNG_IEND) break;
      off = d + cLen + 4;
    }
    return out.finish();
  }

  /**
   * WebP: copy each chunk header; keep the chunks parseWebp reads, the first
   * bytes of image bitstreams, and nothing of the rest. The RIFF size is
   * rewritten so that it is short of the new file exactly when it was short
   * of the real one, which the parser reports as truncation.
   */
  async function readWebp(src, pause) {
    const out = createWriter(64 * 1024, src.size + 16);
    let steps = 0;
    await copyRange(src, out, 0, 12);
    const riff = new DataView((await at(src, 4, 4)).slice().buffer).getUint32(0, true);
    let off = 12;
    for (;;) {
      if (pause && ++steps % PAUSE_EVERY === 0) await pause();
      if (off + 8 > src.size) {
        await copyRange(src, out, off, src.size);
        break;
      }
      const ready = need(src, off, 8);
      if (ready !== true) await ready;
      const type = src.u32(off, true);
      const size = src.u32(off + 4, true);
      const d = off + 8;
      if (d + size > src.size) {
        // The parser warns about this chunk and stops.
        out.u32(type, true);
        out.u32(size, true);
        break;
      }
      let keep = 0;
      if (WEBP_READ.has(type)) keep = size;
      else if (WEBP_BITSTREAM.has(type)) keep = Math.min(size, Webp.BITSTREAM_HEADER);
      out.u32(type, true);
      out.u32(keep, true);
      await copyRange(src, out, d, d + keep);
      if (keep & 1) {
        // Chunks are padded to an even length.
        if (d + keep < src.size) await copyRange(src, out, d + keep, d + keep + 1);
        else out.zeros(1);
      }
      off = d + size + (size & 1);
    }
    const excess = Math.max(0, riff + 8 - src.size);
    out.setUint32(4, Math.min(0xffffffff, out.length - 8 + excess), true);
    return out.finish();
  }

  /** The whole file, read in pieces so it can report progress and be cancelled. */
  async function readWhole(src) {
    const out = createWriter(src.size);
    await copyRange(src, out, 0, src.size);
    return out.finish();
  }

  /**
   * Read what analyze() needs from a Blob or File.
   * Options: onProgress(bytesRead, size); isCancelled(), checked before each
   * read; pause(), awaited every so often while millions of chunks are walked,
   * so the page can respond (as in analyze).
   * @returns {Promise<{ buffer: ArrayBuffer, bytesRead: number, method: string }>}
   */
  async function readForAnalysis(blob, options = {}) {
    const src = createSource(blob, options);
    const head = await at(src, 0, Math.min(src.size, FIRST_READ), FIRST_READ);
    const kind = detectFormat(head);
    let buffer;
    let method = 'part';
    if (kind === 'jpeg') buffer = await readJpeg(src);
    else if (kind === 'png') buffer = await readPng(src, options.pause);
    else if (kind === 'webp') buffer = await readWebp(src, options.pause);
    else if (!kind) {
      buffer = head.slice(0, HEAD_SIZE).buffer;
      method = 'head';
    } else {
      buffer = await readWhole(src);
      method = 'whole';
    }
    return { buffer, bytesRead: src.bytesRead, method };
  }

  const api = {
    HEAD_SIZE, FIRST_READ, WINDOW, ReadCancelled, createSource, readForAnalysis,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekReader})` });

  global.PixelPeekReader = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
