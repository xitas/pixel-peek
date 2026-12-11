/*!
 * PixelPeek – icc.js
 *
 * ICC color profile header and description.
 *
 * Pure: bytes in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekIcc (also module.exports in Node).
 */
(function (global) {
  'use strict';

  const { ascii, cleanText } = global.PixelPeekBytes || require('./bytes.js');

  /* ================================================================== *
   * ICC profiles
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

  const api = {
    ICC_CLASSES, parseIcc,
  };

  global.PixelPeekIcc = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
