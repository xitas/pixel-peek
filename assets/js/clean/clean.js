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

  const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  /**
   * What the options would remove from this file, in a few words each:
   * { items: ['GPS location', 'camera serial number', '2 dates', …], text: 'Will remove: …' }.
   * `checks` are the hidden-data checks (for unknown segments and data after
   * the end); without `result` (several files) the chosen options are named.
   */
  function previewRemoval(result, options, checks = {}) {
    const on = (k) => !!options[k];
    if (!ALL.some(on)) return { items: [], text: 'Nothing is selected to remove.' };
    if (!result) {
      const names = OPTIONS.filter((o) => on(o.key)).map((o) => o.label.toLowerCase());
      return { items: names, text: `Will remove from every file: ${names.join(', ')}.` };
    }
    const f = result.exif ? result.exif.fields : {};
    const xmp = (key) => !!(result.xmp && result.xmp.fields.some((x) => x.key === key));
    const iptc = result.iptc ? result.iptc.fields : {};
    const text = (pattern) => result.text.filter((t) => pattern.test(t.key)).length;
    const items = [];
    if (on('location')) {
      if (result.gps && result.gps.coordinates) items.push('GPS location');
      else if (result.gps) items.push('GPS data');
      if (iptc.city || iptc.region || iptc.country || iptc.location) items.push('place names');
    }
    if (on('camera')) {
      const serials = [f.bodySerialNumber, f.lensSerialNumber].filter(Boolean).length;
      if (serials) items.push(serials === 1 ? 'camera serial number' : count(serials, 'serial number'));
      if (f.make || f.model || f.lensModel || xmp('tiff:Make') || xmp('tiff:Model')) items.push('camera make and model');
      if (result.exif && result.exif.hasMakerNote) items.push('maker notes');
    }
    if (on('dates')) {
      const dates = [f.dateTaken, f.dateDigitized, f.dateModified, result.gps && result.gps.timestamp, xmp('xmp:CreateDate'), xmp('xmp:ModifyDate'),
        xmp('photoshop:DateCreated'), iptc.dateCreated, result.encoding.some(([k]) => k === 'Last modified (tIME)'), text(/^(creation time|date)$/i)].filter(Boolean).length;
      if (dates) items.push(count(dates, 'date'));
    }
    if (on('owner')) {
      const names = [f.artist, f.copyright, f.cameraOwner, xmp('dc:creator'), xmp('dc:rights'), xmp('photoshop:Credit'), iptc.creator, iptc.credit, iptc.copyright,
        text(/^(author|copyright|creator|artist|owner)$/i)].filter(Boolean).length;
      if (names) items.push(count(names, 'name'));
    }
    if (on('software')) {
      if (f.software || f.hostComputer || xmp('xmp:CreatorTool') || text(/^software$/i)) items.push('editing software');
      const h = result.xmp && result.xmp.history;
      if (h && (h.events || h.photoshopHistory || h.ids.length)) items.push('edit history');
    }
    if (on('thumbnails')) {
      if (result.thumbnails.length) items.push(count(result.thumbnails.length, 'thumbnail'));
      const extra = (result.multiPicture || []).length - 1;
      if (extra > 0) items.push(count(extra, 'extra image'));
    }
    if (on('text')) {
      const texts = [f.description, f.userComment, f.keywords, iptc.title, iptc.caption, iptc.keywords, iptc.instructions, xmp('dc:title'), xmp('dc:description'), xmp('dc:subject')].filter(Boolean).length
        + result.text.filter((t) => !/^(author|copyright|creator|artist|owner|software|creation time|date)$/i.test(t.key)).length;
      if (texts) items.push(count(texts, 'comment or caption', 'comments and captions'));
    }
    if (on('xmp') && result.xmp) items.push('the XMP packet');
    if (on('unknown') && checks.hidden && checks.hidden.unknown.length) items.push(count(checks.hidden.unknown.length, 'unrecognized segment'));
    if (on('trailing') && checks.hidden && checks.hidden.trailing) items.push('data after the end of the image');
    if (on('colorProfile') && result.icc) items.push('the color profile');
    if (on('orientation') && result.exif && result.exif.orientation) items.push('the orientation');
    return { items, text: items.length ? `Will remove: ${items.join(', ')}.` : 'None of the selected details are in this file.' };
  }

  /** "photo.jpg" → "photo-clean.jpg". */
  function cleanName(name) {
    const m = /^(.*?)(\.[^.]*)?$/.exec(name || 'image');
    return `${m[1] || 'image'}-clean${m[2] || ''}`;
  }

  const api = {
    OPTIONS, ALL, PRESETS, KEEP_BY_DEFAULT, CLEANABLE, CleanRefused, notCleanable, previewRemoval, optionsFor, presetOf, cleanFile, cleanName,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekClean})` });

  global.PixelPeekClean = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
