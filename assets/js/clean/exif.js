/*!
 * PixelPeek – clean/exif.js
 *
 * Removes tags from an EXIF block (a TIFF structure) for the cleaners.
 *
 * It edits in place instead of rebuilding: kept values stay where they are,
 * because maker notes hold offsets into the block that moving data would
 * break. A removed entry leaves its directory and its value is overwritten
 * with zeros; a removed directory (GPS, the thumbnail's IFD1) is zeroed
 * whole. The block then ends after the last thing kept, which drops a
 * thumbnail stored at the end. Anything unclear makes it refuse.
 *
 * Pure. Global: PixelPeekCleanExif (also module.exports in Node).
 */
(function pixelPeekCleanExif(global) {
  'use strict';

  const Exif = global.PixelPeekExif || require('../exif.js');

  const TYPE_SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];
  const MAX_ENTRIES = 1024;
  const POINTERS = { 0x8769: 'exif', 0x8825: 'gps', 0xa005: 'interop' };
  const THUMBNAIL_TAGS = [0x0201, 0x0202];
  const ORIENTATION = 0x0112;

  class CleanRefused extends Error {
    constructor(message) {
      super(message);
      this.name = 'CleanRefused';
    }
  }
  const refuse = (why) => {
    throw new CleanRefused(`The EXIF data is unclear (${why}), so the file was left as it is.`);
  };

  /** Directory names for the report. */
  const IFD_NAMES = { ifd0: Exif.IFD0_TAGS, exif: Exif.EXIF_TAGS, gps: Exif.GPS_TAGS, interop: {}, ifd1: Exif.IFD0_TAGS };
  const tagName = (ifd, tag) => IFD_NAMES[ifd][tag] || `tag 0x${tag.toString(16).padStart(4, '0')}`;

  /** Read the directories: entries with where their values live. Refuses on anything odd. */
  function readStructure(bytes) {
    if (bytes.length < 8) refuse('too short');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const order = view.getUint16(0);
    const le = order === 0x4949 ? true : order === 0x4d4d ? false : refuse('byte order');
    if (view.getUint16(2, le) !== 42) refuse('identifier');
    const u16 = (o) => view.getUint16(o, le);
    const u32 = (o) => view.getUint32(o, le);
    const seen = new Set();

    function readIfd(name, offset) {
      if (offset < 8 || offset + 6 > bytes.length || seen.has(offset)) refuse(`${name} directory`);
      seen.add(offset);
      const count = u16(offset);
      if (count > MAX_ENTRIES || offset + 2 + count * 12 + 4 > bytes.length) refuse(`${name} directory size`);
      const entries = [];
      for (let i = 0; i < count; i++) {
        const at = offset + 2 + i * 12;
        const tag = u16(at);
        const type = u16(at + 2);
        const n = u32(at + 4);
        if (!TYPE_SIZES[type]) refuse(`type ${type} in ${name}`);
        const size = TYPE_SIZES[type] * n;
        const valueAt = size <= 4 ? null : u32(at + 8);
        if (valueAt !== null && (valueAt < 8 || valueAt + size > bytes.length)) refuse(`a value outside the block in ${name}`);
        entries.push({ tag, type, count: n, at, size, valueAt, pointer: POINTERS[tag] || null, value: n === 1 && size <= 4 ? (type === 3 ? u16(at + 8) : u32(at + 8)) : null });
      }
      return { name, offset, count, entries, next: u32(offset + 2 + count * 12) };
    }

    const ifds = [readIfd('ifd0', u32(4))];
    for (let i = 0; i < ifds.length; i++) {
      for (const e of ifds[i].entries) {
        if (e.pointer && i === (e.pointer === 'interop' ? ifds.findIndex((d) => d.name === 'exif') : 0)) {
          if (e.value === null) refuse(`the ${e.pointer} pointer`);
          ifds.push(readIfd(e.pointer, e.value));
        }
      }
    }
    const ifd0 = ifds[0];
    if (ifd0.next) {
      const ifd1 = readIfd('ifd1', ifd0.next);
      if (ifd1.next) refuse('more than one thumbnail directory');
      ifds.push(ifd1);
    }
    return { le, ifds, u32 };
  }

  /** The thumbnail data that IFD1 points at, if any: [start, end). */
  function thumbnailRange(ifd1) {
    const get = (tag) => ifd1.entries.find((e) => e.tag === tag);
    const at = get(0x0201);
    const length = get(0x0202);
    if (!at || !length || at.value === null || length.value === null) return null;
    return [at.value, at.value + length.value];
  }

  /**
   * Remove tags from an EXIF block.
   * @param {Uint8Array} bytes the TIFF structure (without "Exif\0\0")
   * @param {(ifd: string, tag: number) => boolean} remove which tags go; ifd is
   *   'ifd0', 'exif', 'gps', 'interop' or 'ifd1'. Removing every tag of a
   *   directory removes the directory; removing any tag of IFD1 removes the thumbnail.
   * @returns {{ bytes: Uint8Array, removed: string[], left: { ifd, tag }[] }}
   *   `left` lists what remains, so callers can tell whether anything but structure is left.
   */
  function removeTags(bytes, remove) {
    const { le, ifds } = readStructure(bytes);
    const out = Uint8Array.from(bytes);
    const view = new DataView(out.buffer);
    const removed = [];
    const left = [];
    const keptRanges = [[0, 8]];
    const zeroRanges = [];

    // Which directories survive: a sub-directory goes when all its tags do.
    const fate = new Map();
    for (const ifd of ifds.slice().reverse()) {
      const keep = ifd.entries.filter((e) => {
        if (e.pointer) return fate.get(e.pointer) === true;
        return !remove(ifd.name, e.tag);
      });
      const thumbGone = ifd.name === 'ifd1' && keep.length !== ifd.entries.length;
      fate.set(ifd.name, keep.length > 0 && !thumbGone);
      ifd.keep = thumbGone ? [] : keep;
    }

    for (const ifd of ifds) {
      const kept = fate.get(ifd.name);
      const tableEnd = ifd.offset + 2 + ifd.count * 12 + 4;
      for (const e of ifd.entries) {
        const stays = kept && ifd.keep.includes(e);
        if (!stays && !e.pointer) removed.push(ifd.name === 'ifd1' ? 'thumbnail tags' : tagName(ifd.name, e.tag));
        if (e.valueAt !== null) (stays ? keptRanges : zeroRanges).push([e.valueAt, e.valueAt + e.size]);
        if (stays && !e.pointer) left.push({ ifd: ifd.name, tag: e.tag });
      }
      if (!kept) {
        zeroRanges.push([ifd.offset, tableEnd]);
        continue;
      }
      // Rewrite the table with the kept entries, in their order, then the next pointer.
      const entries = ifd.keep.map((e) => out.slice(e.at, e.at + 12));
      out.fill(0, ifd.offset, tableEnd); // the table shrinks: what it no longer uses becomes zeros
      view.setUint16(ifd.offset, entries.length, le);
      entries.forEach((entry, i) => out.set(entry, ifd.offset + 2 + i * 12));
      const nextAt = ifd.offset + 2 + entries.length * 12;
      const next = ifd.name === 'ifd0' && fate.get('ifd1') ? ifds.find((d) => d.name === 'ifd1').offset : 0;
      view.setUint32(nextAt, next, le);
      keptRanges.push([ifd.offset, nextAt + 4]);
    }

    const ifd1 = ifds.find((d) => d.name === 'ifd1');
    const thumb = ifd1 && thumbnailRange(ifd1);
    if (thumb) {
      if (thumb[0] < 8 || thumb[1] > bytes.length) refuse('the thumbnail lies outside the block');
      if (fate.get('ifd1')) keptRanges.push(thumb);
      else {
        zeroRanges.push(thumb);
        removed.push(`thumbnail (${thumb[1] - thumb[0]} bytes)`);
      }
    }
    // Pointers of directories that went are already gone with their entries above.

    // Shared bytes are a sign of a damaged or crafted block: removed data may not
    // overlap kept data, and no kept value may sit inside a table being rewritten.
    const overlaps = (a, b) => a[0] < b[1] && b[0] < a[1];
    const tables = ifds.map((d) => [d.offset, d.offset + 2 + d.count * 12 + 4]);
    for (const z of zeroRanges) if (keptRanges.some((k) => overlaps(z, k))) refuse('removed and kept data share bytes');
    for (const ifd of ifds) {
      for (const e of ifd.keep || []) {
        if (e.valueAt !== null && tables.some((t) => overlaps([e.valueAt, e.valueAt + e.size], t))) refuse('a value inside a directory');
      }
    }
    if (thumb && fate.get('ifd1') && tables.some((t) => overlaps(thumb, t))) refuse('the thumbnail overlaps a directory');
    for (const [zs, ze] of zeroRanges) out.fill(0, zs, ze);
    const end = Math.max(...keptRanges.map(([, e]) => e));
    return { bytes: out.slice(0, end), removed: [...new Set(removed)], left };
  }

  /*
   * Which tags each option removes. Tags in no group are structure (size,
   * resolution, versions) and stay. "camera" also takes the capture settings
   * (exposure, lens, flash…) and maker notes, the camera's own data.
   */
  const GROUPS = {
    dates: { ifd0: [0x0132], exif: [0x9003, 0x9004, 0x9010, 0x9011, 0x9012, 0x9290, 0x9291, 0x9292], gps: [0x07, 0x1d] },
    owner: { ifd0: [0x013b, 0x8298, 0x9c9d], exif: [0xa430] },
    software: { ifd0: [0x0131, 0x013c, 0x000b], exif: [0xa420] },
    text: { ifd0: [0x010d, 0x010e, 0x9c9b, 0x9c9c, 0x9c9e, 0x9c9f, 0x83bb, 0x4746, 0x4749], exif: [0x9286] },
    camera: { ifd0: [0x010f, 0x0110] },
    orientation: { ifd0: [ORIENTATION] },
    colorProfile: { ifd0: [0x8773, 0x013e, 0x013f, 0x0211, 0x0213, 0x0214], exif: [0xa001] },
  };
  // Structure that describes the image itself; never removed.
  const STRUCTURE = {
    ifd0: [0x00fe, 0x0100, 0x0101, 0x0102, 0x0103, 0x0106, 0x0111, 0x0115, 0x0116, 0x0117, 0x011a, 0x011b, 0x011c, 0x0128, 0x0152, 0x0153],
    exif: [0x9000, 0xa000, 0x9101, 0xa002, 0xa003],
  };
  const inGroup = (group, ifd, tag) => !!(GROUPS[group][ifd] && GROUPS[group][ifd].includes(tag));

  /** The tags `options` remove, as a test for removeTags. */
  function remover(options) {
    return (ifd, tag) => {
      if (ifd === 'gps') return !!options.location || (!!options.dates && inGroup('dates', 'gps', tag));
      if (ifd === 'ifd1') return !!options.thumbnails;
      if (ifd === 'interop') return !!options.colorProfile;
      for (const group of Object.keys(GROUPS)) if (inGroup(group, ifd, tag)) return !!options[group];
      if (STRUCTURE[ifd] && STRUCTURE[ifd].includes(tag)) return false;
      // Everything else in the EXIF directory is a capture setting; in IFD0, a description.
      return ifd === 'exif' ? !!options.camera : !!options.text;
    };
  }

  /** Is this tag only structure, color or orientation, which say nothing about anyone? */
  const isNeutral = ({ ifd, tag }) => (STRUCTURE[ifd] || []).includes(tag) || inGroup('colorProfile', ifd, tag) || inGroup('orientation', ifd, tag) || ifd === 'interop';

  /**
   * Clean an EXIF block for `options`. When nothing but structure would be
   * left, it becomes a minimal block with only the orientation, or goes
   * entirely when there is no orientation to keep.
   * @returns {{ bytes: Uint8Array|null, removed: string[] }}
   */
  function cleanExifBlock(bytes, options) {
    const result = removeTags(bytes, remover(options));
    if (!result.removed.length) return { bytes, removed: [] };
    if (result.left.every(isNeutral)) {
      const orientation = options.orientation ? null : orientationOf(bytes);
      const { le } = readStructure(bytes);
      return { bytes: orientation ? orientationOnly(orientation, le) : null, removed: result.removed, minimal: !!orientation };
    }
    return result;
  }

  /** A minimal EXIF block holding only the orientation, for when everything else is removed. */
  function orientationOnly(orientation, littleEndian = false) {
    const out = new Uint8Array(8 + 2 + 12 + 4);
    const view = new DataView(out.buffer);
    out.set(littleEndian ? [0x49, 0x49] : [0x4d, 0x4d], 0);
    view.setUint16(2, 42, littleEndian);
    view.setUint32(4, 8, littleEndian);
    view.setUint16(8, 1, littleEndian);
    view.setUint16(10, ORIENTATION, littleEndian);
    view.setUint16(12, 3, littleEndian);
    view.setUint32(14, 1, littleEndian);
    view.setUint16(18, orientation, littleEndian);
    return out;
  }

  /** The orientation (1-8) an EXIF block holds, or null. */
  function orientationOf(bytes) {
    try {
      const { ifds } = readStructure(bytes);
      const e = ifds[0].entries.find((x) => x.tag === ORIENTATION && x.type === 3);
      return e && e.value >= 1 && e.value <= 8 ? e.value : null;
    } catch (err) {
      return null;
    }
  }

  const api = {
    CleanRefused, POINTERS, THUMBNAIL_TAGS, ORIENTATION, GROUPS, STRUCTURE, readStructure, removeTags, remover, cleanExifBlock, orientationOnly, orientationOf,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekCleanExif})` });

  global.PixelPeekCleanExif = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
