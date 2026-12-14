/*!
 * PixelPeek – clean/clean.js
 *
 * The Remove metadata options, the presets, and cleanFile(), which hands a
 * file to the cleaner for its format and checks the result before trusting
 * it: the cleaned file is parsed again, and if it reads worse than the
 * original, the file is refused rather than risk a broken one.
 *
 * Pure. Global: PixelPeekClean (also module.exports in Node).
 */
(function pixelPeekClean(global) {
  'use strict';

  const { detectFormat, analyze } = global.PixelPeekMetadata || require('../metadata.js');
  const { CleanRefused } = global.PixelPeekCleanExif || require('./exif.js');
  const { cleanJpeg } = global.PixelPeekCleanJpeg || require('./jpeg.js');
  const { cleanPng } = global.PixelPeekCleanPng || require('./png.js');
  const { cleanWebp } = global.PixelPeekCleanWebp || require('./webp.js');
  const { cleanGif } = global.PixelPeekCleanGif || require('./gif.js');

  /** The checkboxes, in order. `on` is the default. */
  const OPTIONS = [
    { key: 'location', label: 'Location', on: true, hint: 'GPS position, and place names in XMP and IPTC' },
    { key: 'camera', label: 'Camera and serial numbers', on: true, hint: 'Make, model, lens, serial numbers, capture settings and maker notes' },
    { key: 'dates', label: 'Dates', on: true, hint: 'When it was taken, digitized and changed' },
    { key: 'owner', label: 'Owner, author and copyright', on: true, hint: 'Names of the owner, artist, author and rights holder' },
    { key: 'software', label: 'Software and edit history', on: true, hint: 'Programs, edit history and document IDs' },
    { key: 'thumbnails', label: 'Thumbnails and extra images', on: true, hint: 'Small copies and extra pictures, such as depth maps' },
    { key: 'text', label: 'Comments and text', on: true, hint: 'Comments, captions, titles, descriptions and keywords' },
    { key: 'xmp', label: 'XMP', on: true, hint: 'The whole XMP packet; otherwise it is only cleaned of the details above' },
    { key: 'unknown', label: 'Unrecognized segments and chunks', on: true, hint: "Data PixelPeek doesn't know, which can hold anything" },
    { key: 'trailing', label: 'Data after the end of the image', on: true, hint: 'Anything stored after the image ends' },
    { key: 'colorProfile', label: 'Color profile', on: false, hint: 'Off by default: removing it can change how colors look' },
    { key: 'orientation', label: 'Orientation', on: false, hint: 'Off by default: without it the image can show sideways' },
  ];

  const ALL = OPTIONS.map((o) => o.key);
  const KEEP_BY_DEFAULT = ['colorProfile', 'orientation'];
  const PRESETS = {
    location: { label: 'Remove location only', keys: ['location'] },
    personal: { label: 'Remove personal details', keys: ['location', 'camera', 'dates', 'owner', 'software', 'thumbnails', 'text'] },
    everything: { label: 'Remove everything', keys: ALL.filter((k) => !KEEP_BY_DEFAULT.includes(k)) },
  };

  /** Options as { key: true/false }, from a preset name or the defaults. */
  function optionsFor(preset) {
    const on = preset ? PRESETS[preset].keys : OPTIONS.filter((o) => o.on).map((o) => o.key);
    return Object.fromEntries(ALL.map((k) => [k, on.includes(k)]));
  }

  /** The preset these options match, or null. */
  function presetOf(options) {
    return Object.keys(PRESETS).find((p) => ALL.every((k) => !!options[k] === PRESETS[p].keys.includes(k))) || null;
  }

  const CLEANERS = { jpeg: cleanJpeg, png: cleanPng, webp: cleanWebp, gif: cleanGif };
  const CLEANABLE = Object.keys(CLEANERS);

  /** Why a file can't be cleaned, or null if it can. */
  function notCleanable(kind, format = kind && kind.toUpperCase()) {
    if (CLEANERS[kind]) return null;
    if (kind === 'tiff') return "Cleaning TIFF files isn't supported yet";
    // Their items say where their data lies: removing any of it means rewriting those offsets.
    if (kind === 'heic' || kind === 'avif') return `Cleaning ${format} files isn't supported yet: it means rewriting where each part of the file lies`;
    return 'Only JPEG, PNG, WebP and GIF files can be cleaned';
  }

  /** Warnings that mean a file can't be read properly. */
  const damage = (result) => result.warnings.filter((w) => /truncated|could not be read|missing|Unexpected/i.test(w));

  /**
   * Clean a file.
   * @param {Uint8Array} bytes the whole file
   * @param {object} options as optionsFor() returns
   * @returns {Promise<{ bytes: Uint8Array, removed: string[], saved: number }>}
   * @throws {CleanRefused} for TIFF, unsupported or unclear files, and when nothing was selected
   */
  async function cleanFile(bytes, options) {
    const kind = detectFormat(bytes);
    const why = notCleanable(kind);
    if (why) throw new CleanRefused(['tiff', 'heic', 'avif'].includes(kind) ? `${why}, so nothing was changed.` : `${why}.`);
    if (!ALL.some((k) => options[k])) throw new CleanRefused('Nothing is selected to remove.');
    const before = await analyze(bytes.slice().buffer);
    const { bytes: cleaned, removed } = await CLEANERS[kind](bytes, options);
    // The cleaned file must read at least as well as the original.
    let after;
    try {
      after = await analyze(cleaned.slice().buffer);
    } catch (err) {
      throw new CleanRefused("The cleaned file couldn't be read back, so the original was left as it is.");
    }
    const newDamage = damage(after).filter((w) => !damage(before).includes(w));
    if (newDamage.length || after.width !== before.width || after.height !== before.height || after.format !== before.format) {
      throw new CleanRefused("The cleaned file didn't read back like the original, so the original was left as it is.");
    }
    return { bytes: cleaned, removed, saved: bytes.length - cleaned.length };
  }

  /** "photo.jpg" → "photo-clean.jpg". */
  function cleanName(name) {
    const m = /^(.*?)(\.[^.]*)?$/.exec(name || 'image');
    return `${m[1] || 'image'}-clean${m[2] || ''}`;
  }

  const api = {
    OPTIONS, ALL, PRESETS, KEEP_BY_DEFAULT, CLEANABLE, CleanRefused, notCleanable, optionsFor, presetOf, cleanFile, cleanName,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekClean})` });

  global.PixelPeekClean = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
