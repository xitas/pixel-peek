/*!
 * PixelPeek – clean/jpeg.js
 *
 * Removes metadata from a JPEG without re-compressing it: segments are
 * dropped or rewritten, and the image data is copied byte for byte.
 *   APP1  EXIF (rewritten with the kept tags) and XMP (rewritten or dropped)
 *   APP2  the color profile, and the multi-picture index with its images
 *   APP13 Photoshop data: IPTC fields one by one, the thumbnail, and the
 *         IPTC digest once the IPTC changes; damaged data is removed whole
 *   COM   comments; and unknown APP segments, and data after the end
 * Markers between progressive scans are handled too. Anything unclear
 * (a broken segment, no end marker) makes it refuse.
 *
 * Pure. Global: PixelPeekCleanJpeg (also module.exports in Node).
 */
(function pixelPeekCleanJpeg(global) {
  'use strict';

  const { ascii, decodeText } = global.PixelPeekBytes || require('../bytes.js');
  const { readMpf } = global.PixelPeekJpeg || require('../formats/jpeg.js');
  const { appSegment } = global.PixelPeekHidden || require('../hidden.js');
  const CE = global.PixelPeekCleanExif || require('./exif.js');
  const CX = global.PixelPeekCleanXmp || require('./xmp.js');
  const CI = global.PixelPeekCleanIptc || require('./iptc.js');

  const { CleanRefused } = CE;
  const refuse = (why) => {
    throw new CleanRefused(`This JPEG is unclear (${why}), so it was left as it is.`);
  };
  const XMP_ID = 'http://ns.adobe.com/xap/1.0/\0';
  const XMP_EXTENSION_ID = 'http://ns.adobe.com/xmp/extension/\0';
  // Options whose details can also sit in XMP, IPTC and EXIF.
  const PERSONAL = ['location', 'camera', 'dates', 'owner', 'software', 'text', 'thumbnails'];
  const EXIF_OPTIONS = [...PERSONAL, 'orientation', 'colorProfile'];

  const segment = (marker, payload) => {
    if (payload.length + 2 > 0xffff) refuse('a segment would be too long');
    const out = new Uint8Array(4 + payload.length);
    out.set([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255]);
    out.set(payload, 4);
    return out;
  };
  const concat = (...parts) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  };
  const latin1Bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  const utf8Bytes = (s) => new TextEncoder().encode(s);

  /** Where the image data that starts at `p` ends: the next marker that isn't stuffing or a restart. */
  function entropyEnd(bytes, p) {
    for (;;) {
      const ff = bytes.indexOf(0xff, p);
      if (ff < 0 || ff + 1 >= bytes.length) refuse('the image data has no end');
      const next = bytes[ff + 1];
      if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) p = ff + 2;
      else if (next === 0xff) p = ff + 1;
      else return ff;
    }
  }

  /**
   * Clean a whole JPEG file.
   * @param {Uint8Array} bytes
   * @param {object} options as in clean/clean.js
   * @returns {{ bytes: Uint8Array, removed: string[] }}
   */
  function cleanJpeg(bytes, options) {
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) refuse('no start marker');
    const personal = PERSONAL.some((o) => options[o]);
    const parts = [Uint8Array.of(0xff, 0xd8)];
    let written = 2;
    const removed = [];
    const write = (part) => {
      parts.push(part);
      written += part.length;
    };
    let seenExif = false;
    let mpf = null; // { index, headerAt (in the output) } when the index is kept
    let images = null; // the multi-picture images, in the original file
    let pos = 2;
    let end = -1;

    while (pos < bytes.length) {
      if (bytes[pos] !== 0xff) refuse('data where a marker should be');
      const marker = bytes[pos + 1];
      if (marker === 0xff) { pos += 1; continue; } // fill bytes are left out
      if (marker === 0xd9) {
        write(Uint8Array.of(0xff, 0xd9));
        end = pos + 2;
        break;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) refuse('a marker out of place');
      if (pos + 4 > bytes.length) refuse('a cut-off segment');
      const segLen = (bytes[pos + 2] << 8) | bytes[pos + 3];
      const segEnd = pos + 2 + segLen;
      if (segLen < 2 || segEnd > bytes.length) refuse('a segment longer than the file');
      const seg = bytes.subarray(pos, segEnd);
      const data = bytes.subarray(pos + 4, segEnd);
      const id = ascii(data, 0, 40);
      let keep = true;
      let replacement = null;
      let what = null;

      if (marker === 0xda) {
        // A scan: its header, then image data up to the next marker, copied exactly.
        const scanEnd = entropyEnd(bytes, segEnd);
        write(bytes.subarray(pos, scanEnd));
        pos = scanEnd;
        continue;
      } else if (marker === 0xfe) {
        keep = !options.text;
        what = 'JPEG comment';
      } else if (marker === 0xe1 && id.startsWith('Exif\0\0')) {
        if (seenExif) {
          keep = !EXIF_OPTIONS.some((o) => options[o]);
          what = 'a second EXIF block';
        } else {
          seenExif = true;
          const result = CE.cleanExifBlock(data.subarray(6), options);
          if (result.removed.length) {
            removed.push(...result.removed.map((t) => `EXIF: ${t}`));
            if (result.bytes) replacement = segment(0xe1, concat(latin1Bytes('Exif\0\0'), result.bytes));
            else keep = false;
          }
        }
      } else if (marker === 0xe1 && id.startsWith(XMP_ID)) {
        if (options.xmp) {
          keep = false;
          what = 'XMP packet';
        } else if (personal) {
          const xml = decodeText(data.subarray(XMP_ID.length));
          const result = CX.removeProperties(xml, options);
          if (result.removed.length) {
            removed.push(...result.removed.map((p) => `XMP: ${p}`));
            replacement = segment(0xe1, concat(latin1Bytes(XMP_ID), utf8Bytes(result.xml)));
          }
        }
      } else if (marker === 0xe1 && id.startsWith(XMP_EXTENSION_ID)) {
        // Extended XMP (often a depth map) can't be edited in parts.
        keep = !(options.xmp || personal);
        what = 'extended XMP';
      } else if (marker === 0xe2 && id.startsWith('ICC_PROFILE\0')) {
        keep = !options.colorProfile;
        what = 'color profile';
      } else if (marker === 0xe2 && id.startsWith('MPF\0')) {
        try {
          images = readMpf(bytes.buffer.slice(bytes.byteOffset + pos + 8, bytes.byteOffset + segEnd), 0, segLen - 6);
        } catch (err) {
          refuse('an unreadable multi-picture index');
        }
        if (!images) refuse('an unreadable multi-picture index');
        // readMpf counted from the copied index; make offsets count from the file.
        images = images.map((m, i) => (i === 0 ? m : { ...m, offset: m.offset + pos + 8 }));
        keep = !options.thumbnails;
        what = 'multi-picture index';
        if (keep) mpf = { headerAt: written + 8, index: seg.slice(8) };
      } else if (marker === 0xe2 && id.startsWith('FPXR\0')) {
        keep = !options.thumbnails;
        what = 'Flashpix data';
      } else if (marker === 0xed && id.startsWith('Photoshop 3.0\0')) {
        const result = CI.cleanPhotoshop(data.subarray(14), options);
        if (result.damaged) {
          // Damaged data can't be edited safely: it goes whole, or stays as it is.
          keep = !(personal || options.xmp);
          what = 'Photoshop data, removed whole as it is damaged';
        } else if (result.removed.length) {
          removed.push(...result.removed);
          if (result.bytes) replacement = segment(0xed, concat(data.subarray(0, 14), result.bytes));
          else {
            keep = false;
            what = 'Photoshop data, now empty';
          }
        }
      } else if (marker === 0xe0 && id.startsWith('JFXX\0')) {
        keep = !options.thumbnails;
        what = 'JFIF thumbnail';
      } else if (marker >= 0xe0 && marker <= 0xef && !appSegment(marker, id).known) {
        keep = !options.unknown;
        what = appSegment(marker, id).name;
      }

      if (!keep) removed.push(`${what} (${seg.length} bytes)`);
      else write(replacement || seg);
      pos = segEnd;
    }
    if (end < 0) refuse('no end marker');

    // Images the multi-picture index places after the main one.
    let imagesEnd = end;
    const extra = (images || []).slice(1);
    if (extra.length) {
      for (const m of extra) {
        if (m.offset < end || m.offset + m.size > bytes.length) refuse('a multi-picture image outside the file');
        imagesEnd = Math.max(imagesEnd, m.offset + m.size);
      }
      if (options.thumbnails) removed.push(`${extra.length} extra image${extra.length === 1 ? '' : 's'} (${imagesEnd - end} bytes)`);
      else {
        const primaryEnd = written;
        write(bytes.subarray(end, imagesEnd));
        // The index counts from its own position: fix every offset and the main image's size.
        const view = new DataView(mpf.index.buffer, mpf.index.byteOffset, mpf.index.byteLength);
        const { ifds, le } = CE.readStructure(mpf.index);
        const entries = ifds[0].entries.find((e) => e.tag === 0xb002);
        if (!entries || entries.valueAt === null) refuse('an unreadable multi-picture index');
        images.forEach((m, i) => {
          const at = entries.valueAt + i * 16;
          if (i === 0) view.setUint32(at + 4, primaryEnd, le);
          else view.setUint32(at + 8, primaryEnd + (m.offset - end) - mpf.headerAt, le);
        });
        const found = parts.findIndex((p) => p.length >= 8 + mpf.index.length && ascii(p, 4, 4) === 'MPF\0');
        parts[found] = concat(parts[found].subarray(0, 8), mpf.index);
      }
    }
    if (imagesEnd < bytes.length) {
      if (options.trailing) removed.push(`data after the end of the image (${bytes.length - imagesEnd} bytes)`);
      else write(bytes.subarray(imagesEnd));
    }
    return { bytes: concat(...parts), removed };
  }

  const api = {
    PERSONAL, EXIF_OPTIONS, entropyEnd, cleanJpeg,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekCleanJpeg})` });

  global.PixelPeekCleanJpeg = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
