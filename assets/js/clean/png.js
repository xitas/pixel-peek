/*!
 * PixelPeek – clean/png.js
 *
 * Removes metadata from a PNG without re-compressing it: chunks are dropped
 * or rewritten, image data (IDAT, and fdAT for animation) is copied as is.
 *   eXIf          rewritten with the kept tags
 *   tEXt zTXt iTXt by what their keyword holds (author, dates, software, text),
 *                 XMP rewritten (as uncompressed iTXt) or dropped, raw IPTC
 *                 profiles cleaned field by field (rewritten as tEXt)
 *   tIME          with the dates
 *   iCCP sRGB gAMA cHRM cICP mDCV cLLI only when the color profile is removed
 * Every chunk's checksum is checked first: a damaged file is refused.
 *
 * Pure. Global: PixelPeekCleanPng (also module.exports in Node).
 */
(function pixelPeekCleanPng(global) {
  'use strict';

  const { ascii, decodeText, latin1, inflate, inflateBudget } = global.PixelPeekBytes || require('../bytes.js');
  const { PNG_KNOWN } = global.PixelPeekHidden || require('../hidden.js');
  const CE = global.PixelPeekCleanExif || require('./exif.js');
  const CX = global.PixelPeekCleanXmp || require('./xmp.js');
  const { PERSONAL, EXIF_OPTIONS } = global.PixelPeekCleanJpeg || require('./jpeg.js');
  const { decodeRawProfile } = global.PixelPeekPng || require('../formats/png.js');
  const CI = global.PixelPeekCleanIptc || require('./iptc.js');

  const { CleanRefused } = CE;
  const refuse = (why) => {
    throw new CleanRefused(`This PNG is unclear (${why}), so it was left as it is.`);
  };
  const COLOR = new Set(['iCCP', 'sRGB', 'gAMA', 'cHRM', 'cICP', 'mDCV', 'cLLI']);
  const TEXT = new Set(['tEXt', 'zTXt', 'iTXt']);

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  /** A chunk with its length and checksum. */
  function chunk(type, data) {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(Uint8Array.from(type, (c) => c.charCodeAt(0)), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  }

  /** Which option removes a text chunk with this keyword. */
  function textOption(keyword) {
    if (/^(author|copyright|creator|artist|owner|disclaimer)$/i.test(keyword)) return 'owner';
    if (/^(creation time|date|datetime|modify date)$/i.test(keyword)) return 'dates';
    if (/^(software)$/i.test(keyword)) return 'software';
    if (/^(source|camera|make|model)$/i.test(keyword)) return 'camera';
    return 'text';
  }

  /** An ImageMagick-style raw profile text: "\n<type>\n<size>\n<hex, 72 digits a line>\n". */
  function encodeRawProfile(type, data) {
    let hex = '';
    for (let i = 0; i < data.length; i++) hex += (i && i % 36 === 0 ? '\n' : '') + data[i].toString(16).padStart(2, '0');
    return `\n${type}\n${String(data.length).padStart(8)}\n${hex}\n`;
  }

  /** The text of a tEXt, zTXt or iTXt chunk after its keyword, or null if it can't be read. */
  async function chunkText(type, body, budget) {
    if (type === 'tEXt') return body;
    if (type === 'zTXt') return inflate(body.subarray(1), budget);
    const compressed = body[0] === 1;
    const lang = body.indexOf(0, 2);
    const translated = lang < 0 ? -1 : body.indexOf(0, lang + 1);
    if (translated < 0) return null;
    return compressed ? inflate(body.subarray(translated + 1), budget) : body.subarray(translated + 1);
  }

  /**
   * Clean a whole PNG file.
   * @returns {Promise<{ bytes: Uint8Array, removed: string[] }>}
   */
  async function cleanPng(bytes, options) {
    if (ascii(bytes, 0, 8) !== '\x89PNG\r\n\x1a\n') refuse('no PNG signature');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const personal = PERSONAL.some((o) => options[o]);
    const budget = inflateBudget();
    const parts = [bytes.subarray(0, 8)];
    const removed = [];
    let off = 8;
    let ended = false;

    while (off < bytes.length) {
      if (off + 12 > bytes.length) refuse('a cut-off chunk');
      const length = view.getUint32(off);
      const type = ascii(bytes, off + 4, 4);
      const end = off + 12 + length;
      if (end > bytes.length) refuse(`a "${type}" chunk longer than the file`);
      if (view.getUint32(end - 4) !== crc32(bytes.subarray(off + 4, end - 4))) refuse(`a damaged "${type}" chunk`);
      const whole = bytes.subarray(off, end);
      const data = bytes.subarray(off + 8, end - 4);
      let keep = true;
      let replacement = null;
      let what = `${type} chunk`;

      if (COLOR.has(type)) {
        keep = !options.colorProfile;
      } else if (type === 'tIME') {
        keep = !options.dates;
        what = 'last modified time (tIME)';
      } else if (type === 'eXIf') {
        const result = CE.cleanExifBlock(data, options);
        if (result.removed.length) {
          removed.push(...result.removed.map((t) => `EXIF: ${t}`));
          if (result.bytes) replacement = chunk('eXIf', result.bytes);
          else keep = false;
          what = null;
        }
      } else if (TEXT.has(type)) {
        const nul = data.indexOf(0);
        if (nul < 1) refuse(`a "${type}" chunk without a keyword`);
        const keyword = latin1.decode(data.subarray(0, nul));
        what = `${type} "${keyword}"`;
        if (keyword === 'XML:com.adobe.xmp') {
          if (options.xmp) keep = false;
          else if (personal) {
            let body = data.subarray(nul + 1);
            if (type === 'iTXt') {
              const compressed = body[0] === 1;
              const lang = body.indexOf(0, 2);
              const translated = lang < 0 ? -1 : body.indexOf(0, lang + 1);
              if (translated < 0) refuse('an unreadable XMP chunk');
              body = body.subarray(translated + 1);
              if (compressed) {
                body = await inflate(body, budget);
                if (!body) refuse('XMP that could not be decompressed');
              }
            } else if (type === 'zTXt') {
              body = await inflate(body.subarray(1), budget);
              if (!body) refuse('XMP that could not be decompressed');
            }
            const result = CX.removeProperties(decodeText(body), options);
            if (result.removed.length) {
              removed.push(...result.removed.map((p) => `XMP: ${p}`));
              // Written back uncompressed: compressing would need more than this page offers.
              const xml = new TextEncoder().encode(result.xml);
              const head = Uint8Array.from('XML:com.adobe.xmp\0\0\0\0\0', (c) => c.charCodeAt(0));
              const out = new Uint8Array(head.length + xml.length);
              out.set(head);
              out.set(xml, head.length);
              replacement = chunk('iTXt', out);
              what = null;
            }
          }
        } else if (/^Raw profile type (exif|app1)$/i.test(keyword)) {
          keep = !EXIF_OPTIONS.some((o) => options[o]);
        } else if (/^Raw profile type xmp$/i.test(keyword)) {
          keep = !(options.xmp || personal);
        } else if (/^Raw profile type (iptc|8bim)$/i.test(keyword)) {
          const text = await chunkText(type, data.subarray(nul + 1), budget);
          const profile = text && decodeRawProfile(latin1.decode(text));
          // IPTC itself, or wrapped in Photoshop resources; anything unreadable goes whole.
          const result = !profile ? { damaged: 'unreadable' } : profile[0] === 0x1c ? CI.removeFields(profile, options) : CI.cleanPhotoshop(profile, options);
          if (result.damaged) {
            keep = !(personal || options.xmp);
            what = `${keyword}, removed whole as it is damaged`;
          } else if (result.removed.length) {
            removed.push(...result.removed.map((r) => (profile[0] === 0x1c ? `IPTC: ${r}` : r)));
            if (result.bytes) replacement = chunk('tEXt', Uint8Array.from(`${keyword}\0${encodeRawProfile(keyword.slice(17).toLowerCase(), result.bytes)}`, (c) => c.charCodeAt(0)));
            else keep = false;
            what = result.bytes ? null : `${keyword}, now empty`;
          }
        } else if (/^Raw profile type (icc|icm)$/i.test(keyword)) {
          keep = !options.colorProfile;
        } else {
          keep = !options[textOption(keyword)];
        }
      } else if (!PNG_KNOWN.has(type)) {
        // A critical chunk (upper-case first letter) is needed to show the image.
        if (type.charCodeAt(0) < 0x61) refuse(`an unknown critical chunk "${type}"`);
        keep = !options.unknown;
      }

      if (!keep) removed.push(`${what} (${whole.length} bytes)`);
      else parts.push(replacement || whole);
      off = end;
      if (type === 'IEND') {
        ended = true;
        break;
      }
    }
    if (!ended) refuse('no IEND chunk');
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
    return { bytes: out, removed: removed.filter(Boolean) };
  }

  const api = {
    COLOR, crc32, chunk, textOption, encodeRawProfile, cleanPng,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekCleanPng})` });

  global.PixelPeekCleanPng = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
