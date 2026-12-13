/*!
 * PixelPeek – pixels.js
 *
 * The pixel checks: whether any pixel is see-through, whether the image is
 * gray, and its average color. They run on a copy scaled down to at most
 * 256 pixels a side, so they say when only such a sample was checked.
 *
 * summarize() is pure. sampleBlob() decodes an image with createImageBitmap
 * and an OffscreenCanvas, which works in a worker, off the page's thread.
 * Global: PixelPeekPixels (also module.exports in Node).
 */
(function pixelPeekPixels(global) {
  'use strict';

  const MAX_SIDE = 256;
  // Channels further apart than this make a pixel colored, not gray.
  const GRAY_TOLERANCE = 3;

  function toHex(r, g, b) {
    return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  }

  /** The size of the sample for an image of width × height. */
  function sampleSize(width, height) {
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), wholeImage: scale === 1 };
  }

  /** Checks on RGBA pixel data of a sample (see sampleSize). */
  function summarize(data, width, height, wholeImage) {
    let r = 0, g = 0, b = 0, a = 0;
    let transparent = false;
    let grayscale = true;
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3];
      if (alpha < 255) transparent = true;
      if (alpha > 0) {
        const wgt = alpha / 255;
        r += data[i] * wgt;
        g += data[i + 1] * wgt;
        b += data[i + 2] * wgt;
        a += wgt;
        if (grayscale && (Math.abs(data[i] - data[i + 1]) > GRAY_TOLERANCE || Math.abs(data[i + 1] - data[i + 2]) > GRAY_TOLERANCE)) grayscale = false;
      }
    }
    return {
      sampleSize: `${width} × ${height} px`,
      wholeImage,
      transparent,
      grayscale,
      average: a > 0 ? toHex(r / a, g / a, b / a) : null,
    };
  }

  /** Can this scope (a worker or the page) decode and sample an image by itself? */
  const canSampleBlob = (scope) => typeof scope.createImageBitmap === 'function' && typeof scope.OffscreenCanvas === 'function';

  /**
   * Decode `blob` and check its pixels, turned the way the image says (EXIF
   * orientation). Null if it can't be decoded.
   */
  async function sampleBlob(scope, blob) {
    let bitmap;
    try {
      bitmap = await scope.createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch (err) {
      return null;
    }
    try {
      const size = sampleSize(bitmap.width, bitmap.height);
      const canvas = new scope.OffscreenCanvas(size.width, size.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, size.width, size.height);
      return summarize(ctx.getImageData(0, 0, size.width, size.height).data, size.width, size.height, size.wholeImage);
    } finally {
      bitmap.close();
    }
  }

  const api = {
    MAX_SIDE, GRAY_TOLERANCE, toHex, sampleSize, summarize, canSampleBlob, sampleBlob,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekPixels})` });

  global.PixelPeekPixels = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
