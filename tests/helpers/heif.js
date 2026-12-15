'use strict';
/*
 * Synthetic HEIF files (HEIC and AVIF) with the real box structure: ftyp,
 * meta (hdlr, pitm, iinf, iloc, iref, iprp, idat) and mdat. Image items hold
 * placeholder data (the parser only reads the structure); Exif and XMP items
 * hold real metadata. No HEIC files of unclear license are needed.
 */
const I = require('./images.js');

const { concat, be16, be32 } = I;
const text = (s) => I.bytes(s);

/** A box: size, type, then its parts. */
const box = (type, ...parts) => {
  const body = concat(parts);
  return concat(be32(8 + body.length), text(type), body);
};
/** A full box: version and flags first. */
const full = (type, version, flags, ...parts) => box(type, [version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255], ...parts);
/** A NUL-terminated string. */
const cstr = (s) => concat(I.utf8(s), 0);

/** Item properties. */
const prop = {
  ispe: (w, h) => full('ispe', 0, 0, be32(w), be32(h)),
  pixi: (bits) => full('pixi', 0, 0, bits.length, bits),
  hvcC: ({ chroma = 1, bits = 8 } = {}) => box('hvcC', [1, 1], be32(0x60000000), new Uint8Array(6), [90], be16(0xf000), [0xfc], [0xfc | chroma], [0xf8 | (bits - 8)], [0xf8 | (bits - 8)], be16(0), [0x0f], [0]),
  av1C: ({ bits = 8, monochrome = false, x = 1, y = 1 } = {}) =>
    box('av1C', [0x81, 0x00, (bits > 8 ? 0x40 : 0) | (bits === 12 ? 0x20 : 0) | (monochrome ? 0x10 : 0) | (x << 3) | (y << 2)], [0]),
  nclx: (primaries = 1, transfer = 13, matrix = 6, fullRange = true) => box('colr', 'nclx', be16(primaries), be16(transfer), be16(matrix), [fullRange ? 0x80 : 0]),
  icc: (profile) => box('colr', 'prof', profile),
  irot: (angle) => box('irot', [angle]),
  imir: (axis) => box('imir', [axis]),
  auxC: (type) => full('auxC', 0, 0, cstr(type)),
};

const ALPHA = 'urn:mpeg:mpegB:cicp:systems:auxiliary:alpha';
const DEPTH = 'urn:mpeg:hevc:2015:auxid:2';
const GAIN_MAP = 'urn:com:apple:photo:2020:aux:hdrgainmap';

/** An Exif item's data: the offset of the TIFF header (after these 4 bytes), then "Exif\0\0" and TIFF. */
const exifItem = (tiffBytes, { prefix = true } = {}) => concat(be32(prefix ? 6 : 0), prefix ? 'Exif\0\0' : null, tiffBytes);

/**
 * A whole file.
 *   items: [{ id, type, name, hidden, contentType, data, props: [box], essential: [bool],
 *             method: 0 (mdat, default) | 1 (idat) | 2 (other items), pieces: n, base: bool,
 *             extents: [{ index, offset, length }] (method 2) }]
 *   refs: [{ type, from, to: [] }]
 *   options: ilocVersion (0, 1 or 2), infeVersion (2 or 3), wideIds (iref v1, ipma v1), wideIndexes (ipma flag 1),
 *            sizes (offset and length sizes), extra top-level boxes after mdat
 */
function heif({ brand = 'heic', compatible = ['mif1', 'heic'], primary = 1, items = [], refs = [], ilocVersion = 1, infeVersion = 2, wideIds = false, wideIndexes = false, sizes = 4, after = [], before = [], handler = 'pict', largeMdat = false } = {}) {
  const ftyp = box('ftyp', brand, be32(0), compatible.map(text));
  // Properties: one ipco list, each item pointing at its own.
  const properties = [];
  const ipmaEntries = [];
  for (const item of items) {
    const indexes = (item.props || []).map((p) => {
      properties.push(p);
      return properties.length;
    });
    const entry = (n, i) => (wideIndexes ? be16(((item.essential || [])[i] ? 0x8000 : 0) | n) : ((item.essential || [])[i] ? 0x80 : 0) | n);
    if (indexes.length) ipmaEntries.push(concat(wideIds ? be32(item.id) : be16(item.id), indexes.length, indexes.map(entry)));
  }
  const idatParts = [];
  let idatLength = 0;
  const mdatParts = [];
  let mdatLength = 0;
  const placed = new Map();
  for (const item of items) {
    const data = I.bytes(item.data || new Uint8Array(0));
    if ((item.method || 0) === 1) {
      placed.set(item.id, { at: idatLength });
      idatParts.push(data);
      idatLength += data.length;
    } else if ((item.method || 0) === 0) {
      placed.set(item.id, { at: mdatLength });
      mdatParts.push(data);
      mdatLength += data.length;
    }
  }
  const field = (n, size) => (size === 8 ? concat(be32(0), be32(n)) : size === 4 ? be32(n) : null);
  const iloc = (mdatStart) => {
    const entries = items.filter((it) => it.data !== undefined || it.extents).map((item) => {
      const method = item.method || 0;
      const data = I.bytes(item.data || new Uint8Array(0));
      let base = 0;
      let extents;
      if (method === 2) {
        extents = item.extents;
      } else {
        const start = (method === 0 ? mdatStart : 0) + placed.get(item.id).at;
        const n = item.pieces || 1;
        const step = Math.ceil(data.length / n);
        if (item.base) base = start;
        extents = Array.from({ length: n }, (_, i) => ({ index: 0, offset: (item.base ? 0 : start) + i * step, length: Math.min(step, data.length - i * step) }));
      }
      return concat(
        ilocVersion < 2 ? be16(item.id) : be32(item.id),
        ilocVersion >= 1 ? be16(method) : null,
        be16(0),
        field(base, sizes),
        be16(extents.length),
        extents.map((e) => concat(ilocVersion >= 1 ? field(e.index || 0, sizes) : null, field(e.offset, sizes), field(e.length, sizes))),
      );
    });
    const sizeBits = (sizes << 12) | (sizes << 8) | (sizes << 4) | (ilocVersion >= 1 ? sizes : 0);
    return full('iloc', ilocVersion, 0, be16(sizeBits), ilocVersion < 2 ? be16(entries.length) : be32(entries.length), entries);
  };
  const infe = (item) =>
    full('infe', infeVersion, item.hidden ? 1 : 0, infeVersion === 2 ? be16(item.id) : be32(item.id), be16(0), item.type, cstr(item.name || ''),
      item.contentType ? cstr(item.contentType) : null);
  const meta = (mdatStart) => full('meta', 0, 0,
    full('hdlr', 0, 0, be32(0), handler, be32(0), be32(0), be32(0), [0]),
    primary > 0xffff ? full('pitm', 1, 0, be32(primary)) : full('pitm', 0, 0, be16(primary)),
    full('iinf', 0, 0, be16(items.length), items.map(infe)),
    iloc(mdatStart),
    refs.length ? full('iref', wideIds ? 1 : 0, 0, refs.map((r) => box(r.type, wideIds ? be32(r.from) : be16(r.from), be16(r.to.length), r.to.map((t) => (wideIds ? be32(t) : be16(t)))))) : null,
    box('iprp', box('ipco', properties), full('ipma', wideIds ? 1 : 0, wideIndexes ? 1 : 0, be32(ipmaEntries.length), ipmaEntries)),
    idatParts.length ? box('idat', idatParts) : null,
  );
  const mdatHeader = largeMdat ? 16 : 8;
  const head = concat(ftyp, before);
  const mdatStart = head.length + meta(0).length + mdatHeader;
  const mdat = largeMdat ? concat(be32(1), 'mdat', be32(0), be32(16 + mdatLength), mdatParts) : box('mdat', mdatParts);
  return concat(head, meta(mdatStart), mdat, after);
}

/** A placeholder coded image: the structure is real, the picture isn't. */
const placeholder = (n = 32) => Uint8Array.from({ length: n }, (_, i) => (i * 37) & 255);

/** A typical camera HEIC: a 2 × 2 grid of HEVC tiles, a thumbnail, a depth map, Exif and XMP. */
function cameraHeic({ exif = I.cameraExif(), xmp = I.xmp(), rotation = 0, mirror = null } = {}) {
  const tile = (id) => ({ id, type: 'hvc1', hidden: true, data: placeholder(), props: [prop.hvcC(), prop.ispe(256, 256)], essential: [true] });
  return heif({
    items: [
      { id: 1, type: 'grid', method: 1, data: [0, 0, 1, 1, ...be16(512), ...be16(512)], props: [prop.ispe(512, 512), prop.nclx(), prop.pixi([8, 8, 8]), ...(rotation ? [prop.irot(rotation)] : []), ...(mirror !== null ? [prop.imir(mirror)] : [])] },
      tile(2), tile(3), tile(4), tile(5),
      { id: 6, type: 'hvc1', data: placeholder(48), props: [prop.hvcC(), prop.ispe(160, 160)] },
      { id: 7, type: 'hvc1', hidden: true, data: placeholder(24), props: [prop.hvcC({ chroma: 0 }), prop.ispe(128, 128), prop.auxC(DEPTH)] },
      { id: 8, type: 'Exif', data: exifItem(exif) },
      { id: 9, type: 'mime', contentType: 'application/rdf+xml', data: I.utf8(xmp) },
    ],
    refs: [
      { type: 'dimg', from: 1, to: [2, 3, 4, 5] },
      { type: 'thmb', from: 6, to: [1] },
      { type: 'auxl', from: 7, to: [1] },
      { type: 'cdsc', from: 8, to: [1] },
      { type: 'cdsc', from: 9, to: [1] },
    ],
  });
}

module.exports = { box, full, cstr, prop, heif, exifItem, placeholder, cameraHeic, ALPHA, DEPTH, GAIN_MAP };
