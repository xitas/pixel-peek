/*!
 * PixelPeek – tiff-file.js
 *
 * Image properties of a TIFF file (its tags are read by tiff.js).
 *
 * Pure: bytes in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekTiffFile (also module.exports in Node).
 */
(function pixelPeekTiffFile(global) {
  'use strict';

  const { decodeText, num } = global.PixelPeekBytes || require('../bytes.js');
  const { getTag, parseTiff } = global.PixelPeekTiff || require('../tiff.js');
  const { TIFF_COMPRESSION, ENUMS } = global.PixelPeekExif || require('../exif.js');
  const { parseIcc } = global.PixelPeekIcc || require('../icc.js');

  /* ================================================================== *
   * TIFF
   * ================================================================== */

  /** Bits of every sample, or null when the tag is unreadable. A missing tag means 1 bit. */
  function sampleBits(tag) {
    if (tag == null) return [1];
    const bits = Array.isArray(tag) ? tag : [tag];
    return bits.every((b) => Number.isInteger(b) && b > 0) ? bits : null;
  }

  function describeDepth(bits, spp, photometric) {
    if (spp === 1) return `${bits[0]}-bit ${photometric === 3 ? 'indexed' : 'grayscale'}`;
    const total = bits.length > 1 ? bits.reduce((a, b) => a + b, 0) : bits[0] * spp;
    const equal = bits.every((b) => b === bits[0]);
    if (equal) return `${total}-bit (${bits[0]} bits × ${spp} channels)`;
    const listed = bits.length > 8 ? `${bits.slice(0, 8).join(' + ')} + …` : bits.join(' + ');
    return `${total}-bit (${listed} bits)`;
  }

  async function parseTiffFile(buffer, bytes, out) {
    const tiff = parseTiff(buffer, 0, bytes.length);
    out.tiff = tiff;
    const t = (tag) => getTag(tiff.ifd0, tag);
    out.width = num(t(0x0100));
    out.height = num(t(0x0101));
    const bits = sampleBits(t(0x0102));
    const spp = num(t(0x0115)) || (bits ? bits.length : 1);
    const photometric = num(t(0x0106));
    const extra = t(0x0152);
    const extraArr = extra == null ? [] : Array.isArray(extra) ? extra : [extra];

    out.colorModel = photometric != null ? ENUMS.PhotometricInterpretation[photometric] || `Photometric ${photometric}` : null;
    if (bits) {
      out.bitsPerPixel = bits.length > 1 ? bits.reduce((a, b) => a + b, 0) : bits[0] * spp;
      out.colorDepth = describeDepth(bits, spp, photometric);
    }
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
    out.encoding.push(['Image directories (pages)', tiff.hasMoreDirectories ? `${tiff.directoryCount} or more pages` : String(tiff.directoryCount)]);
    if (getTag(tiff.ifd0, 0x83bb) != null) out.encoding.push(['IPTC-NAA', 'Present (not decoded)']);

    const icc = t(0x8773);
    if (icc instanceof Uint8Array) {
      out.step('icc');
      out.icc = parseIcc(icc) || { description: null };
    }
    const xmp = t(0x02bc);
    if (xmp instanceof Uint8Array) out.xmpString = decodeText(xmp);
  }

  const api = {
    parse: parseTiffFile,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekTiffFile})` });

  global.PixelPeekTiffFile = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
