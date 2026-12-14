'use strict';
/*
 * Real, decodable test images, encoded by sharp (libvips) at test time, so
 * cleaning can be checked against a real decoder: valid files, identical pixels.
 */
const sharp = require('sharp');

/** RGB(A) pixels with detail in them: gradients, a block and noise, so a crop shows. */
function pixels(width, height, channels = 3, seed = 1) {
  const data = Buffer.alloc(width * height * channels);
  let s = seed;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      s = (s * 1103515245 + 12345) >>> 0;
      const i = (y * width + x) * channels;
      const block = x > width * 0.6 && y < height * 0.4;
      data[i] = block ? 240 : (x * 255) / width;
      data[i + 1] = block ? 40 : (y * 255) / height;
      data[i + 2] = ((x + y) * 2 + (s >>> 28)) & 255;
      if (channels === 4) data[i + 3] = x < 4 ? 128 : 255;
    }
  }
  return data;
}

const raw = (width, height, channels = 3, seed) => sharp(pixels(width, height, channels, seed), { raw: { width, height, channels } });

const encode = {
  jpeg: (w = 96, h = 64, options = {}) => raw(w, h).jpeg({ quality: 85, ...options }).toBuffer(),
  png: (w = 48, h = 32) => raw(w, h, 4).png().toBuffer(),
  webp: (w = 48, h = 32) => raw(w, h).webp({ quality: 80 }).toBuffer(),
  webpLossless: (w = 48, h = 32) => raw(w, h, 4).webp({ lossless: true }).toBuffer(),
  tiff: (w = 32, h = 24) => raw(w, h).tiff().toBuffer(),
  /** AVIF (lossless, so decoding is exact) with EXIF, XMP and an ICC profile when given. */
  avif: (w = 48, h = 32, { alpha = false, exif = null, xmp = null, icc = null } = {}) => {
    let img = raw(w, h, alpha ? 4 : 3);
    if (exif) img = img.withExif(exif);
    if (xmp) img = img.withXmp(xmp);
    if (icc) img = img.withIccProfile(icc);
    return img.avif({ lossless: true, effort: 0 }).toBuffer();
  },
  /** An animation of `frames` frames, each a different picture. */
  animated: async (format, frames = 3, w = 24, h = 16) => {
    const pngs = await Promise.all(Array.from({ length: frames }, (_, i) => raw(w, h, 4, i + 1).png().toBuffer()));
    const options = { loop: 0, delay: new Array(frames).fill(100), ...(format === 'webp' ? { lossless: true } : {}) };
    return sharp(pngs, { join: { animated: true } }).toFormat(format, options).toBuffer();
  },
};

/** Decoded pixels of every frame: what "the image is unchanged" means. */
async function decode(bytes) {
  const img = sharp(Buffer.from(bytes), { animated: true });
  const meta = await img.metadata();
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  return { pages: meta.pages || 1, width: info.width, height: info.height, channels: info.channels, data };
}

/** Bytes of a Node Buffer as a plain Uint8Array (copied, so its buffer is its own). */
const u8 = (buffer) => Uint8Array.from(buffer);

module.exports = { sharp, pixels, encode, decode, u8 };
