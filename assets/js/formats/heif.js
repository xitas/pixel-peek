/*!
 * PixelPeek – heif.js
 *
 * HEIC, HEIF and AVIF: the brand (ftyp), the primary image (pitm), the items
 * and their properties (size, color, rotation, mirroring, bit depth, codec),
 * grids, thumbnails, depth maps and other auxiliary images, and the Exif and
 * XMP items, read with the EXIF and XMP readers. The boxes are read by
 * isobmff.js, which bounds every depth, count and size.
 *
 * Pure: bytes in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekHeif (also module.exports in Node).
 */
(function pixelPeekHeif(global) {
  'use strict';

  const { ascii, decodeText, fmtInt } = global.PixelPeekBytes || require('../bytes.js');
  const { tiffFromBytes, MAX_THUMBNAIL_BYTES } = global.PixelPeekTiff || require('../tiff.js');
  const { parseIcc } = global.PixelPeekIcc || require('../icc.js');
  const B = global.PixelPeekIsobmff || require('../isobmff.js');

  const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis']);
  const AVIF_BRANDS = new Set(['avif', 'avis']);
  const GENERIC_BRANDS = new Set(['mif1', 'msf1', 'mif2', 'miaf']);
  const MAX_BRANDS = 64;

  const CODECS = {
    hvc1: 'HEVC (H.265)', hev1: 'HEVC (H.265)', av01: 'AV1', jpeg: 'JPEG', avc1: 'AVC (H.264)', vvc1: 'VVC (H.266)',
    j2k1: 'JPEG 2000', unci: 'Uncompressed',
  };
  const DERIVED = { grid: 'Grid', iden: 'Identity (rotated or cropped)', iovl: 'Overlay', tmap: 'Tone map (HDR gain map)' };
  const isImage = (item) => !!(CODECS[item.type] || DERIVED[item.type]);
  const CHROMA = ['4:0:0 (monochrome)', '4:2:0', '4:2:2', '4:4:4'];

  /** The brands in an ftyp box at the start of `bytes`, or null. */
  function brandsOf(bytes) {
    if (bytes.length < 16 || ascii(bytes, 4, 4) !== 'ftyp') return null;
    const size = Math.min(((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0, bytes.length, 16 + MAX_BRANDS * 4);
    const compatible = [];
    for (let p = 16; p + 4 <= size; p += 4) compatible.push(ascii(bytes, p, 4));
    return { major: ascii(bytes, 8, 4), minor: (((bytes[12] << 24) | (bytes[13] << 16) | (bytes[14] << 8) | bytes[15]) >>> 0), compatible };
  }

  /** 'avif', 'heic' (any other HEIF image file) or null, from the brands. */
  function heifKind(bytes) {
    const brands = brandsOf(bytes);
    if (!brands) return null;
    const all = [brands.major, ...brands.compatible];
    if (AVIF_BRANDS.has(brands.major)) return 'avif';
    if (HEIC_BRANDS.has(brands.major)) return 'heic';
    if (GENERIC_BRANDS.has(brands.major) || all.some((b) => GENERIC_BRANDS.has(b))) {
      if (all.some((b) => AVIF_BRANDS.has(b))) return 'avif';
      return 'heic';
    }
    return null;
  }

  /* ---------------------------------------------------------------- *
   * Properties
   * ---------------------------------------------------------------- */

  /** The properties of an item that PixelPeek reads. */
  function readProperties(bytes, meta, id) {
    const out = { ispe: null, nclx: null, icc: null, irot: 0, imir: null, pixi: null, config: null, auxType: null, raw: B.propertiesOf(meta, id) };
    for (const { box } of out.raw) {
      try {
        if (box.type === 'ispe' && !out.ispe) {
          const { c } = B.fullBox(bytes, box);
          out.ispe = { width: c.u32(), height: c.u32() };
        } else if (box.type === 'colr') {
          const c = B.cursor(bytes, box.dataStart, box.end);
          const kind = c.fourcc();
          if (kind === 'nclx' && !out.nclx) out.nclx = { primaries: c.u16(), transfer: c.u16(), matrix: c.u16(), fullRange: (c.u8() & 0x80) !== 0 };
          else if ((kind === 'prof' || kind === 'rICC') && !out.icc) out.icc = bytes.subarray(c.pos, box.end);
        } else if (box.type === 'irot') {
          out.irot = B.cursor(bytes, box.dataStart, box.end).u8() & 3;
        } else if (box.type === 'imir') {
          out.imir = B.cursor(bytes, box.dataStart, box.end).u8() & 1;
        } else if (box.type === 'pixi' && !out.pixi) {
          const { c } = B.fullBox(bytes, box);
          const n = c.u8();
          out.pixi = [];
          for (let i = 0; i < n; i++) out.pixi.push(c.u8());
        } else if (box.type === 'hvcC' && !out.config) {
          const c = B.cursor(bytes, box.dataStart, box.end);
          c.skip(16);
          const chroma = c.u8() & 3;
          out.config = { codec: 'HEVC', chroma: CHROMA[chroma], monochrome: chroma === 0, bits: (c.u8() & 7) + 8 };
        } else if (box.type === 'av1C' && !out.config) {
          const c = B.cursor(bytes, box.dataStart, box.end);
          c.skip(2);
          const b = c.u8();
          const high = (b & 0x40) !== 0;
          const twelve = (b & 0x20) !== 0;
          const monochrome = (b & 0x10) !== 0;
          const [x, y] = [(b >> 3) & 1, (b >> 2) & 1];
          const chroma = monochrome ? CHROMA[0] : x && y ? '4:2:0' : x ? '4:2:2' : '4:4:4';
          out.config = { codec: 'AV1', chroma, monochrome, bits: high ? (twelve ? 12 : 10) : 8 };
        } else if (box.type === 'auxC' && !out.auxType) {
          const { c } = B.fullBox(bytes, box);
          out.auxType = c.string();
        }
      } catch (err) {
        if (!(err instanceof B.BoxError)) throw err;
      }
    }
    return out;
  }

  /** What an auxiliary image is, from its type. */
  function auxKind(type) {
    if (/auxid:1$|auxiliary:alpha$/.test(type || '')) return 'alpha';
    if (/auxid:2$|auxiliary:depth$/.test(type || '')) return 'Depth map';
    if (/hdrgainmap$/i.test(type || '')) return 'HDR gain map';
    if (/matte$/i.test(type || '')) return 'Portrait or segmentation matte';
    return `Auxiliary image${type ? ` (${type.slice(0, 80)})` : ''}`;
  }

  const ROTATIONS = ['None', '90° counter-clockwise', '180°', '90° clockwise'];
  const MIRRORS = ['Left and right swapped (vertical axis)', 'Top and bottom swapped (horizontal axis)'];

  /* ---------------------------------------------------------------- *
   * A thumbnail as a file of its own, so a browser can decode it
   * ---------------------------------------------------------------- */

  const u16 = (n) => [(n >>> 8) & 255, n & 255];
  const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const text = (s) => [...s].map((c) => c.charCodeAt(0));
  function box(type, ...parts) {
    const body = parts.flatMap((p) => (p instanceof Uint8Array ? Array.from(p) : p));
    return [...u32(8 + body.length), ...text(type), ...body];
  }
  const full = (type, version, ...parts) => box(type, [version, 0, 0, 0], ...parts);

  /**
   * A minimal HEIF file holding only item `id` (one coded image) with its own
   * properties, or null when the item is too large, derived, or unreadable.
   */
  function standaloneFile(bytes, meta, id, brand) {
    const item = meta.items.get(id);
    const props = B.propertiesOf(meta, id);
    if (!item || !CODECS[item.type] || props.length > 127) return null;
    const found = B.itemData(bytes, meta, id, MAX_THUMBNAIL_BYTES);
    if (found.error) return null;
    const ipco = box('ipco', ...props.map((p) => bytes.subarray(p.box.start, p.box.end)));
    const ipma = full('ipma', 0, u32(1), u16(1), [props.length], props.map((p, i) => (p.essential ? 0x80 : 0) | (i + 1)));
    const head = (offset) => [
      ...box('ftyp', text(brand), u32(0), text('mif1'), text(brand), text('miaf')),
      ...full('meta', 0,
        full('hdlr', 0, u32(0), text('pict'), u32(0), u32(0), u32(0), [0]),
        full('pitm', 0, u16(1)),
        full('iloc', 0, [0x44, 0x00], u16(1), u16(1), u16(0), u16(1), u32(offset), u32(found.data.length)),
        full('iinf', 0, u16(1), full('infe', 2, u16(1), u16(0), text(item.type), [0])),
        box('iprp', ipco, ipma)),
      ...u32(8 + found.data.length), ...text('mdat'),
    ];
    const prefix = head(head(0).length);
    const out = new Uint8Array(prefix.length + found.data.length);
    out.set(prefix);
    out.set(found.data, prefix.length);
    return out;
  }

  /* ---------------------------------------------------------------- *
   * The file
   * ---------------------------------------------------------------- */

  const plural = (n, one) => `${fmtInt(n)} ${one}${n === 1 ? '' : 's'}`;
  const size = (p) => (p && p.ispe ? `${p.ispe.width} × ${p.ispe.height}` : null);

  async function parseHeif(buffer, bytes, out) {
    const budget = B.boxBudget();
    const brands = brandsOf(bytes);
    const kind = heifKind(bytes);
    if (kind === 'heic' && !HEIC_BRANDS.has(brands.major) && ![brands.major, ...brands.compatible].some((b) => HEIC_BRANDS.has(b))) {
      out.format = 'HEIF';
      out.mime = 'image/heif';
    }
    const top = B.readBoxes(bytes, 0, bytes.length, budget);
    if (top.cut) out.warnings.push(`The ${out.format} file appears truncated inside the "${top.cut.type.replace(/[^\x20-\x7e]/g, '?')}" box.`);
    else if (top.damaged) out.warnings.push(`Part of the ${out.format} file could not be read (${top.damaged}).`);

    out.encoding.push(['Brand', `${brands.major}${brands.compatible.length ? ` (compatible: ${[...new Set(brands.compatible)].join(', ')})` : ''}`]);
    if (top.boxes.some((b) => b.type === 'moov')) out.encoding.push(['Image sequence', 'Yes (only the still images are read)']);
    const metaBox = top.boxes.find((b) => b.type === 'meta');
    if (!metaBox) throw new Error('no meta box');
    let meta;
    try {
      meta = B.readMeta(bytes, metaBox, budget);
    } catch (err) {
      if (err instanceof B.BoxError) throw new Error(err.message);
      throw err;
    }
    out.warnings.push(...meta.warnings);
    if (meta.handler && meta.handler !== 'pict') out.warnings.push(`The meta box is for "${meta.handler.replace(/[^\x20-\x7e]/g, '?')}" data, not pictures.`);

    const items = [...meta.items.values()];
    const counts = new Map();
    for (const item of items) counts.set(item.type, (counts.get(item.type) || 0) + 1);
    out.encoding.push(['Items', `${fmtInt(items.length)} (${[...counts].map(([t, n]) => `${n} ${t.trim() || '?'}`).join(', ')})`]);

    const primary = meta.items.get(meta.primary);
    if (!primary) {
      out.warnings.push(meta.primary === null ? 'The file names no primary image.' : 'The primary image item is missing.');
    } else {
      const props = readProperties(bytes, meta, primary.id);
      // A grid's tiles hold the codec details; the grid holds the size.
      const tiles = primary.type === 'grid' || primary.type === 'iden' || primary.type === 'iovl' ? B.refsFrom(meta, primary.id, 'dimg') : [];
      const tile = tiles.length ? meta.items.get(tiles[0]) : null;
      const tileProps = tile ? readProperties(bytes, meta, tile.id) : null;
      const codecItem = tile || primary;
      const config = props.config || (tileProps && tileProps.config);
      const pixi = props.pixi || (tileProps && tileProps.pixi);
      const nclx = props.nclx || (tileProps && tileProps.nclx);
      const icc = props.icc || (tileProps && tileProps.icc);

      if (props.ispe) {
        out.width = props.ispe.width;
        out.height = props.ispe.height;
      }
      out.encoding.push(['Compression', CODECS[codecItem.type] || `Unknown ("${codecItem.type.replace(/[^\x20-\x7e]/g, '?')}")`]);
      if (primary.type === 'grid') {
        const grid = B.itemData(bytes, meta, primary.id, 64);
        if (grid.data && grid.data.length >= 8) {
          const d = grid.data;
          const wide = (d[1] & 1) === 1;
          const [rows, cols] = [d[2] + 1, d[3] + 1];
          const read = (at) => (wide ? (((d[at] << 24) | (d[at + 1] << 16) | (d[at + 2] << 8) | d[at + 3]) >>> 0) : (d[at] << 8) | d[at + 1]);
          if (!wide || d.length >= 12) {
            out.width = read(4);
            out.height = read(wide ? 8 : 6);
          }
          out.encoding.push(['Image layout', `Grid of ${cols} × ${rows} tiles${size(tileProps) ? `, each ${size(tileProps)}` : ''}`]);
          if (tiles.length !== rows * cols) out.warnings.push(`The grid should have ${rows * cols} tiles but refers to ${tiles.length}.`);
        } else {
          out.warnings.push('The grid of tiles could not be read.');
        }
      } else if (DERIVED[primary.type]) {
        out.encoding.push(['Image layout', DERIVED[primary.type]]);
      } else {
        out.encoding.push(['Image layout', 'Single image']);
      }

      if (config) out.encoding.push(['Chroma subsampling', config.chroma]);
      const channels = pixi ? pixi.length : config ? (config.monochrome ? 1 : 3) : null;
      const bits = pixi ? pixi : config && channels ? new Array(channels).fill(config.bits) : null;
      if (bits && bits.length) {
        out.bitsPerPixel = bits.reduce((a, b) => a + b, 0);
        out.colorDepth = bits.length === 1 ? `${bits[0]}-bit grayscale` : bits.every((b) => b === bits[0]) ? `${out.bitsPerPixel}-bit (${bits[0]} bits × ${bits.length} channels)` : `${out.bitsPerPixel}-bit (${bits.join(' + ')} bits)`;
      }
      out.colorModel = config && config.monochrome ? 'Grayscale' : nclx && nclx.matrix === 0 ? 'RGB' : config ? 'YCbCr' : null;
      if (nclx) out.encoding.push(['Color (nclx)', `Primaries ${nclx.primaries}, transfer ${nclx.transfer}, matrix ${nclx.matrix}, ${nclx.fullRange ? 'full' : 'limited'} range`]);
      if (icc) {
        out.step('icc');
        out.icc = parseIcc(icc) || { description: null, size: icc.length };
      }
      if (props.irot) out.encoding.push(['Rotation (irot)', ROTATIONS[props.irot]]);
      if (props.imir !== null) out.encoding.push(['Mirroring (imir)', MIRRORS[props.imir]]);

      // Thumbnails, auxiliary images and other images.
      const extras = [];
      const imageSize = (id) => {
        const r = B.itemRanges(bytes, meta, id);
        return r.error ? null : r;
      };
      const tilesOf = new Set();
      for (const item of items) if (DERIVED[item.type]) for (const t of B.refsFrom(meta, item.id, 'dimg')) tilesOf.add(t);
      let alpha = false;
      const thumbs = [];
      for (const item of items) {
        if (!isImage(item) || item.id === primary.id) continue;
        const of = (type) => B.refsFrom(meta, item.id, type);
        const p = readProperties(bytes, meta, item.id);
        const where = imageSize(item.id);
        const entry = (type) => extras.push({ type: `${type}${size(p) ? `, ${size(p)}` : ''}`, size: where ? where.size : 0, offset: where && where.ranges.length ? where.ranges[0].start : 0 });
        if (of('thmb').length) {
          thumbs.push(`${size(p) || 'unknown size'}`);
          const file = standaloneFile(bytes, meta, item.id, kind === 'avif' ? 'avif' : 'heic');
          if (file) out.thumbnails.push({ source: out.format, bytes: file, mime: kind === 'avif' ? 'image/avif' : 'image/heic' });
        } else if (of('auxl').length) {
          const what = auxKind(p.auxType);
          if (what === 'alpha') {
            if (of('auxl').includes(primary.id)) alpha = true;
          } else if (!tilesOf.has(item.id) || !of('auxl').every((m) => tilesOf.has(m))) {
            entry(what);
          }
        } else if (tilesOf.has(item.id)) {
          // A tile of the primary image or of another derived image: part of a picture, not one of its own.
          const owner = meta.items.get(B.refsTo(meta, item.id, 'dimg')[0]);
          if (owner && owner.type === 'tmap' && item.id !== primary.id && !B.refsFrom(meta, primary.id, 'dimg').includes(item.id)) entry('HDR gain map');
        } else if (item.type !== 'tmap') {
          entry(`Other image (${CODECS[item.type] || DERIVED[item.type]})`);
        }
      }
      if (thumbs.length) out.encoding.push(['Thumbnails', `${thumbs.length} (${thumbs.join(', ')})`]);
      out.alpha = alpha;
      out.alphaDetail = alpha ? 'Yes (alpha image)' : 'No';
      // A derived image's data is small: its pictures are in its tiles.
      const primarySize = [primary.id, ...tiles].reduce((n, id) => n + ((imageSize(id) || {}).size || 0), 0);
      out.multiPicture = extras.length ? [{ type: 'Primary image', size: primarySize, offset: 0 }, ...extras] : null;
      if (extras.length) out.encoding.push(['Extra images', plural(extras.length, 'image')]);
    }

    // Exif and XMP items: those that describe the primary image first.
    const describes = (item) => !primary || B.refsFrom(meta, item.id, 'cdsc').includes(primary.id);
    const byPreference = (list) => [...list.filter(describes), ...list.filter((i) => !describes(i))];
    const exifItem = byPreference(items.filter((i) => i.type === 'Exif'))[0];
    if (exifItem) {
      out.step('exif');
      const found = B.itemData(bytes, meta, exifItem.id);
      if (found.error) out.warnings.push(`The Exif item could not be read (${found.error}).`);
      else if (found.data.length < 4) out.warnings.push('The Exif item is too short to read.');
      else {
        // The item starts with the offset of the TIFF header, after these 4 bytes.
        const d = found.data;
        const skip = 4 + (((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0);
        if (skip > d.length - 8) out.warnings.push('The Exif item points past its own end.');
        else tiffFromBytes(d.subarray(skip), out, 'The Exif item');
      }
    }
    const xmpItem = byPreference(items.filter((i) => i.type === 'mime' && /^application\/rdf\+xml\b/i.test(i.contentType || '')))[0];
    if (xmpItem) {
      const found = B.itemData(bytes, meta, xmpItem.id);
      if (found.error) out.warnings.push(`The XMP item could not be read (${found.error}).`);
      else out.xmpString = decodeText(found.data);
    }
  }

  const api = {
    HEIC_BRANDS, AVIF_BRANDS, CODECS, DERIVED, ROTATIONS, MIRRORS, brandsOf, heifKind, readProperties, auxKind, standaloneFile,
    parse: parseHeif,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekHeif})` });

  global.PixelPeekHeif = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
