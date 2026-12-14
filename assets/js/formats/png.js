/*!
 * PixelPeek – png.js
 *
 * PNG chunk walk: IHDR, palette, transparency, color chunks, iCCP, eXIf,
 * APNG and text chunks (tEXt, zTXt, iTXt, incl. XMP and raw EXIF, XMP and
 * IPTC profiles).
 *
 * Pure: bytes in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekPng (also module.exports in Node).
 */
(function pixelPeekPng(global) {
  'use strict';

  const {
    decodeText, latin1, ascii, cleanText, round, pad2, indexOfByte, inflateBudget, inflate, addText,
    noteChunk, chunkLayout
  } = global.PixelPeekBytes || require('../bytes.js');
  const { tiffFromBytes } = global.PixelPeekTiff || require('../tiff.js');
  const { parseIcc } = global.PixelPeekIcc || require('../icc.js');
  const { iptcInResources } = global.PixelPeekIptc || require('../iptc.js');

  /* ================================================================== *
   * PNG
   * ================================================================== */

  const PNG_COLOR_TYPES = {
    0: ['Grayscale', 1], 2: ['Truecolor (RGB)', 3], 3: ['Indexed color', 1],
    4: ['Grayscale + alpha', 2], 6: ['Truecolor + alpha (RGBA)', 4],
  };
  const SRGB_INTENTS = ['Perceptual', 'Relative colorimetric', 'Saturation', 'Absolute colorimetric'];

  const XMP_HEADER = 'http://ns.adobe.com/xap/1.0/\0';

  function decodeRawProfile(text) {
    // ImageMagick-style "Raw profile type …" text: "\n<type>\n<size>\n<hex…>"
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length < 3) return null;
    const hex = lines.slice(2).join('').replace(/[^0-9a-f]/gi, '');
    if (hex.length < 16) return null;
    const out = new Uint8Array(hex.length >> 1);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  }

  async function handlePngText(key, value, out) {
    if (key === 'XML:com.adobe.xmp') {
      out.xmpString = out.xmpString || value;
      return;
    }
    const raw = key.match(/^Raw profile type (exif|APP1|xmp)$/i);
    if (raw) {
      const data = decodeRawProfile(value);
      if (data) {
        // ImageMagick stores both EXIF and XMP as "APP1"; XMP starts with its JPEG header.
        const isXmp = ascii(data, 0, XMP_HEADER.length) === XMP_HEADER;
        if (isXmp || /xmp/i.test(raw[1])) out.xmpString = out.xmpString || decodeText(isXmp ? data.subarray(XMP_HEADER.length) : data);
        else if (!out.tiff) tiffFromBytes(data, out, 'An embedded EXIF profile');
      }
      return;
    }
    const iptc = key.match(/^Raw profile type (iptc|8bim)$/i);
    if (iptc) {
      const data = decodeRawProfile(value);
      // IPTC itself, or (as ImageMagick often writes it) wrapped in Photoshop resources.
      const block = !data ? null : data[0] === 0x1c ? data : iptcInResources(data);
      if (block && !out.iptcBytes) out.iptcBytes = block.slice();
      else if (!block) addText(out, key, '(hex-encoded profile, not decoded)');
      return;
    }
    if (/^Raw profile type/i.test(key)) {
      addText(out, key, '(hex-encoded profile, not decoded)');
      return;
    }
    const clean = cleanText(value);
    if (clean) addText(out, key || '(no keyword)', clean);
  }

  // The chunks whose data parsePng reads. reader.js keeps their data and drops
  // the rest (image data above all); keep this list in step with the switch below.
  const READ_CHUNKS = new Set(['IHDR', 'PLTE', 'tRNS', 'gAMA', 'sRGB', 'cHRM', 'cICP', 'iCCP', 'pHYs', 'tIME', 'acTL', 'eXIf', 'tEXt', 'zTXt', 'iTXt', 'IEND']);

  // Matches PixelPeekMetadata.PAUSE_EVERY; metadata.js loads after the formats.
  const PAUSE_EVERY = 1024;

  async function parsePng(buffer, bytes, out) {
    const view = new DataView(buffer);
    const len = bytes.length;
    const chunkOrder = [];
    const budget = inflateBudget();
    let off = 8;
    let ihdr = null;
    let paletteEntries = 0;
    let hasTrns = false;
    let idatCount = 0;
    let sawEnd = false;
    let truncated = false;

    let steps = 0;
    while (off + 12 <= len) {
      if (out.pause && ++steps % PAUSE_EVERY === 0) await out.pause();
      const cLen = view.getUint32(off);
      const type = ascii(bytes, off + 4, 4);
      const d = off + 8;
      if (d + cLen + 4 > len) {
        out.warnings.push(`The PNG file appears truncated inside the "${type}" chunk.`);
        truncated = true;
        break;
      }
      noteChunk(chunkOrder, type);

      const data = bytes.subarray(d, d + cLen);
      switch (type) {
        case 'IHDR':
          if (cLen >= 13) {
            ihdr = {
              width: view.getUint32(d), height: view.getUint32(d + 4), bitDepth: bytes[d + 8],
              colorType: bytes[d + 9], interlace: bytes[d + 12],
            };
          }
          break;
        case 'PLTE': paletteEntries = Math.floor(cLen / 3); break;
        case 'tRNS': hasTrns = true; break;
        case 'IDAT': idatCount++; break;
        case 'gAMA':
          if (cLen >= 4) out.encoding.push(['Gamma (gAMA)', String(round(view.getUint32(d) / 100000, 5))]);
          break;
        case 'sRGB':
          out.encoding.push(['sRGB rendering intent', SRGB_INTENTS[bytes[d]] || `Unknown (${bytes[d]})`]);
          out.icc = out.icc || { description: 'sRGB (sRGB chunk)', colorSpace: 'RGB', version: null };
          break;
        case 'cHRM': out.encoding.push(['Chromaticities (cHRM)', 'Present']); break;
        case 'cICP':
          if (cLen >= 4) out.encoding.push(['Coding-independent code points (cICP)', `Primaries ${bytes[d]}, transfer ${bytes[d + 1]}, matrix ${bytes[d + 2]}`]);
          break;
        case 'iCCP': {
          out.step('icc');
          const nul = indexOfByte(data, 0, 0, Math.min(80, data.length));
          if (nul > 0) {
            const name = cleanText(latin1.decode(data.subarray(0, nul)));
            const inflated = await inflate(data.subarray(nul + 2), budget);
            const parsed = inflated ? parseIcc(inflated) : null;
            out.icc = parsed ? { ...parsed, description: parsed.description || name } : { description: name || null };
          }
          break;
        }
        case 'pHYs':
          if (cLen >= 9 && bytes[d + 8] === 1) {
            const x = Math.round(view.getUint32(d) * 0.0254);
            const y = Math.round(view.getUint32(d + 4) * 0.0254);
            if (x > 0 && y > 0) out.pngResolution = x === y ? `${x} dpi` : `${x} × ${y} dpi`;
          } else if (cLen >= 9) {
            out.encoding.push(['Pixel aspect (pHYs)', `${view.getUint32(d)}:${view.getUint32(d + 4)}`]);
          }
          break;
        case 'tIME':
          if (cLen >= 7) {
            const y = view.getUint16(d);
            out.encoding.push(['Last modified (tIME)', `${y}-${pad2(bytes[d + 2])}-${pad2(bytes[d + 3])} ${pad2(bytes[d + 4])}:${pad2(bytes[d + 5])}:${pad2(bytes[d + 6])} UTC`]);
          }
          break;
        case 'acTL':
          if (cLen >= 8) {
            const plays = view.getUint32(d + 4);
            out.animation = { frames: view.getUint32(d), loop: plays === 0 ? 'Infinite' : `${plays} time${plays === 1 ? '' : 's'}`, type: 'APNG' };
          }
          break;
        case 'eXIf':
          if (!out.tiff) tiffFromBytes(data, out, 'The eXIf chunk');
          break;
        case 'tEXt': {
          out.step('text');
          const nul = indexOfByte(data, 0, 0, data.length);
          if (nul >= 0) await handlePngText(latin1.decode(data.subarray(0, nul)), decodeText(data.subarray(nul + 1)), out);
          break;
        }
        case 'zTXt': {
          out.step('text');
          const nul = indexOfByte(data, 0, 0, data.length);
          if (nul >= 0) {
            const key = latin1.decode(data.subarray(0, nul));
            const inflated = await inflate(data.subarray(nul + 2), budget);
            if (inflated) await handlePngText(key, decodeText(inflated), out);
            else addText(out, key, '(compressed text could not be decoded in this browser)');
          }
          break;
        }
        case 'iTXt': {
          out.step('text');
          const nul = indexOfByte(data, 0, 0, data.length);
          if (nul < 0) break;
          const key = latin1.decode(data.subarray(0, nul));
          const compressed = data[nul + 1] === 1;
          const langEnd = indexOfByte(data, 0, nul + 3, data.length);
          if (langEnd < 0) break;
          const transEnd = indexOfByte(data, 0, langEnd + 1, data.length);
          if (transEnd < 0) break;
          let body = data.subarray(transEnd + 1);
          if (compressed) {
            const inflated = await inflate(body, budget);
            if (!inflated) {
              addText(out, key, '(compressed text could not be decoded in this browser)');
              break;
            }
            body = inflated;
          }
          await handlePngText(key, decodeText(body), out);
          break;
        }
        case 'IEND': sawEnd = true; break;
        default: break;
      }
      if (sawEnd) break;
      off = d + cLen + 4;
    }

    if (!sawEnd && !truncated) out.warnings.push('The PNG end marker is missing; the file may be truncated.');
    if (budget.exceeded) out.warnings.push('Some compressed text was skipped because this file holds more than 32 MB of it.');
    if (!ihdr) throw new Error('missing IHDR header chunk');
    out.width = ihdr.width;
    out.height = ihdr.height;
    const [ctName, channels] = PNG_COLOR_TYPES[ihdr.colorType] || [`Unknown (${ihdr.colorType})`, 1];
    out.colorModel = ctName;
    out.alpha = ihdr.colorType === 4 || ihdr.colorType === 6 || hasTrns;
    out.alphaDetail = ihdr.colorType === 4 || ihdr.colorType === 6 ? 'Yes (alpha channel)' : hasTrns ? 'Yes (tRNS transparency)' : 'No';
    out.bitsPerPixel = ihdr.bitDepth * channels;
    if (ihdr.colorType === 3) {
      out.colorDepth = `${ihdr.bitDepth}-bit indexed (${paletteEntries || 2 ** ihdr.bitDepth}-color palette)`;
    } else if (channels === 1) {
      out.colorDepth = `${ihdr.bitDepth}-bit grayscale`;
    } else {
      out.colorDepth = `${ihdr.bitDepth * channels}-bit (${ihdr.bitDepth} bits × ${channels} channels)`;
    }
    out.encoding.unshift(
      ['Color type', `${ctName} (type ${ihdr.colorType})`],
      ['Bit depth', `${ihdr.bitDepth} bits per sample`],
      ['Compression', 'Deflate (zlib)'],
      ['Interlace', ihdr.interlace === 1 ? 'Adam7 (interlaced)' : 'None'],
    );
    if (ihdr.colorType === 3) out.encoding.push(['Palette (PLTE)', `${paletteEntries} colors`]);
    out.encoding.push(['Image data', `${idatCount} IDAT chunk${idatCount === 1 ? '' : 's'}`]);
    out.encoding.push(['Chunk layout', chunkLayout(chunkOrder)]);
  }

  const api = {
    parse: parsePng, READ_CHUNKS, PNG_COLOR_TYPES, decodeRawProfile,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekPng})` });

  global.PixelPeekPng = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
