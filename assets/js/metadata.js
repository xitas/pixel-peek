/*!
 * PixelPeek – metadata.js
 *
 * Dependency-free metadata parsers for JPEG, PNG, GIF, WebP and TIFF.
 * Everything here operates on an in-memory ArrayBuffer. Nothing in this file
 * performs any network access, and nothing is persisted anywhere.
 *
 * Public API (attached to window.PixelPeekMetadata):
 *   analyze(arrayBuffer) -> Promise<Result>
 *   UnsupportedFormatError
 *   SUPPORTED_FORMATS
 */
(function (global) {
  'use strict';

  const {
    utf8, latin1, ascii, cleanText, truncate, round, first, num, pad2, indexOfByte, inflate
  } = global.PixelPeekBytes || require('./bytes.js');
  const { getTag, parseTiff, tiffFromBytes } = global.PixelPeekTiff || require('./tiff.js');
  const { TIFF_COMPRESSION, ENUMS, interpretExif, interpretGps } = global.PixelPeekExif || require('./exif.js');

  /* ================================================================== *
   * Errors
   * ================================================================== */

  class UnsupportedFormatError extends Error {
    constructor(message) {
      super(message);
      this.name = 'UnsupportedFormatError';
    }
  }

  /* ================================================================== *
   * ICC profiles & XMP packets
   * ================================================================== */

  const ICC_CLASSES = {
    scnr: 'Input device', mntr: 'Display', prtr: 'Output device', link: 'Device link',
    spac: 'Color space', abst: 'Abstract', nmcl: 'Named color',
  };

  function parseIcc(bytes) {
    if (!bytes || bytes.length < 132) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (ascii(bytes, 36, 4) !== 'acsp') return null;
    const profile = {
      colorSpace: ascii(bytes, 16, 4).trim() || null,
      deviceClass: ICC_CLASSES[ascii(bytes, 12, 4)] || null,
      version: `${bytes[8]}.${bytes[9] >> 4}`,
      size: view.getUint32(0),
      description: null,
    };
    try {
      const tagCount = Math.min(view.getUint32(128), 256);
      for (let i = 0; i < tagCount; i++) {
        const base = 132 + i * 12;
        if (base + 12 > bytes.length) break;
        if (ascii(bytes, base, 4) !== 'desc') continue;
        const off = view.getUint32(base + 4);
        const type = ascii(bytes, off, 4);
        if (type === 'desc') {
          const n = view.getUint32(off + 8);
          profile.description = cleanText(ascii(bytes, off + 12, Math.max(0, n - 1)));
        } else if (type === 'mluc') {
          const recSize = view.getUint32(off + 12);
          if (recSize >= 12 && view.getUint32(off + 8) > 0) {
            const strLen = view.getUint32(off + 20);
            const strOff = view.getUint32(off + 24);
            const slice = bytes.subarray(off + strOff, off + strOff + strLen);
            profile.description = cleanText(new TextDecoder('utf-16be').decode(slice));
          }
        }
        break;
      }
    } catch (err) {
      /* description stays null */
    }
    return profile;
  }

  const XMP_PROPS = [
    ['xmp:CreatorTool', 'Creator tool'],
    ['xmp:CreateDate', 'Create date'],
    ['xmp:ModifyDate', 'Modify date'],
    ['xmp:MetadataDate', 'Metadata date'],
    ['photoshop:DateCreated', 'Date created'],
    ['exif:DateTimeOriginal', 'Date taken'],
    ['tiff:Make', 'Camera make'],
    ['tiff:Model', 'Camera model'],
    ['aux:Lens', 'Lens'],
    ['exifEX:LensModel', 'Lens model'],
    ['dc:title', 'Title'],
    ['dc:creator', 'Creator'],
    ['dc:description', 'Description'],
    ['dc:rights', 'Rights'],
    ['dc:subject', 'Keywords'],
    ['photoshop:Credit', 'Credit'],
    ['xmpMM:DocumentID', 'Document ID'],
  ];

  function decodeEntities(s) {
    return s
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
      .replace(/&amp;/g, '&');
  }

  function parseXmp(xml) {
    const result = { size: xml.length, fields: [] };
    for (const [prop, label] of XMP_PROPS) {
      const esc = prop.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      let value = null;
      const attr = xml.match(new RegExp(`\\s${esc}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
      if (attr) {
        value = attr[1] ?? attr[2];
      } else {
        const el = xml.match(new RegExp(`<${esc}(?:\\s[^>]*)?>([\\s\\S]*?)</${esc}>`));
        if (el) {
          const items = [...el[1].matchAll(/<rdf:li(?:\s[^>]*)?>([\s\S]*?)<\/rdf:li>/g)].map((m) => m[1]);
          value = (items.length ? items : [el[1]]).map((s) => s.replace(/<[^>]+>/g, '').trim()).filter(Boolean).join(', ');
        }
      }
      if (value) {
        value = cleanText(decodeEntities(value));
        if (value) result.fields.push({ label, key: prop, value: truncate(value, 1000) });
      }
    }
    return result;
  }

  /* ================================================================== *
   * Format detection
   * ================================================================== */

  function detectFormat(bytes) {
    if (bytes.length < 12) return null;
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
    if (bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG' && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'png';
    const sig = ascii(bytes, 0, 6);
    if (sig === 'GIF87a' || sig === 'GIF89a') return 'gif';
    if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp';
    if ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
        (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)) return 'tiff';
    return null;
  }

  function identifyUnsupported(bytes) {
    const ftyp = ascii(bytes, 4, 4) === 'ftyp' ? ascii(bytes, 8, 4) : '';
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(ftyp)) return 'HEIC/HEIF';
    if (/^avi[fs]$/.test(ftyp)) return 'AVIF';
    if (ftyp) return 'This video/ISO-media';
    if (bytes[0] === 0x42 && bytes[1] === 0x4d) return 'BMP';
    if (bytes[0] === 0 && bytes[1] === 0 && (bytes[2] === 1 || bytes[2] === 2) && bytes[3] === 0) return 'ICO/CUR';
    if (ascii(bytes, 0, 4) === '8BPS') return 'Photoshop (PSD)';
    if ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2b) || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[3] === 0x2b)) return 'BigTIFF';
    if (ascii(bytes, 0, 4) === '%PDF') return 'PDF';
    const head = ascii(bytes, 0, 512).trimStart().toLowerCase();
    if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'SVG';
    return null;
  }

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

  // IJG reference luminance quantization table (order is irrelevant: only the sum is used).
  const STD_LUMA_SUM = [
    16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56,
    14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92,
    49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
  ].reduce((a, b) => a + b, 0);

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

  async function parseJpeg(buffer, bytes, out) {
    const view = new DataView(buffer);
    const len = bytes.length;
    const icc = [];
    let off = 2;
    let sof = null;
    let jfif = null;
    let adobeTransform = null;
    let lumaQuantSum = null;
    let hasMpf = false;
    let hasIptc = false;

    while (off + 4 <= len) {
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
          out.xmpString = utf8.decode(bytes.subarray(d + 29, d + dLen));
        }
      } else if (marker === 0xe2) {
        if (ascii(bytes, d, 12) === 'ICC_PROFILE\0') {
          icc.push({ seq: bytes[d + 12], data: bytes.subarray(d + 14, d + dLen) });
        } else if (ascii(bytes, d, 4) === 'MPF\0') {
          hasMpf = true;
        }
      } else if (marker === 0xed && ascii(bytes, d, 14) === 'Photoshop 3.0\0') {
        hasIptc = true;
      } else if (marker === 0xee && ascii(bytes, d, 5) === 'Adobe' && dLen >= 12) {
        adobeTransform = bytes[d + 11];
      } else if (marker === 0xfe) {
        const comment = cleanText(utf8.decode(bytes.subarray(d, d + dLen)));
        if (comment) out.text.push({ key: 'JPEG comment', value: truncate(comment) });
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
          if (tq === 0 && lumaQuantSum === null) lumaQuantSum = sum;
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
      out.encoding.push(['Progressive', sof.marker === 0xc2 || sof.marker === 0xca ? 'Yes' : 'No']);
      out.encoding.push(['Components', `${n} (${model})`]);
      const ss = chromaSubsampling(sof.components);
      if (ss) out.encoding.push(['Chroma subsampling', ss]);
      if (sof.height === 0) out.warnings.push('Image height is defined later in the stream (DNL marker); the reported height may be inaccurate.');
    } else {
      out.warnings.push('No JPEG frame header was found, so dimensions could not be read from the file.');
    }

    if (lumaQuantSum) {
      const scale = (lumaQuantSum * 100) / STD_LUMA_SUM;
      const q = scale <= 100 ? (200 - scale) / 2 : 5000 / scale;
      out.encoding.push(['Estimated quality', `≈ ${Math.max(1, Math.min(100, Math.round(q)))} (from quantization tables)`]);
    }
    if (jfif) {
      out.encoding.push(['JFIF version', jfif.version]);
      if (jfif.units === 1 || jfif.units === 2) {
        const u = jfif.units === 1 ? 'dpi' : 'dots/cm';
        out.jfifResolution = jfif.x === jfif.y ? `${jfif.x} ${u}` : `${jfif.x} × ${jfif.y} ${u}`;
      }
    }
    if (adobeTransform !== null) out.encoding.push(['Adobe APP14 segment', ['None (RGB/CMYK)', 'YCbCr', 'YCCK'][adobeTransform] || `Transform ${adobeTransform}`]);
    if (hasMpf) out.encoding.push(['Multi-Picture Format', 'Yes – file contains additional embedded images']);
    if (hasIptc) out.encoding.push(['IPTC / Photoshop IRB', 'Present (not decoded)']);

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

  /* ================================================================== *
   * PNG
   * ================================================================== */

  const PNG_COLOR_TYPES = {
    0: ['Grayscale', 1], 2: ['Truecolor (RGB)', 3], 3: ['Indexed color', 1],
    4: ['Grayscale + alpha', 2], 6: ['Truecolor + alpha (RGBA)', 4],
  };
  const SRGB_INTENTS = ['Perceptual', 'Relative colorimetric', 'Saturation', 'Absolute colorimetric'];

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
        if (/xmp/i.test(raw[1])) out.xmpString = out.xmpString || utf8.decode(data);
        else if (!out.tiff) tiffFromBytes(data, out, 'An embedded EXIF profile');
      }
      return;
    }
    if (/^Raw profile type/i.test(key)) {
      out.text.push({ key, value: '(hex-encoded profile, not decoded)' });
      return;
    }
    const clean = cleanText(value);
    if (clean) out.text.push({ key: key || '(no keyword)', value: truncate(clean) });
  }

  async function parsePng(buffer, bytes, out) {
    const view = new DataView(buffer);
    const len = bytes.length;
    const chunkOrder = [];
    let off = 8;
    let ihdr = null;
    let paletteEntries = 0;
    let hasTrns = false;
    let idatCount = 0;
    let sawEnd = false;

    while (off + 12 <= len) {
      const cLen = view.getUint32(off);
      const type = ascii(bytes, off + 4, 4);
      const d = off + 8;
      if (d + cLen + 4 > len) {
        out.warnings.push(`The PNG file appears truncated inside the "${type}" chunk.`);
        break;
      }
      const last = chunkOrder[chunkOrder.length - 1];
      if (last && last.type === type) last.count++;
      else chunkOrder.push({ type, count: 1 });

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
          const nul = indexOfByte(data, 0, 0, Math.min(80, data.length));
          if (nul > 0) {
            const name = cleanText(latin1.decode(data.subarray(0, nul)));
            const inflated = await inflate(data.subarray(nul + 2));
            const parsed = inflated ? parseIcc(inflated) : null;
            out.icc = parsed ? { ...parsed, description: parsed.description || name } : { description: name || null };
          }
          break;
        }
        case 'pHYs':
          if (cLen >= 9 && bytes[d + 8] === 1) {
            const x = Math.round(view.getUint32(d) * 0.0254);
            const y = Math.round(view.getUint32(d + 4) * 0.0254);
            out.pngResolution = x === y ? `${x} dpi` : `${x} × ${y} dpi`;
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
          const nul = indexOfByte(data, 0, 0, data.length);
          if (nul >= 0) await handlePngText(latin1.decode(data.subarray(0, nul)), latin1.decode(data.subarray(nul + 1)), out);
          break;
        }
        case 'zTXt': {
          const nul = indexOfByte(data, 0, 0, data.length);
          if (nul >= 0) {
            const key = latin1.decode(data.subarray(0, nul));
            const inflated = await inflate(data.subarray(nul + 2));
            if (inflated) await handlePngText(key, latin1.decode(inflated), out);
            else out.text.push({ key, value: '(compressed text could not be decoded in this browser)' });
          }
          break;
        }
        case 'iTXt': {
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
            const inflated = await inflate(body);
            if (!inflated) {
              out.text.push({ key, value: '(compressed text could not be decoded in this browser)' });
              break;
            }
            body = inflated;
          }
          await handlePngText(key, utf8.decode(body), out);
          break;
        }
        case 'IEND': sawEnd = true; break;
        default: break;
      }
      if (sawEnd) break;
      off = d + cLen + 4;
    }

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
    out.encoding.push(['Chunk layout', chunkOrder.map((c) => (c.count > 1 ? `${c.type} ×${c.count}` : c.type)).join(', ')]);
  }

  /* ================================================================== *
   * GIF
   * ================================================================== */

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

    while (off < len) {
      const b = bytes[off];
      if (b === 0x3b) { complete = true; break; }
      if (b === 0x21) {
        const label = bytes[off + 1];
        let p = off + 2;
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
            const raw = latin1.decode(bytes.subarray(sub, Math.max(sub, end - 258)));
            const close = raw.lastIndexOf('<?xpacket end');
            out.xmpString = out.xmpString || (close > 0 ? raw.slice(0, raw.indexOf('>', close) + 1) : raw);
          }
        } else if (label === 0xfe) {
          let text = '';
          let q = p;
          while (q < len && bytes[q] !== 0) {
            text += latin1.decode(bytes.subarray(q + 1, q + 1 + bytes[q]));
            q += bytes[q] + 1;
          }
          text = cleanText(text);
          if (text) out.text.push({ key: 'GIF comment', value: truncate(text) });
        }
        off = skipSubBlocks(p);
      } else if (b === 0x2c) {
        if (off + 10 > len) break;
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

  /* ================================================================== *
   * WebP
   * ================================================================== */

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

    while (off + 8 <= len) {
      const type = ascii(bytes, off, 4);
      const size = view.getUint32(off + 4, true);
      const d = off + 8;
      if (d + size > len) {
        out.warnings.push(`The WebP file appears truncated inside the "${type.trim()}" chunk.`);
        break;
      }
      const last = chunks[chunks.length - 1];
      if (last && last.type === type.trim()) last.count++;
      else chunks.push({ type: type.trim(), count: 1 });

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
        out.icc = parseIcc(bytes.slice(d, d + size)) || { description: null };
      } else if (type === 'EXIF') {
        if (!out.tiff) tiffFromBytes(bytes.subarray(d, d + size), out, 'The EXIF chunk');
      } else if (type === 'XMP ') {
        out.xmpString = out.xmpString || utf8.decode(bytes.subarray(d, d + size));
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
    out.encoding.push(['Chunk layout', chunks.map((c) => (c.count > 1 ? `${c.type} ×${c.count}` : c.type)).join(', ')]);
    if (vp8x && vp8x.animation) {
      out.animation = {
        type: 'Animated WebP',
        frames,
        durationMs: duration,
        loop: loop === null ? 'Unknown' : loop === 0 ? 'Infinite' : `${loop} time${loop === 1 ? '' : 's'}`,
      };
    }
  }

  /* ================================================================== *
   * TIFF
   * ================================================================== */

  async function parseTiffFile(buffer, bytes, out) {
    const tiff = parseTiff(buffer, 0, bytes.length);
    out.tiff = tiff;
    const t = (tag) => getTag(tiff.ifd0, tag);
    out.width = num(t(0x0100));
    out.height = num(t(0x0101));
    const bps = t(0x0102);
    const bitsArr = Array.isArray(bps) ? bps : bps != null ? [bps] : [1];
    const spp = num(t(0x0115)) || bitsArr.length || 1;
    const bitsPer = bitsArr[0] || 1;
    const total = Array.isArray(bps) ? bps.reduce((a, b) => a + b, 0) : bitsPer * spp;
    const photometric = num(t(0x0106));
    const extra = t(0x0152);
    const extraArr = extra == null ? [] : Array.isArray(extra) ? extra : [extra];

    out.colorModel = photometric != null ? ENUMS.PhotometricInterpretation[photometric] || `Photometric ${photometric}` : null;
    out.bitsPerPixel = total;
    out.colorDepth = spp === 1 ? `${bitsPer}-bit ${photometric === 3 ? 'indexed' : 'grayscale'}` : `${total}-bit (${bitsPer} bits × ${spp} channels)`;
    out.alpha = extraArr.some((v) => v === 1 || v === 2);
    out.alphaDetail = out.alpha ? `Yes (${ENUMS.ExtraSamples[extraArr.find((v) => v === 1 || v === 2)]})` : extraArr.length ? 'Extra samples (unspecified)' : 'No';

    out.encoding.push(['Byte order', tiff.littleEndian ? 'Little-endian (Intel, "II")' : 'Big-endian (Motorola, "MM")']);
    const comp = num(t(0x0103));
    out.encoding.push(['Compression', comp != null ? TIFF_COMPRESSION[comp] || `Unknown (${comp})` : 'Uncompressed (default)']);
    if (photometric != null) out.encoding.push(['Photometric interpretation', out.colorModel]);
    out.encoding.push(['Samples per pixel', String(spp)]);
    const planar = num(t(0x011c));
    if (planar) out.encoding.push(['Planar configuration', ENUMS.PlanarConfiguration[planar] || String(planar)]);
    const sf = num(t(0x0153));
    if (sf) out.encoding.push(['Sample format', ENUMS.SampleFormat[sf] || String(sf)]);
    const pred = num(t(0x013d));
    if (pred) out.encoding.push(['Predictor', ENUMS.Predictor[pred] || String(pred)]);
    if (t(0x0142) != null) out.encoding.push(['Layout', `Tiled (${num(t(0x0142))} × ${num(t(0x0143))})`]);
    else out.encoding.push(['Layout', 'Strips']);
    out.encoding.push(['Image directories (pages)', String(tiff.directoryCount)]);
    if (getTag(tiff.ifd0, 0x83bb) != null) out.encoding.push(['IPTC-NAA', 'Present (not decoded)']);

    const icc = t(0x8773);
    if (icc instanceof Uint8Array) out.icc = parseIcc(icc) || { description: null };
    const xmp = t(0x02bc);
    if (xmp instanceof Uint8Array) out.xmpString = utf8.decode(xmp);
  }

  /* ================================================================== *
   * Public entry point
   * ================================================================== */

  const FORMATS = {
    jpeg: { name: 'JPEG', mime: 'image/jpeg', parse: parseJpeg },
    png: { name: 'PNG', mime: 'image/png', parse: parsePng },
    gif: { name: 'GIF', mime: 'image/gif', parse: parseGif },
    webp: { name: 'WebP', mime: 'image/webp', parse: parseWebp },
    tiff: { name: 'TIFF', mime: 'image/tiff', parse: parseTiffFile },
  };

  /**
   * Analyze an image file's bytes.
   * @param {ArrayBuffer} buffer
   * @returns {Promise<object>} structured metadata result
   */
  async function analyze(buffer) {
    const bytes = new Uint8Array(buffer);
    const kind = detectFormat(bytes);
    if (!kind) {
      const other = identifyUnsupported(bytes);
      throw new UnsupportedFormatError(
        other
          ? `${other} files aren't supported. PixelPeek can read JPEG, PNG, WebP, GIF and TIFF images.`
          : "This file doesn't look like a supported image. PixelPeek can read JPEG, PNG, WebP, GIF and TIFF images.",
      );
    }

    const fmt = FORMATS[kind];
    const out = {
      kind,
      format: fmt.name,
      mime: fmt.mime,
      width: null,
      height: null,
      colorModel: null,
      colorDepth: null,
      bitsPerPixel: null,
      alpha: null,
      alphaDetail: null,
      encoding: [],
      animation: null,
      icc: null,
      xmp: null,
      text: [],
      exif: null,
      gps: null,
      resolution: null,
      warnings: [],
      tiff: null,
      xmpString: null,
    };

    try {
      await fmt.parse(buffer, bytes, out);
    } catch (err) {
      out.warnings.push(`Part of the ${fmt.name} structure could not be read (${err.message}).`);
    }

    if (out.tiff) {
      try {
        out.exif = interpretExif(out.tiff);
        out.gps = interpretGps(out.tiff.gps);
        if (kind === 'jpeg' && out.exif.thumbnailBytes) {
          out.encoding.push(['Embedded EXIF thumbnail', `Yes (${(out.exif.thumbnailBytes / 1024).toFixed(1)} KB)`]);
        }
        if (out.exif.hasMakerNote) out.encoding.push(['Maker notes', 'Present (proprietary, not decoded)']);
      } catch (err) {
        out.warnings.push(`EXIF data was found but could not be interpreted (${err.message}).`);
      }
    }

    if (out.xmpString) {
      try {
        out.xmp = parseXmp(out.xmpString);
      } catch (err) {
        out.xmp = { size: out.xmpString.length, fields: [] };
      }
    }

    out.resolution = (out.exif && out.exif.fields.resolution) || out.jfifResolution || out.pngResolution || null;

    if (out.width === 0 || out.height === 0) {
      out.width = out.width || null;
      out.height = out.height || null;
    }

    // Internal parse state is not part of the public result.
    delete out.tiff;
    delete out.xmpString;
    delete out.jfifResolution;
    delete out.pngResolution;
    return out;
  }


  const api = {
    analyze,
    UnsupportedFormatError,
    SUPPORTED_FORMATS: Object.values(FORMATS).map((f) => f.name),
  };

  global.PixelPeekMetadata = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
