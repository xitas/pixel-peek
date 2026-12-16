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

  /* ------------------------------------------------------------------ *
   * Comparing an embedded thumbnail with the image
   * ------------------------------------------------------------------ */

  const SIGNATURE_SIZE = 16;
  // Correlation of the two signatures below which they show different pictures.
  const SAME_PICTURE = 0.75;
  // Width-to-height ratios further apart than this mean a different crop.
  const SAME_SHAPE = 0.12;

  const luminance = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

  /**
   * Bars of one flat color along the edges, as cameras add to fit a thumbnail
   * into 160 × 120: { left, top, right, bottom } of the picture inside them.
   */
  function pictureArea(data, width, height) {
    const TOLERANCE = 12;
    /** The mean brightness of a line of pixels, or null if it isn't flat. */
    const flat = (from, step, count) => {
      let min = 255;
      let max = 0;
      let sum = 0;
      for (let k = 0; k < count; k++) {
        const v = luminance(data, (from + k * step) * 4);
        min = Math.min(min, v);
        max = Math.max(max, v);
        sum += v;
      }
      return max - min < TOLERANCE ? sum / count : null;
    };
    const row = (y) => flat(y * width, 1, width);
    const col = (x) => flat(x, width, height);
    const near = (a, b) => a !== null && b !== null && Math.abs(a - b) < TOLERANCE;
    /**
     * Bars are one color all through, and the same color on both sides. A
     * picture whose every row is flat, such as a sky or a sea in a gradient,
     * has no bars: each row differs a little from the last.
     */
    const bars = (line, size) => {
      const [first, last] = [line(0), line(size - 1)];
      if (!near(first, last)) return 0;
      let n = 0;
      while (n < size / 4 && near(line(n), first) && near(line(size - 1 - n), last)) n++;
      return n;
    };
    const v = bars(row, height);
    const h = bars(col, width);
    return { left: h, top: v, right: width - h, bottom: height - v };
  }

  /**
   * A small grayscale fingerprint of RGBA pixel data, with letterbox bars left
   * out: the picture's shape and SIGNATURE_SIZE² brightness values, normalized
   * so that brightness and contrast changes don't matter.
   */
  function signature(data, width, height) {
    const { left, top, right, bottom } = pictureArea(data, width, height);
    const w = right - left;
    const h = bottom - top;
    const n = SIGNATURE_SIZE;
    const values = new Float64Array(n * n);
    for (let gy = 0; gy < n; gy++) {
      for (let gx = 0; gx < n; gx++) {
        // The average of the pixels that fall into this cell.
        const x0 = left + Math.floor((gx * w) / n);
        const x1 = Math.max(x0 + 1, left + Math.floor(((gx + 1) * w) / n));
        const y0 = top + Math.floor((gy * h) / n);
        const y1 = Math.max(y0 + 1, top + Math.floor(((gy + 1) * h) / n));
        let sum = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += luminance(data, (y * width + x) * 4);
        values[gy * n + gx] = sum / ((x1 - x0) * (y1 - y0));
      }
    }
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const spread = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
    return { ratio: w / h, mean, spread, values: Array.from(values, (v) => (spread > 1 ? (v - mean) / spread : 0)) };
  }

  /** Do two signatures show the same picture? { same, score } with score from -1 to 1. */
  function compareSignatures(a, b) {
    const shape = Math.abs(Math.log(a.ratio / b.ratio));
    // A flat image has no pattern to compare: then its brightness decides.
    if (a.spread <= 1 || b.spread <= 1) {
      const same = shape < SAME_SHAPE && Math.abs(a.mean - b.mean) < 16;
      return { same, score: same ? 1 : 0 };
    }
    const score = a.values.reduce((sum, v, i) => sum + v * b.values[i], 0) / a.values.length;
    return { same: shape < SAME_SHAPE && score >= SAME_PICTURE, score: Math.round(score * 1000) / 1000 };
  }

  /** The signature of an image Blob, decoded without turning it (thumbnails aren't turned either). */
  async function blobSignature(scope, blob) {
    let bitmap;
    try {
      bitmap = await scope.createImageBitmap(blob, { imageOrientation: 'none' });
    } catch (err) {
      return null;
    }
    try {
      const scale = Math.min(1, 128 / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = new scope.OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, w, h);
      return signature(ctx.getImageData(0, 0, w, h).data, w, h);
    } finally {
      bitmap.close();
    }
  }

  /**
   * Compare every thumbnail with the image: [{ source, same, score }], with
   * same null where either can't be decoded.
   */
  async function compareThumbnails(scope, file, thumbnails) {
    const main = await blobSignature(scope, file);
    const out = [];
    for (const t of thumbnails) {
      const thumb = await blobSignature(scope, new scope.Blob([t.bytes], { type: t.mime || 'image/jpeg' }));
      out.push(main && thumb ? { source: t.source, ...compareSignatures(main, thumb) } : { source: t.source, same: null, score: null });
    }
    return out;
  }

  const LIST_THUMBNAIL = 96;

  /**
   * A small PNG of the image (at most `size` pixels a side, turned the way the
   * image says), for the file list; null if it can't be decoded.
   */
  async function thumbnailBlob(scope, blob, size = LIST_THUMBNAIL) {
    let bitmap;
    try {
      bitmap = await scope.createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch (err) {
      return null;
    }
    try {
      const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
      const canvas = new scope.OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return await canvas.convertToBlob({ type: 'image/png' });
    } catch (err) {
      return null;
    } finally {
      bitmap.close();
    }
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
    MAX_SIDE, GRAY_TOLERANCE, SIGNATURE_SIZE, SAME_PICTURE, SAME_SHAPE, toHex, sampleSize, summarize, canSampleBlob, sampleBlob,
    pictureArea, signature, compareSignatures, blobSignature, compareThumbnails, LIST_THUMBNAIL, thumbnailBlob,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekPixels})` });

  global.PixelPeekPixels = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
