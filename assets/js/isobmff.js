/*!
 * PixelPeek – isobmff.js
 *
 * ISO base media file format (the box structure of HEIC, HEIF and AVIF):
 *   readBoxes(bytes, start, end, budget)  the boxes in a range
 *   readMeta(bytes, meta, budget)         the image items of a 'meta' box:
 *     the primary item (pitm), items (iinf), their data (iloc, every
 *     construction method), references (iref) and properties (iprp)
 *   itemData(bytes, meta, id)             an item's bytes, from its extents
 * Every depth, count and size is bounded (see the MAX_* limits); anything
 * that doesn't fit is reported, never guessed at.
 *
 * Pure: bytes in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekIsobmff (also module.exports in Node).
 */
(function pixelPeekIsobmff(global) {
  'use strict';

  const { ascii, utf8, indexOfByte } = global.PixelPeekBytes || require('./bytes.js');

  const MAX_DEPTH = 8; // boxes inside boxes; real files need 4
  const MAX_BOXES = 10000; // per file
  const MAX_ITEMS = 4096;
  const MAX_EXTENTS = 256; // per item
  const MAX_PROPERTIES = 4096;
  const MAX_REFERENCES = 16384; // per file
  const MAX_ITEM_BYTES = 16 * 1024 * 1024; // an item's data, when it is copied
  const MAX_ITEM_HOPS = 4; // items made of other items' data (construction method 2)
  const MAX_RANGES = 4096; // pieces of one item's data, after following those hops

  class BoxError extends Error {}

  /** A count of boxes and references for one file, shared by every read. */
  const boxBudget = () => ({ boxes: MAX_BOXES, references: MAX_REFERENCES });

  /**
   * The boxes in bytes[start, end): [{ type, start, dataStart, end }].
   * `damaged` says why the walk stopped early (a box past its container, a
   * box too small for its header, or the box limit).
   */
  function readBoxes(bytes, start, end, budget = boxBudget()) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const boxes = [];
    let p = start;
    while (p + 8 <= end) {
      if (--budget.boxes < 0) return { boxes, damaged: 'too many boxes' };
      let size = view.getUint32(p);
      const type = ascii(bytes, p + 4, 4);
      let header = 8;
      if (size === 1) {
        if (p + 16 > end) return { boxes, damaged: `a cut-off "${type}" box` };
        const high = view.getUint32(p + 8);
        size = high * 2 ** 32 + view.getUint32(p + 12);
        header = 16;
      } else if (size === 0) {
        size = end - p; // to the end of its container
      }
      if (type === 'uuid') header += 16;
      if (size < header) return { boxes, damaged: `a "${type}" box smaller than its header` };
      if (size > end - p) return { boxes, damaged: `a "${type}" box longer than its container`, cut: { type, start: p } };
      boxes.push({ type, start: p, dataStart: p + header, end: p + size });
      p += size;
    }
    return { boxes, damaged: p < end && !bytes.subarray(p, end).every((b) => b === 0) ? 'a cut-off box header' : null };
  }

  /** The children of a box; `skip` bytes of its data come first (a full box's version and flags, counts). */
  function children(bytes, box, budget, depth, skip = 0) {
    if (depth > MAX_DEPTH) throw new BoxError('boxes nested too deeply');
    const found = readBoxes(bytes, box.dataStart + skip, box.end, budget);
    if (found.damaged) throw new BoxError(`${found.damaged} inside "${box.type}"`);
    return found.boxes;
  }

  /** A reader of big-endian numbers inside one box: reading past its end throws. */
  function cursor(bytes, from, to) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let p = from;
    const need = (n) => {
      if (p + n > to) throw new BoxError('a box shorter than its contents');
    };
    const c = {
      get pos() {
        return p;
      },
      left: () => to - p,
      u8() {
        need(1);
        return bytes[p++];
      },
      u16() {
        need(2);
        p += 2;
        return view.getUint16(p - 2);
      },
      u32() {
        need(4);
        p += 4;
        return view.getUint32(p - 4);
      },
      /** An unsigned number of 0, 4 or 8 bytes (iloc fields). */
      uint(n) {
        if (n === 0) return 0;
        if (n === 4) return c.u32();
        if (n === 8) {
          const high = c.u32();
          const low = c.u32();
          if (high >= 2 ** 21) throw new BoxError('a number too large to use');
          return high * 2 ** 32 + low;
        }
        throw new BoxError(`a field size of ${n} bytes`);
      },
      fourcc() {
        need(4);
        p += 4;
        return ascii(bytes, p - 4, 4);
      },
      /** A NUL-terminated UTF-8 string (or the rest of the box). */
      string() {
        const nul = indexOfByte(bytes, 0, p, to);
        const stop = nul < 0 ? to : nul;
        const s = utf8.decode(bytes.subarray(p, stop));
        p = nul < 0 ? to : nul + 1;
        return s;
      },
      skip(n) {
        need(n);
        p += n;
      },
    };
    return c;
  }

  /** A full box's version and flags, and a cursor after them. */
  function fullBox(bytes, box) {
    const c = cursor(bytes, box.dataStart, box.end);
    const version = c.u8();
    const flags = (c.u8() << 16) | (c.u8() << 8) | c.u8();
    return { version, flags, c };
  }

  /* ---------------------------------------------------------------- *
   * The boxes inside 'meta'
   * ---------------------------------------------------------------- */

  function readPitm(bytes, box) {
    const { version, c } = fullBox(bytes, box);
    return version === 0 ? c.u16() : c.u32();
  }

  function readIinf(bytes, box, budget, depth, warnings) {
    const { version, c } = fullBox(bytes, box);
    const count = version === 0 ? c.u16() : c.u32();
    const items = new Map();
    for (const infe of children(bytes, box, budget, depth, c.pos - box.dataStart)) {
      if (infe.type !== 'infe') continue;
      if (items.size >= Math.min(count, MAX_ITEMS)) {
        if (items.size >= MAX_ITEMS) warnings.push(`Only the first ${MAX_ITEMS} items were read.`);
        break;
      }
      const e = fullBox(bytes, infe);
      let item;
      if (e.version >= 2) {
        const id = e.version === 2 ? e.c.u16() : e.c.u32();
        e.c.u16(); // protection index
        const type = e.c.fourcc();
        const name = e.c.left() ? e.c.string() : '';
        item = { id, type, name, hidden: (e.flags & 1) === 1 };
        if (type === 'mime' && e.c.left()) item.contentType = e.c.string();
        if (type === 'mime' && e.c.left()) item.contentEncoding = e.c.string();
        if (type === 'uri ' && e.c.left()) item.uri = e.c.string();
      } else {
        // Versions 0 and 1 have no type: they describe a file by its MIME type.
        const id = e.c.u16();
        e.c.u16();
        const name = e.c.left() ? e.c.string() : '';
        item = { id, type: 'mime', name, hidden: false, contentType: e.c.left() ? e.c.string() : '' };
      }
      if (!items.has(item.id)) items.set(item.id, item);
    }
    return items;
  }

  /** iloc: where each item's data lies. Extents: { offset, length, index }. */
  function readIloc(bytes, box, warnings) {
    const { version, c } = fullBox(bytes, box);
    if (version > 2) throw new BoxError(`an iloc box of version ${version}`);
    const sizes = c.u16();
    const offsetSize = sizes >> 12;
    const lengthSize = (sizes >> 8) & 15;
    const baseSize = (sizes >> 4) & 15;
    const indexSize = version >= 1 ? sizes & 15 : 0;
    const count = version < 2 ? c.u16() : c.u32();
    const locations = new Map();
    for (let i = 0; i < count; i++) {
      if (i >= MAX_ITEMS) {
        warnings.push(`Only the first ${MAX_ITEMS} item locations were read.`);
        break;
      }
      const id = version < 2 ? c.u16() : c.u32();
      const method = version >= 1 ? c.u16() & 15 : 0;
      const reference = c.u16();
      const base = c.uint(baseSize);
      const extentCount = c.u16();
      if (extentCount > MAX_EXTENTS) throw new BoxError(`an item in ${extentCount} pieces`);
      const extents = [];
      for (let j = 0; j < extentCount; j++) {
        const index = indexSize ? c.uint(indexSize) : 0;
        const offset = c.uint(offsetSize);
        const length = c.uint(lengthSize);
        extents.push({ index, offset: base + offset, length });
      }
      if (!locations.has(id)) locations.set(id, { method, reference, extents });
    }
    return locations;
  }

  /** iref: references between items, { type, from, to: [] }. */
  function readIref(bytes, box, budget, depth) {
    const { version } = fullBox(bytes, box);
    const refs = [];
    for (const ref of children(bytes, box, budget, depth, 4)) {
      const c = cursor(bytes, ref.dataStart, ref.end);
      const from = version === 0 ? c.u16() : c.u32();
      const n = c.u16();
      budget.references -= n;
      if (budget.references < 0) throw new BoxError('too many item references');
      const to = [];
      for (let i = 0; i < n; i++) to.push(version === 0 ? c.u16() : c.u32());
      refs.push({ type: ref.type, from, to });
    }
    return refs;
  }

  /** iprp: the properties (ipco, numbered from 1) and which items they belong to (ipma). */
  function readIprp(bytes, box, budget, depth) {
    let properties = [];
    const associations = new Map();
    for (const child of children(bytes, box, budget, depth)) {
      if (child.type === 'ipco' && !properties.length) {
        properties = children(bytes, child, budget, depth + 1);
        if (properties.length > MAX_PROPERTIES) throw new BoxError('too many item properties');
      } else if (child.type === 'ipma') {
        const { version, flags, c } = fullBox(bytes, child);
        const count = c.u32();
        if (count > MAX_ITEMS * 4) throw new BoxError('too many property associations');
        for (let i = 0; i < count; i++) {
          const id = version < 1 ? c.u16() : c.u32();
          const n = c.u8();
          const list = associations.get(id) || [];
          for (let j = 0; j < n; j++) {
            const v = flags & 1 ? c.u16() : c.u8();
            const bits = flags & 1 ? 15 : 7;
            list.push({ index: v & ((1 << bits) - 1), essential: v >> bits === 1 });
          }
          associations.set(id, list);
        }
      }
    }
    return { properties, associations };
  }

  /**
   * The image items of a 'meta' box.
   * @returns {{ handler, primary, items: Map, locations: Map, refs: [], properties: [], associations: Map, idat, warnings: string[] }}
   * @throws {BoxError} for damage that leaves the items unknowable
   */
  function readMeta(bytes, meta, budget = boxBudget(), depth = 1) {
    const out = {
      handler: null, primary: null, items: new Map(), locations: new Map(), refs: [], properties: [], associations: new Map(), idat: null, warnings: [],
    };
    for (const box of children(bytes, meta, budget, depth, 4)) {
      try {
        if (box.type === 'hdlr') out.handler = ascii(bytes, box.dataStart + 8, 4);
        else if (box.type === 'pitm') out.primary = readPitm(bytes, box);
        else if (box.type === 'iinf') out.items = readIinf(bytes, box, budget, depth + 1, out.warnings);
        else if (box.type === 'iloc') out.locations = readIloc(bytes, box, out.warnings);
        else if (box.type === 'iref') out.refs = readIref(bytes, box, budget, depth + 1);
        else if (box.type === 'iprp') Object.assign(out, readIprp(bytes, box, budget, depth + 1));
        else if (box.type === 'idat') out.idat = { start: box.dataStart, end: box.end };
      } catch (err) {
        if (!(err instanceof BoxError)) throw err;
        out.warnings.push(`The "${box.type}" box could not be read (${err.message}).`);
      }
    }
    return out;
  }

  /** The properties of an item, in order: [{ box, essential }]. */
  function propertiesOf(meta, id) {
    return (meta.associations.get(id) || [])
      .filter((a) => a.index > 0 && a.index <= meta.properties.length)
      .map((a) => ({ box: meta.properties[a.index - 1], essential: a.essential }));
  }

  // References by item, built once per meta box: files can have thousands of items.
  const refIndexes = new WeakMap();
  function refIndex(meta) {
    let index = refIndexes.get(meta);
    if (!index) {
      index = { from: new Map(), to: new Map() };
      const add = (map, key, value) => (map.get(key) || map.set(key, []).get(key)).push(value);
      for (const r of meta.refs) {
        for (const t of r.to) {
          add(index.from, `${r.type} ${r.from}`, t);
          add(index.to, `${r.type} ${t}`, r.from);
        }
      }
      refIndexes.set(meta, index);
    }
    return index;
  }

  /** Items `id` refers to with references of `type`. */
  const refsFrom = (meta, id, type) => refIndex(meta).from.get(`${type} ${id}`) || [];
  /** Items that refer to `id` with references of `type`. */
  const refsTo = (meta, id, type) => refIndex(meta).to.get(`${type} ${id}`) || [];

  /**
   * Where an item's data lies, as [{ start, end }] ranges of the file, or a
   * reason it can't be found. Construction methods: 0 file offsets, 1 inside
   * idat, 2 inside other items (through 'iloc' references).
   */
  function itemRanges(bytes, meta, id, hops = 0) {
    const loc = meta.locations.get(id);
    if (!loc) return { error: 'no location' };
    if (loc.reference !== 0) return { error: 'data in another file' };
    if (hops > MAX_ITEM_HOPS) return { error: 'items made of items too many times over' };
    const ranges = [];
    for (const e of loc.extents) {
      let from;
      let to;
      if (loc.method === 0) {
        from = 0;
        to = bytes.length;
      } else if (loc.method === 1) {
        if (!meta.idat) return { error: 'no idat box' };
        ({ start: from, end: to } = meta.idat);
      } else if (loc.method === 2) {
        const source = refsFrom(meta, id, 'iloc')[(e.index || 1) - 1];
        if (source === undefined || source === id) return { error: 'a missing source item' };
        const inner = itemRanges(bytes, meta, source, hops + 1);
        if (inner.error) return inner;
        // A piece of the source item's data, which may itself be in pieces.
        const total = inner.ranges.reduce((n, r) => n + r.end - r.start, 0);
        const length = e.length || total - e.offset;
        if (e.offset + length > total || length < 0) return { error: 'data outside its source item' };
        let skip = e.offset;
        let left = length;
        for (const r of inner.ranges) {
          const size = r.end - r.start;
          if (skip >= size) {
            skip -= size;
            continue;
          }
          const take = Math.min(size - skip, left);
          ranges.push({ start: r.start + skip, end: r.start + skip + take });
          if (ranges.length > MAX_RANGES) return { error: 'data in too many pieces' };
          left -= take;
          skip = 0;
          if (!left) break;
        }
        continue;
      } else {
        return { error: `construction method ${loc.method}` };
      }
      const start = from + e.offset;
      const end = e.length ? start + e.length : to;
      if (start > to || end > to || end < start) return { error: 'data outside the file' };
      ranges.push({ start, end });
    }
    return { ranges, size: ranges.reduce((n, r) => n + r.end - r.start, 0) };
  }

  /** An item's data, copied, up to `max` bytes; or { error }. */
  function itemData(bytes, meta, id, max = MAX_ITEM_BYTES) {
    const found = itemRanges(bytes, meta, id);
    if (found.error) return found;
    if (found.size > max) return { error: 'too large to read' };
    const data = new Uint8Array(found.size);
    let o = 0;
    for (const r of found.ranges) {
      data.set(bytes.subarray(r.start, r.end), o);
      o += r.end - r.start;
    }
    return { data };
  }

  const api = {
    MAX_DEPTH, MAX_BOXES, MAX_ITEMS, MAX_EXTENTS, MAX_PROPERTIES, MAX_REFERENCES, MAX_ITEM_BYTES, MAX_ITEM_HOPS, MAX_RANGES, BoxError,
    boxBudget, readBoxes, children, cursor, fullBox, readMeta, propertiesOf, refsFrom, refsTo, itemRanges, itemData,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekIsobmff})` });

  global.PixelPeekIsobmff = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
