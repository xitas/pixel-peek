/*!
 * PixelPeek – jpeg.js
 *
 * JPEG marker walk: frame header, quantization (quality estimate), JFIF,
 * EXIF, XMP, ICC (multi-segment), Adobe, MPF, Photoshop data (IPTC,
 * thumbnail) and comments.
 *
 * Pure: bytes in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekJpeg (also module.exports in Node).
 */
(function pixelPeekJpeg(global) {
  'use strict';

  const { decodeText, ascii, cleanText, addText, pad2 } = global.PixelPeekBytes || require('../bytes.js');
  const { parseTiff, getTag } = global.PixelPeekTiff || require('../tiff.js');
  const { parseIcc } = global.PixelPeekIcc || require('../icc.js');
  const { readResources, PHOTOSHOP_IPTC } = global.PixelPeekIptc || require('../iptc.js');

  /* ================================================================== *
   * JPEG
   * ================================================================== */

  const JPEG_SOF = {
    0xc0: 'Baseline DCT, Huffman coding', 0xc1: 'Extended sequential DCT, Huffman coding',
    0xc2: 'Progressive DCT, Huffman coding', 0xc3: 'Lossless, Huffman coding',
    0xc5: 'Differential sequential DCT, Huffman', 0xc6: 'Differential progressive DCT, Huffman',
    0xc7: 'Differential lossless, Huffman', 0xc9: 'Extended sequential DCT, arithmetic coding',
    0xca: 'Progressive DCT, arithmetic coding', 0xcb: 'Lossless, arithmetic coding',
    0xcd: 'Differential sequential DCT, arithmetic', 0xce: 'Differential progressive DCT, arithmetic',
    0xcf: 'Differential lossless, arithmetic',
  };

  const PROGRESSIVE_SOF = new Set([0xc2, 0xc6, 0xca, 0xce]);

  // IJG reference luminance quantization table (order is irrelevant: only sums are used).
  const STD_LUMA = [
    16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56,
    14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92,
    49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
  ];

  /** The table sum libjpeg produces at each quality 1-100, with its clamping at both ends. */
  const qualitySums = (max) =>
    Array.from({ length: 100 }, (_, i) => {
      const scale = i + 1 < 50 ? Math.floor(5000 / (i + 1)) : 200 - (i + 1) * 2;
      return STD_LUMA.reduce((sum, v) => sum + Math.max(1, Math.min(max, Math.floor((v * scale + 50) / 100))), 0);
    });
  const QUALITY_SUMS = { 8: qualitySums(255), 16: qualitySums(32767) };

  function estimateQuality(tableSum, bits) {
    const distance = QUALITY_SUMS[bits].map((s) => Math.abs(s - tableSum));
    return distance.indexOf(Math.min(...distance)) + 1;
  }

  function chromaSubsampling(components) {
    if (components.length !== 3) return null;
    const [y, cb, cr] = components;
    if (cb.h !== cr.h || cb.v !== cr.v || !cb.h || !cb.v) return 'Non-standard';
    const key = `${y.h / cb.h}x${y.v / cb.v}`;
    return {
      '1x1': '4:4:4 (no subsampling)', '2x1': '4:2:2', '2x2': '4:2:0', '1x2': '4:4:0',
      '4x1': '4:1:1', '4x2': '4:1:0',
    }[key] || `Non-standard (${y.h}×${y.v}, ${cb.h}×${cb.v})`;
  }

  // Matches PixelPeekMetadata.PAUSE_EVERY; metadata.js loads after the formats.
  const PAUSE_EVERY = 1024;

  // Multi-picture (MPF) image types, from CIPA DC-007.
  const MPF_TYPES = {
    0x030000: 'Primary image', 0x010001: 'Large thumbnail (VGA)', 0x010002: 'Large thumbnail (full HD)',
    0x010003: 'Large thumbnail (4K)', 0x010004: 'Large thumbnail (8K)', 0x010005: 'Large thumbnail (16K)',
    0x020001: 'Panorama frame', 0x020002: 'Stereo (disparity) image', 0x020003: 'Multi-angle image',
    0x000000: 'Unspecified image (often a depth or gain map)',
  };
  const MAX_MPF_IMAGES = 64;
  const MAX_THUMBNAIL_BYTES = 256 * 1024;

  /**
   * The multi-picture index of an APP2 "MPF" segment: [{ type, size, offset }],
   * offsets from the start of the file. The first entry is the main image.
   */
  function readMpf(buffer, start, length) {
    const tiff = parseTiff(buffer, start, length);
    const entries = getTag(tiff.ifd0, 0xb002);
    if (!(entries instanceof Uint8Array) || entries.length < 16) return null;
    const view = new DataView(entries.buffer, entries.byteOffset, entries.byteLength);
    const images = [];
    for (let i = 0; i < Math.min(entries.length / 16, MAX_MPF_IMAGES) && (i + 1) * 16 <= entries.length; i++) {
      const attr = view.getUint32(i * 16, tiff.littleEndian) & 0xffffff;
      const size = view.getUint32(i * 16 + 4, tiff.littleEndian);
      const offset = view.getUint32(i * 16 + 8, tiff.littleEndian);
      images.push({ type: MPF_TYPES[attr] || `Image type 0x${attr.toString(16).padStart(6, '0')}`, size, offset: i === 0 ? 0 : start + offset });
    }
    return images;
  }

  /** The JPEG thumbnail in Photoshop resources (APP13: 8BIM 0x040C, or 0x0409 from Photoshop 4), or null. */
  function photoshopThumbnail(bytes, start, end, resources = readResources(bytes, start, end).resources) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (const r of resources) {
      const size = r.dataEnd - r.dataStart;
      if ((r.id === 0x040c || r.id === 0x0409) && size > 28 && view.getUint32(r.dataStart) === 1) {
        const jpeg = bytes.subarray(r.dataStart + 28, r.dataEnd);
        return jpeg.length <= MAX_THUMBNAIL_BYTES && jpeg[0] === 0xff && jpeg[1] === 0xd8 ? jpeg.slice() : null;
      }
    }
    return null;
  }

  async function parseJpeg(buffer, bytes, out) {
    const view = new DataView(buffer);
    const len = bytes.length;
    const icc = [];
    let off = 2;
    let sof = null;
    let jfif = null;
    let adobeTransform = null;
    let lumaQuantSum = null;
    let lumaQuantBits = 8;
    let hasMpf = false;
    let photoshopResources = 0;

    let steps = 0;
    while (off + 4 <= len) {
      if (out.pause && ++steps % PAUSE_EVERY === 0) await out.pause();
      if (bytes[off] !== 0xff) {
        out.warnings.push('Unexpected data in the JPEG marker stream; stopped reading headers early.');
        break;
      }
      const marker = bytes[off + 1];
      if (marker === 0xff) { off += 1; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue; }
      if (marker === 0xd9 || marker === 0xda) break;

      const segLen = view.getUint16(off + 2);
      if (segLen < 2 || off + 2 + segLen > len) {
        out.warnings.push('The JPEG file appears truncated; some header segments could not be read.');
        break;
      }
      const d = off + 4;
      const dLen = segLen - 2;

      if (marker === 0xe0 && ascii(bytes, d, 5) === 'JFIF\0' && dLen >= 12) {
        jfif = {
          version: `${bytes[d + 5]}.${pad2(bytes[d + 6])}`,
          units: bytes[d + 7],
          x: view.getUint16(d + 8),
          y: view.getUint16(d + 10),
        };
      } else if (marker === 0xe1) {
        if (ascii(bytes, d, 6) === 'Exif\0\0' && !out.tiff) {
          try {
            out.tiff = parseTiff(buffer, d + 6, dLen - 6);
          } catch (err) {
            out.warnings.push(`The EXIF block is present but could not be read (${err.message}).`);
          }
        } else if (ascii(bytes, d, 29) === 'http://ns.adobe.com/xap/1.0/\0' && !out.xmpString) {
          out.xmpString = decodeText(bytes.subarray(d + 29, d + dLen));
        }
      } else if (marker === 0xe2) {
        if (ascii(bytes, d, 12) === 'ICC_PROFILE\0') {
          out.step('icc');
          icc.push({ seq: bytes[d + 12], data: bytes.subarray(d + 14, d + dLen) });
        } else if (ascii(bytes, d, 4) === 'MPF\0') {
          hasMpf = true;
          if (!out.multiPicture) {
            try {
              out.multiPicture = readMpf(buffer, d + 4, dLen - 4);
            } catch (err) {
              out.warnings.push(`The multi-picture index is present but could not be read (${err.message}).`);
            }
          }
        }
      } else if (marker === 0xed && ascii(bytes, d, 14) === 'Photoshop 3.0\0') {
        const { resources, damaged } = readResources(bytes, d + 14, d + dLen);
        photoshopResources += resources.length;
        if (damaged) out.warnings.push(`The Photoshop data (APP13) is damaged (${damaged}); only part of it was read.`);
        const thumbnail = photoshopThumbnail(bytes, d + 14, d + dLen, resources);
        if (thumbnail && !out.thumbnails.some((t) => t.source === 'Photoshop')) out.thumbnails.push({ source: 'Photoshop', bytes: thumbnail });
        const iptc = resources.find((r) => r.id === PHOTOSHOP_IPTC);
        if (iptc && !out.iptcBytes) out.iptcBytes = bytes.slice(iptc.dataStart, iptc.dataEnd);
      } else if (marker === 0xee && ascii(bytes, d, 5) === 'Adobe' && dLen >= 12) {
        adobeTransform = bytes[d + 11];
      } else if (marker === 0xfe) {
        out.step('text');
        const comment = cleanText(decodeText(bytes.subarray(d, d + dLen)));
        if (comment) addText(out, 'JPEG comment', comment);
      } else if (marker === 0xdb) {
        let p = d;
        const end = d + dLen;
        while (p < end) {
          const pq = bytes[p] >> 4;
          const tq = bytes[p] & 0x0f;
          p += 1;
          let sum = 0;
          for (let i = 0; i < 64 && p < end; i++) {
            sum += pq ? view.getUint16(p) : bytes[p];
            p += pq ? 2 : 1;
          }
          if (tq === 0 && lumaQuantSum === null) {
            lumaQuantSum = sum;
            lumaQuantBits = pq ? 16 : 8;
          }
        }
      } else if (JPEG_SOF[marker] && !sof && dLen >= 6) {
        const n = bytes[d + 5];
        const components = [];
        for (let i = 0; i < n && d + 6 + i * 3 + 2 < d + dLen; i++) {
          const c = d + 6 + i * 3;
          components.push({ id: bytes[c], h: bytes[c + 1] >> 4, v: bytes[c + 1] & 0x0f });
        }
        sof = {
          marker,
          precision: bytes[d],
          height: view.getUint16(d + 1),
          width: view.getUint16(d + 3),
          components,
        };
      }
      off += 2 + segLen;
    }

    if (sof) {
      out.width = sof.width;
      out.height = sof.height;
      const n = sof.components.length;
      const ids = sof.components.map((c) => c.id).join(',');
      let model;
      if (n === 1) model = 'Grayscale';
      else if (n === 3) model = adobeTransform === 0 || ids === '82,71,66' ? 'RGB' : 'YCbCr';
      else if (n === 4) model = adobeTransform === 2 ? 'YCCK' : 'CMYK';
      else model = `${n} components`;
      out.colorModel = model;
      out.alpha = false;
      out.bitsPerPixel = sof.precision * n;
      out.colorDepth = n === 1
        ? `${sof.precision}-bit grayscale`
        : `${sof.precision * n}-bit (${sof.precision} bits × ${n} channels)`;
      out.encoding.push(['Compression', JPEG_SOF[sof.marker]]);
      out.encoding.push(['Progressive', PROGRESSIVE_SOF.has(sof.marker) ? 'Yes' : 'No']);
      out.encoding.push(['Components', `${n} (${model})`]);
      const ss = chromaSubsampling(sof.components);
      if (ss) out.encoding.push(['Chroma subsampling', ss]);
      if (sof.height === 0) out.warnings.push('Image height is defined later in the stream (DNL marker); the reported height may be inaccurate.');
    } else {
      out.warnings.push('No JPEG frame header was found, so dimensions could not be read from the file.');
    }

    if (lumaQuantSum) {
      out.encoding.push(['Estimated quality', `≈ ${estimateQuality(lumaQuantSum, lumaQuantBits)} (from quantization tables)`]);
    }
    if (jfif) {
      out.encoding.push(['JFIF version', jfif.version]);
      if ((jfif.units === 1 || jfif.units === 2) && jfif.x > 0 && jfif.y > 0) {
        const u = jfif.units === 1 ? 'dpi' : 'dots/cm';
        out.jfifResolution = jfif.x === jfif.y ? `${jfif.x} ${u}` : `${jfif.x} × ${jfif.y} ${u}`;
      }
    }
    if (adobeTransform !== null) out.encoding.push(['Adobe APP14 segment', ['None (RGB/CMYK)', 'YCbCr', 'YCCK'][adobeTransform] || `Transform ${adobeTransform}`]);
    if (hasMpf) out.encoding.push(['Multi-Picture Format', 'Yes – file contains additional embedded images']);
    if (photoshopResources) out.encoding.push(['Photoshop data (APP13)', `${photoshopResources} resource${photoshopResources === 1 ? '' : 's'}`]);

    if (icc.length) {
      icc.sort((a, b) => a.seq - b.seq);
      const total = icc.reduce((n, c) => n + c.data.length, 0);
      const joined = new Uint8Array(total);
      let o = 0;
      for (const c of icc) {
        joined.set(c.data, o);
        o += c.data.length;
      }
      out.icc = parseIcc(joined) || { description: null, size: total };
    }
  }

  const api = {
    parse: parseJpeg, JPEG_SOF, MPF_TYPES, readMpf, photoshopThumbnail, chromaSubsampling, estimateQuality,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekJpeg})` });

  global.PixelPeekJpeg = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
