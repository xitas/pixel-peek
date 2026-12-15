'use strict';
/*
 * Tiny test-image builders. Everything is generated at test time from code,
 * so no binary fixtures are committed. Builders return Uint8Array.
 *
 * Images built here are structurally valid for the parsers. PNG, GIF and
 * TIFF builders also produce real pixel data; JPEG and WebP pixel data can
 * be supplied as a `base` (e.g. encoded by a browser canvas).
 */
const zlib = require('node:zlib');

/* ------------------------------------------------------------------ *
 * Byte helpers
 * ------------------------------------------------------------------ */
function bytes(part) {
  if (part instanceof Uint8Array) return part;
  if (typeof part === 'string') return Uint8Array.from(Buffer.from(part, 'latin1'));
  if (Array.isArray(part)) return Uint8Array.from(part);
  if (typeof part === 'number') return Uint8Array.of(part);
  throw new TypeError('unsupported part');
}

function concat(...parts) {
  const list = parts.flat(Infinity).filter((p) => p !== null && p !== undefined).map(bytes);
  const out = new Uint8Array(list.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of list) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const utf8 = (s) => Uint8Array.from(Buffer.from(s, 'utf8'));
const be16 = (n) => [(n >>> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le16 = (n) => [n & 255, (n >>> 8) & 255];
const le24 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255];
const le32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const deflate = (data) => Uint8Array.from(zlib.deflateSync(Buffer.from(bytes(data))));

/* ------------------------------------------------------------------ *
 * TIFF / EXIF
 * ------------------------------------------------------------------ */
const T = { BYTE: 1, ASCII: 2, SHORT: 3, LONG: 4, RATIONAL: 5, SBYTE: 6, UNDEFINED: 7, SSHORT: 8, SLONG: 9, SRATIONAL: 10, FLOAT: 11, DOUBLE: 12, IFD: 13 };
const TYPE_SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

function encodeValues(type, value, le) {
  const w16 = le ? le16 : be16;
  const w32 = le ? le32 : be32;
  if (type === T.ASCII) {
    const s = typeof value === 'string' ? utf8(value) : bytes(value);
    return concat(s, 0);
  }
  if (type === T.BYTE || type === T.UNDEFINED || type === T.SBYTE) {
    return typeof value === 'string' ? bytes(value) : value instanceof Uint8Array ? value : Uint8Array.from([].concat(value).map((v) => v & 255));
  }
  const list = [].concat(value);
  const out = [];
  for (const v of list) {
    switch (type) {
      case T.SHORT: case T.SSHORT: out.push(...w16(v & 0xffff)); break;
      case T.LONG: case T.SLONG: case T.IFD: out.push(...w32(v >>> 0)); break;
      case T.RATIONAL: case T.SRATIONAL: {
        const [n, d] = Array.isArray(v) ? v : [Math.round(v * 10000), 10000];
        out.push(...w32(n >>> 0), ...w32(d >>> 0));
        break;
      }
      case T.FLOAT: case T.DOUBLE: {
        const b = Buffer.alloc(type === T.FLOAT ? 4 : 8);
        if (type === T.FLOAT) (le ? b.writeFloatLE(v) : b.writeFloatBE(v));
        else (le ? b.writeDoubleLE(v) : b.writeDoubleBE(v));
        out.push(...b);
        break;
      }
      default: throw new Error(`type ${type}`);
    }
  }
  return Uint8Array.from(out);
}

function valueCount(type, value) {
  if (type === T.ASCII) return encodeValues(type, value, true).length;
  if (type === T.BYTE || type === T.UNDEFINED || type === T.SBYTE) return encodeValues(type, value, true).length;
  return [].concat(value).length;
}

/**
 * Build a TIFF structure.
 *   ifd0/exif/gps/ifd1: arrays of { tag, type, value } (or { tag, type, count, offset } for raw entries)
 *   pages: number of extra chained IFDs after ifd1 (or after ifd0 when no ifd1)
 *   loop: make the last chained IFD point back at IFD0
 *   imageData: bytes referenced by StripOffsets/StripByteCounts in IFD0
 */
function tiff({ le = true, ifd0 = [], exif = null, gps = null, ifd1 = null, pages = 0, loop = false, imageData = null, ifd0Offset = null, thumbnail = null } = {}) {
  const w16 = le ? le16 : be16;
  const w32 = le ? le32 : be32;
  // Header (8 bytes), then image data kept as one block, then everything else.
  const header = [...bytes(le ? 'II' : 'MM'), ...w16(42), 0, 0, 0, 0];
  const imageLength = imageData ? imageData.length + (imageData.length & 1) : 0;
  const bodyStart = 8 + imageLength;
  const body = [];
  let size = bodyStart;
  const push = (data) => {
    const b = bytes(data);
    const at = size;
    for (const x of b) body.push(x);
    size += b.length;
    return at;
  };
  const patch32 = (at, v) => {
    const b = w32(v);
    for (let i = 0; i < 4; i++) {
      if (at + i < 8) header[at + i] = b[i];
      else body[at + i - bodyStart] = b[i];
    }
  };
  const align = () => { if (size & 1) push(0); };

  const stripOffset = imageData ? 8 : null;

  function writeIfd(entries) {
    align();
    const sorted = entries.slice().sort((a, b) => a.tag - b.tag);
    const at = push(w16(sorted.length));
    const valuePatches = [];
    const valueAt = {};
    for (const e of sorted) {
      push(w16(e.tag));
      push(w16(e.type));
      valueAt[e.tag] = size + 4;
      if (e.offset !== undefined) {
        push(w32(e.count));
        push(w32(e.offset));
        continue;
      }
      const data = encodeValues(e.type, e.value, le);
      const count = e.count !== undefined ? e.count : valueCount(e.type, e.value);
      push(w32(count));
      if (data.length <= 4) {
        push(concat(data, new Uint8Array(4 - data.length)));
      } else {
        valuePatches.push({ at: size, data });
        push(w32(0));
      }
    }
    const nextAt = push(w32(0));
    for (const p of valuePatches) {
      align();
      patch32(p.at, size);
      push(p.data);
    }
    return { at, nextAt, valueAt };
  }

  const extra = [];
  const exifIfd = exif ? writeIfd(exif) : null;
  const gpsIfd = gps ? writeIfd(gps) : null;
  const main = ifd0.slice();
  if (exifIfd) main.push({ tag: 0x8769, type: T.LONG, value: exifIfd.at });
  if (gpsIfd) main.push({ tag: 0x8825, type: T.LONG, value: gpsIfd.at });
  if (stripOffset !== null) {
    main.push({ tag: 0x0111, type: T.LONG, value: stripOffset });
    main.push({ tag: 0x0117, type: T.LONG, value: imageData.length });
  }
  const first = writeIfd(main);
  patch32(4, ifd0Offset !== null ? ifd0Offset : first.at);

  let prev = first;
  if (ifd1 || thumbnail) {
    // A real thumbnail goes after IFD1, which points at it.
    const entries = (ifd1 || [{ tag: 0x0103, type: T.SHORT, value: 6 }]).filter((e) => !thumbnail || (e.tag !== 0x0201 && e.tag !== 0x0202));
    if (thumbnail) entries.push({ tag: 0x0201, type: T.LONG, value: 0 }, { tag: 0x0202, type: T.LONG, value: thumbnail.length });
    const one = writeIfd(entries);
    patch32(prev.nextAt, one.at);
    if (thumbnail) {
      align();
      patch32(one.valueAt[0x0201], size);
      push(thumbnail);
    }
    prev = one;
  }
  for (let i = 0; i < pages; i++) {
    const page = writeIfd([{ tag: 0x0100, type: T.SHORT, value: 1 }, { tag: 0x0101, type: T.SHORT, value: 1 }]);
    patch32(prev.nextAt, page.at);
    extra.push(page);
    prev = page;
  }
  if (loop) patch32(prev.nextAt, first.at);
  return concat(header, imageData, imageData && imageData.length & 1 ? 0 : null, Uint8Array.from(body));
}

/** A camera-style EXIF structure with EXIF, GPS and thumbnail IFDs. */
function cameraExif({ le = true, orientation = 1, gps = true, makerNote = true, thumbnail = null } = {}) {
  return tiff({
    le,
    thumbnail,
    ifd0: [
      { tag: 0x010f, type: T.ASCII, value: 'TestCam' },
      { tag: 0x0110, type: T.ASCII, value: 'TestCam Model 7' },
      { tag: 0x0112, type: T.SHORT, value: orientation },
      { tag: 0x011a, type: T.RATIONAL, value: [[300, 1]] },
      { tag: 0x011b, type: T.RATIONAL, value: [[300, 1]] },
      { tag: 0x0128, type: T.SHORT, value: 2 },
      { tag: 0x0131, type: T.ASCII, value: 'PixelPeek test suite' },
      { tag: 0x0132, type: T.ASCII, value: '2024:05:06 07:08:09' },
      { tag: 0x013b, type: T.ASCII, value: 'Ada Example' },
      { tag: 0x8298, type: T.ASCII, value: '(c) Example' },
      { tag: 0x010e, type: T.ASCII, value: 'A <b>bold</b> description & more' },
      { tag: 0x9c9e, type: T.BYTE, value: Uint8Array.from(Buffer.from('red;green\0', 'utf16le')) },
      { tag: 0x0213, type: T.SHORT, value: 1 },
    ],
    exif: [
      { tag: 0x829a, type: T.RATIONAL, value: [[1, 250]] },
      { tag: 0x829d, type: T.RATIONAL, value: [[28, 10]] },
      { tag: 0x8822, type: T.SHORT, value: 3 },
      { tag: 0x8827, type: T.SHORT, value: 400 },
      { tag: 0x9000, type: T.UNDEFINED, value: '0232' },
      { tag: 0x9003, type: T.ASCII, value: '2024:05:06 07:08:09' },
      { tag: 0x9004, type: T.ASCII, value: '2024:05:06 07:08:09' },
      { tag: 0x9011, type: T.ASCII, value: '+02:00' },
      { tag: 0x9291, type: T.ASCII, value: '123' },
      { tag: 0x9101, type: T.UNDEFINED, value: [1, 2, 3, 0] },
      { tag: 0x9201, type: T.SRATIONAL, value: [[7965784, 1000000]] },
      { tag: 0x9202, type: T.RATIONAL, value: [[2970854, 1000000]] },
      { tag: 0x9204, type: T.SRATIONAL, value: [[-2, 3]] },
      { tag: 0x9207, type: T.SHORT, value: 5 },
      { tag: 0x9209, type: T.SHORT, value: 0x19 },
      { tag: 0x920a, type: T.RATIONAL, value: [[50, 1]] },
      makerNote ? { tag: 0x927c, type: T.UNDEFINED, value: new Uint8Array(40).fill(7) } : null,
      { tag: 0x9286, type: T.UNDEFINED, value: concat('ASCII\0\0\0', 'Hello <script>alert(1)</script>') },
      { tag: 0xa001, type: T.SHORT, value: 1 },
      { tag: 0xa002, type: T.LONG, value: 64 },
      { tag: 0xa003, type: T.LONG, value: 48 },
      { tag: 0xa402, type: T.SHORT, value: 0 },
      { tag: 0xa403, type: T.SHORT, value: 0 },
      { tag: 0xa405, type: T.SHORT, value: 75 },
      { tag: 0xa406, type: T.SHORT, value: 0 },
      { tag: 0xa432, type: T.RATIONAL, value: [[24, 1], [70, 1], [28, 10], [40, 10]] },
      { tag: 0xa433, type: T.ASCII, value: 'LensCo' },
      { tag: 0xa434, type: T.ASCII, value: 'LensCo 24-70mm' },
      { tag: 0xa431, type: T.ASCII, value: 'SN12345' },
      { tag: 0xbeef, type: T.SHORT, value: 9 },
    ].filter(Boolean),
    gps: gps
      ? [
          { tag: 0x00, type: T.BYTE, value: [2, 3, 0, 0] },
          { tag: 0x01, type: T.ASCII, value: 'N' },
          { tag: 0x02, type: T.RATIONAL, value: [[48, 1], [51, 1], [2988, 100]] },
          { tag: 0x03, type: T.ASCII, value: 'E' },
          { tag: 0x04, type: T.RATIONAL, value: [[2, 1], [17, 1], [4020, 100]] },
          { tag: 0x05, type: T.BYTE, value: 0 },
          { tag: 0x06, type: T.RATIONAL, value: [[355, 10]] },
          { tag: 0x07, type: T.RATIONAL, value: [[12, 1], [34, 1], [56, 1]] },
          { tag: 0x0c, type: T.ASCII, value: 'K' },
          { tag: 0x0d, type: T.RATIONAL, value: [[5, 1]] },
          { tag: 0x10, type: T.ASCII, value: 'T' },
          { tag: 0x11, type: T.RATIONAL, value: [[1805, 10]] },
          { tag: 0x12, type: T.ASCII, value: 'WGS-84' },
          { tag: 0x1d, type: T.ASCII, value: '2024:05:06' },
          { tag: 0x1f, type: T.RATIONAL, value: [[5, 1]] },
        ]
      : null,
    ifd1: [
      { tag: 0x0103, type: T.SHORT, value: 6 },
      { tag: 0x0201, type: T.LONG, value: 8 },
      { tag: 0x0202, type: T.LONG, value: 2048 },
    ],
  });
}

/* ------------------------------------------------------------------ *
 * ICC & XMP
 * ------------------------------------------------------------------ */
function icc({ description = 'PixelPeek Test RGB', v4 = true, colorSpace = 'RGB ', deviceClass = 'mntr' } = {}) {
  let desc;
  if (v4) {
    const text = Uint8Array.from(Buffer.from(description, 'utf16le').swap16());
    desc = concat('mluc', [0, 0, 0, 0], be32(1), be32(12), 'enUS', be32(text.length), be32(28), text);
  } else {
    desc = concat('desc', [0, 0, 0, 0], be32(description.length + 1), description, 0, new Uint8Array(79));
  }
  const cprt = concat('text', [0, 0, 0, 0], 'Public domain test profile', 0);
  const pad = (b) => concat(b, new Uint8Array((4 - (b.length % 4)) % 4));
  const tagTableSize = 4 + 2 * 12;
  const cprtAt = 128 + tagTableSize;
  const cprtP = pad(cprt);
  const descAt = cprtAt + cprtP.length;
  const descP = pad(desc);
  const total = descAt + descP.length;
  const header = new Uint8Array(128);
  header.set(be32(total), 0);
  header.set(bytes('test'), 4);
  header.set(v4 ? [4, 0x30, 0, 0] : [2, 0x10, 0, 0], 8);
  header.set(bytes(deviceClass), 12);
  header.set(bytes(colorSpace), 16);
  header.set(bytes('XYZ '), 20);
  header.set(bytes('acsp'), 36);
  const table = concat(be32(2), 'cprt', be32(cprtAt), be32(cprt.length), 'desc', be32(descAt), be32(desc.length));
  return concat(header, table, cprtP, descP);
}

/** An XMP thumbnail (xmpGImg), base64 with line breaks as Adobe writes them. */
function xmpThumbnail(jpegBytes) {
  const b64 = Buffer.from(jpegBytes).toString('base64').replace(/(.{76})/g, '$1&#xA;');
  return `<xmp:Thumbnails><rdf:Alt><rdf:li rdf:parseType="Resource"><xmpGImg:format>JPEG</xmpGImg:format><xmpGImg:image>${b64}</xmpGImg:image></rdf:li></rdf:Alt></xmp:Thumbnails>`;
}

/** XMP edit history (xmpMM:History) and document IDs, as Photoshop writes them. */
const XMP_HISTORY = `<xmpMM:InstanceID>xmp.iid:abc</xmpMM:InstanceID><xmpMM:OriginalDocumentID>xmp.did:orig</xmpMM:OriginalDocumentID>
   <xmpMM:History><rdf:Seq><rdf:li stEvt:action="created" stEvt:softwareAgent="Editor 1"/><rdf:li stEvt:action="saved" stEvt:when="2024-05-06T10:00:00"/><rdf:li stEvt:action="saved"/></rdf:Seq></xmpMM:History>`;

function xmp({ creatorTool = 'PixelPeek Builder 1.0', title = 'Sunset &amp; <sea>', creator = 'Ada Example', subject = ['beach', 'evening'], rights = null, extra = '' } = {}) {
  const lis = (items) => items.map((s) => `<rdf:li>${s}</rdf:li>`).join('');
  return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmp:CreatorTool="${creatorTool}" xmp:CreateDate="2024-05-06T07:08:09+02:00" xmpMM:DocumentID="xmp.did:1234">
   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${title}</rdf:li></rdf:Alt></dc:title>
   <dc:creator><rdf:Seq><rdf:li>${creator}</rdf:li></rdf:Seq></dc:creator>
   <dc:subject><rdf:Bag>${lis(subject)}</rdf:Bag></dc:subject>
   ${rights ? `<dc:rights><rdf:Alt><rdf:li xml:lang="x-default">${rights}</rdf:li></rdf:Alt></dc:rights>` : ''}
   ${extra}
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
}

/* ------------------------------------------------------------------ *
 * JPEG
 * ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ *
 * IPTC (IIM) and Photoshop resources
 * ------------------------------------------------------------------ */
/** One Photoshop resource block: "8BIM", id, a padded Pascal name, size, data and padding. */
const psResource = (id, data, name = '') =>
  concat('8BIM', be16(id), name.length, name, name.length & 1 ? null : 0, be32(bytes(data).length), data, bytes(data).length & 1 ? 0 : null);

/**
 * An IIM block from [record, number, value] fields. Strings are written as
 * Latin-1, or as UTF-8 with the character set field (1:90) when `utf8`.
 * Values of 32 KB and more are written as extended datasets.
 */
function iim(fields, { utf8: inUtf8 = false } = {}) {
  const encode = (v) => (typeof v === 'string' ? (inUtf8 ? utf8(v) : bytes(v)) : bytes(v));
  const parts = inUtf8 ? [[0x1c, 1, 90, 0, 3, 0x1b, 0x25, 0x47]] : [];
  for (const [record, number, value] of fields) {
    const data = encode(value);
    parts.push(concat([0x1c, record, number], data.length > 0x7fff ? [0x80, 4, ...be32(data.length)] : be16(data.length), data));
  }
  return concat(parts);
}

/** Every field PixelPeek shows, and some it only removes. */
const IPTC_FIELDS = [
  [2, 0, [0, 4]], [2, 5, 'Harbour at dusk'], [2, 120, 'Boats in the old harbour'], [2, 25, 'boats'], [2, 25, 'harbour'], [2, 25, 'evening'],
  [2, 80, 'Ann Example'], [2, 110, 'Example Agency'], [2, 115, 'Example Archive'], [2, 116, '(c) 2024 Ann Example'],
  [2, 90, 'Porto'], [2, 95, 'Norte'], [2, 101, 'Portugal'], [2, 92, 'Ribeira'], [2, 100, 'PRT'], [2, 55, '20240506'], [2, 60, '193000+0100'],
  [2, 40, 'Not for sale'], [2, 105, 'Harbour'], [2, 65, 'Editor'], [2, 70, '2.0'], [2, 118, 'ann@example.com'], [2, 10, '5'],
];

const jpegSeg = (marker, payload) => {
  const p = bytes(payload);
  return concat(0xff, marker, be16(p.length + 2), p);
};

const STD_LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];

const J = {
  jfif: (units = 1, x = 72, y = 72) => jpegSeg(0xe0, concat('JFIF\0', [1, 2, units], be16(x), be16(y), [0, 0])),
  exif: (tiffBytes) => jpegSeg(0xe1, concat('Exif\0\0', tiffBytes)),
  xmp: (xml) => jpegSeg(0xe1, concat('http://ns.adobe.com/xap/1.0/\0', utf8(xml))),
  icc: (profile, parts = 1) => {
    const size = Math.ceil(profile.length / parts);
    const segs = [];
    for (let i = 0; i < parts; i++) segs.push(jpegSeg(0xe2, concat('ICC_PROFILE\0', [i + 1, parts], profile.subarray(i * size, (i + 1) * size))));
    return segs;
  },
  mpf: () => jpegSeg(0xe2, concat('MPF\0', new Uint8Array(8))),
  /**
   * A multi-picture index (CIPA DC-007). `images` are [type, size, offset]; offsets
   * count from the index's TIFF header, the first image (the primary) has offset 0.
   */
  mpfIndex: (images, le = false) => {
    const entries = concat(images.map(([type, size, offset]) => (le ? [le32(type), le32(size), le32(offset), 0, 0, 0, 0] : [be32(type), be32(size), be32(offset), 0, 0, 0, 0])));
    const index = tiff({ le, ifd0: [
      { tag: 0xb000, type: T.UNDEFINED, value: '0100' },
      { tag: 0xb001, type: T.LONG, value: images.length },
      { tag: 0xb002, type: T.UNDEFINED, value: entries },
    ] });
    return jpegSeg(0xe2, concat('MPF\0', index));
  },
  /**
   * Photoshop resources (APP13) holding a JPEG thumbnail, and optionally IPTC
   * data: `true` for one creator, or an IIM block (see iim()); `extra` resources go first.
   */
  photoshop: ({ thumbnail = null, iptc = false, legacy = false, extra = [] } = {}) => {
    const parts = [...extra];
    if (iptc) parts.push(psResource(0x0404, iptc === true ? concat([0x1c, 2, 0x50], be16(3), 'Ann') : iptc));
    if (thumbnail) parts.push(psResource(legacy ? 0x0409 : 0x040c, concat(be32(1), be32(160), be32(120), be32(480), be32(57600), be32(thumbnail.length), be16(24), be16(1), thumbnail)));
    return jpegSeg(0xed, concat('Photoshop 3.0\0', parts));
  },
  iptc: () => jpegSeg(0xed, concat('Photoshop 3.0\0', '8BIM', new Uint8Array(8))),
  adobe: (transform = 1) => jpegSeg(0xee, concat('Adobe', be16(100), be16(0), be16(0), transform)),
  com: (text) => jpegSeg(0xfe, utf8(text)),
  dqt: (quality = 75, sixteenBit = false) => {
    const s = quality < 50 ? 5000 / quality : 200 - quality * 2;
    const table = STD_LUMA.map((v) => Math.max(1, Math.min(sixteenBit ? 65535 : 255, Math.floor((v * s + 50) / 100))));
    return jpegSeg(0xdb, concat(sixteenBit ? 0x10 : 0x00, sixteenBit ? table.flatMap(be16) : table));
  },
  sof: (marker = 0xc0, width = 64, height = 48, comps = [[1, 0x22], [2, 0x11], [3, 0x11]], precision = 8) =>
    jpegSeg(marker, concat(precision, be16(height), be16(width), comps.length, comps.map(([id, hv]) => [id, hv, 0]))),
};

/** Structural JPEG: SOI, segments, then EOI (no scan data; browsers can't decode it). */
function jpeg(segments = [J.jfif(), J.dqt(), J.sof()]) {
  return concat([0xff, 0xd8], segments, [0xff, 0xd9]);
}

/** Insert segments into a real JPEG right after SOI (and its JFIF APP0, if any). */
function injectJpeg(base, segments) {
  let at = 2;
  if (base[2] === 0xff && base[3] === 0xe0) at = 4 + ((base[4] << 8) | base[5]);
  return concat(base.subarray(0, at), segments, base.subarray(at));
}

/* ------------------------------------------------------------------ *
 * PNG
 * ------------------------------------------------------------------ */
function pngChunk(type, data = new Uint8Array(0)) {
  const body = concat(type, data);
  return concat(be32(body.length - 4), body, be32(crc32(body)));
}

const P = {
  text: (key, value) => pngChunk('tEXt', concat(key, 0, value)),
  ztxt: (key, value) => pngChunk('zTXt', concat(key, 0, 0, deflate(Buffer.from(value, 'latin1')))),
  itxt: (key, value, { compressed = false, lang = 'en', translated = '' } = {}) =>
    pngChunk('iTXt', concat(key, 0, compressed ? 1 : 0, 0, lang, 0, utf8(translated), 0, compressed ? deflate(utf8(value)) : utf8(value))),
  iccp: (name, profile) => pngChunk('iCCP', concat(name, 0, 0, deflate(profile))),
  phys: (x, y, unit = 1) => pngChunk('pHYs', concat(be32(x), be32(y), unit)),
  gama: (g = 45455) => pngChunk('gAMA', be32(g)),
  srgb: (intent = 0) => pngChunk('sRGB', [intent]),
  chrm: () => pngChunk('cHRM', new Uint8Array(32)),
  cicp: () => pngChunk('cICP', [1, 13, 0, 1]),
  time: () => pngChunk('tIME', concat(be16(2024), [5, 6, 7, 8, 9])),
  exif: (tiffBytes) => pngChunk('eXIf', tiffBytes),
  rawProfile: (type, data) => {
    const hex = Buffer.from(data).toString('hex').replace(/(.{72})/g, '$1\n');
    return P.text(`Raw profile type ${type}`, `\n${type}\n${String(data.length).padStart(8)}\n${hex}\n`);
  },
};

/** Raw scanlines (filter type 0) for a w×h image with `channels` bytes per pixel. */
function scanlines(w, h, channels, pixel) {
  const rows = [];
  for (let y = 0; y < h; y++) {
    rows.push(0);
    for (let x = 0; x < w; x++) rows.push(...pixel(x, y));
  }
  return Uint8Array.from(rows);
}

const PNG_CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/**
 * A real, decodable PNG (8-bit samples).
 *   before: chunks placed before IDAT; after: chunks after IDAT
 *   apng: { frames, plays } adds acTL/fcTL/fdAT so it is a valid APNG
 */
function png({ width = 8, height = 6, colorType = 6, palette = null, trns = null, before = [], after = [], apng = null, pixel = null } = {}) {
  const ch = PNG_CHANNELS[colorType];
  const px = pixel || ((x, y) => {
    if (colorType === 3) return [(x + y) % (palette ? palette.length : 2)];
    const v = [(x * 32) & 255, (y * 40) & 255, 160, 255];
    if (colorType === 0) return [v[0]];
    if (colorType === 4) return [v[0], 200];
    if (colorType === 2) return v.slice(0, 3);
    return [v[0], v[1], v[2], x === 0 ? 128 : 255];
  });
  const idat = deflate(scanlines(width, height, ch, px));
  const ihdr = pngChunk('IHDR', concat(be32(width), be32(height), 8, colorType, 0, 0, 0));
  const chunks = [ihdr];
  if (palette) chunks.push(pngChunk('PLTE', palette.flat()));
  if (trns) chunks.push(pngChunk('tRNS', trns));
  let seq = 0;
  const fctl = (w, h) => pngChunk('fcTL', concat(be32(seq++), be32(w), be32(h), be32(0), be32(0), be16(1), be16(10), 0, 0));
  if (apng) chunks.push(pngChunk('acTL', concat(be32(apng.frames), be32(apng.plays || 0))));
  chunks.push(...before);
  if (apng) chunks.push(fctl(width, height));
  chunks.push(pngChunk('IDAT', idat));
  if (apng) {
    for (let f = 1; f < apng.frames; f++) {
      chunks.push(fctl(width, height));
      const frame = deflate(scanlines(width, height, ch, (x, y) => px(width - 1 - x, y)));
      chunks.push(pngChunk('fdAT', concat(be32(seq++), frame)));
    }
  }
  chunks.push(...after);
  chunks.push(pngChunk('IEND'));
  return concat([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], chunks);
}

/* ------------------------------------------------------------------ *
 * GIF (real LZW data)
 * ------------------------------------------------------------------ */
function lzw(indices, minCodeSize) {
  // Literal-only LZW: a clear code is sent before the code table would grow,
  // so every code stays minCodeSize + 1 bits wide. Valid for any decoder.
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const width = minCodeSize + 1;
  const perRun = (1 << minCodeSize) - 2;
  const codes = [];
  for (let i = 0; i < indices.length; i++) {
    if (i % perRun === 0) codes.push(clear);
    codes.push(indices[i]);
  }
  codes.push(eoi);
  const out = [];
  let acc = 0;
  let bits = 0;
  for (const c of codes) {
    acc |= c << bits;
    bits += width;
    while (bits >= 8) {
      out.push(acc & 255);
      acc >>>= 8;
      bits -= 8;
    }
  }
  if (bits) out.push(acc & 255);
  return Uint8Array.from(out);
}

function subBlocks(data) {
  const out = [];
  for (let i = 0; i < data.length; i += 255) {
    const part = data.subarray(i, i + 255);
    out.push(part.length, ...part);
  }
  out.push(0);
  return Uint8Array.from(out);
}

/**
 * A real GIF. frames: [{ delay (1/100 s), transparent (index|null), localPalette, interlace, pixel(x,y) }]
 */
function gif({ width = 8, height = 6, palette = [[0, 0, 0], [255, 0, 0], [0, 128, 255], [255, 255, 255]], frames = [{}], loop = null, comment = null, xmpPacket = null, version = '89a' } = {}) {
  const bitsFor = (n) => Math.max(1, Math.ceil(Math.log2(n)));
  const gctBits = bitsFor(palette.length);
  const table = (pal, b) => {
    const out = [];
    for (let i = 0; i < 1 << b; i++) out.push(...(pal[i] || [0, 0, 0]));
    return out;
  };
  const parts = [`GIF${version}`, le16(width), le16(height), [0x80 | ((gctBits - 1) << 4) | (gctBits - 1), 0, 0], table(palette, gctBits)];
  if (loop !== null) parts.push([0x21, 0xff, 11], 'NETSCAPE2.0', [3, 1], le16(loop), 0);
  if (comment !== null) parts.push([0x21, 0xfe], subBlocks(bytes(comment)));
  if (xmpPacket !== null) {
    // XMP "magic trailer": 258 bytes 0x01, 0xff … 0x00, 0x00.
    const trailer = [1];
    for (let i = 255; i >= 0; i--) trailer.push(i);
    trailer.push(0);
    parts.push([0x21, 0xff, 11], 'XMP DataXMP', utf8(xmpPacket), trailer);
  }
  frames.forEach((f, n) => {
    const transparent = f.transparent ?? null;
    if (f.delay !== undefined || transparent !== null) {
      parts.push([0x21, 0xf9, 4, transparent !== null ? 1 : 0], le16(f.delay || 0), [transparent ?? 0, 0]);
    }
    const pal = f.localPalette || null;
    const lb = pal ? bitsFor(pal.length) : 0;
    const flags = (pal ? 0x80 | (lb - 1) : 0) | (f.interlace ? 0x40 : 0);
    parts.push(0x2c, le16(0), le16(0), le16(width), le16(height), flags);
    if (pal) parts.push(table(pal, lb));
    const colors = pal ? 1 << lb : 1 << gctBits;
    const px = f.pixel || ((x, y) => (x + y + n) % colors);
    const idx = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) idx.push(px(x, y));
    const min = Math.max(2, pal ? lb : gctBits);
    parts.push(min, subBlocks(lzw(idx, min)));
  });
  parts.push(0x3b);
  return concat(parts);
}

/* ------------------------------------------------------------------ *
 * WebP
 * ------------------------------------------------------------------ */
function riffChunk(type, data) {
  const d = bytes(data);
  return concat(type, le32(d.length), d, d.length & 1 ? 0 : null);
}

const W = {
  riff: (chunks) => {
    const body = concat('WEBP', chunks);
    return concat('RIFF', le32(body.length), body);
  },
  chunk: riffChunk,
  vp8x: ({ width, height, icc = false, alpha = false, exif = false, xmp = false, anim = false }) =>
    riffChunk('VP8X', concat((icc ? 0x20 : 0) | (alpha ? 0x10 : 0) | (exif ? 0x08 : 0) | (xmp ? 0x04 : 0) | (anim ? 0x02 : 0), [0, 0, 0], le24(width - 1), le24(height - 1))),
  /** Structural lossy keyframe header (not decodable). */
  vp8: (width, height) => riffChunk('VP8 ', concat([0x50, 0x01, 0x00, 0x9d, 0x01, 0x2a], le16(width), le16(height), new Uint8Array(8))),
  /** Structural lossless header (not decodable). */
  vp8l: (width, height, alpha = false) => {
    const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14) | ((alpha ? 1 : 0) << 28);
    return riffChunk('VP8L', concat(0x2f, le32(bits >>> 0), new Uint8Array(6)));
  },
  alph: () => riffChunk('ALPH', new Uint8Array(4)),
  anim: (loop = 0) => riffChunk('ANIM', concat(le32(0xffffffff), le16(loop))),
  anmf: (width, height, durationMs, inner) =>
    riffChunk('ANMF', concat(le24(0), le24(0), le24(width - 1), le24(height - 1), le24(durationMs), 0, inner)),
  /** The raw chunks (after "WEBP") of an existing WebP file. */
  chunksOf: (file) => file.subarray(12),
};

/* ------------------------------------------------------------------ *
 * Damage helpers (deterministic)
 * ------------------------------------------------------------------ */
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x100000000;
  };
}

/** Deterministically damaged copy: flips bytes, truncates or splices. */
function mutate(data, seed) {
  const r = rng(seed);
  const out = Uint8Array.from(data);
  const mode = Math.floor(r() * 4);
  if (mode === 0) {
    const n = 1 + Math.floor(r() * 8);
    for (let i = 0; i < n; i++) out[Math.floor(r() * out.length)] = Math.floor(r() * 256);
    return out;
  }
  if (mode === 1) return out.subarray(0, Math.max(1, Math.floor(r() * out.length)));
  if (mode === 2) {
    // Overwrite a 32-bit field with an extreme value (lengths, counts, offsets).
    const at = Math.floor(r() * Math.max(1, out.length - 4));
    const v = [0xffffffff, 0x7fffffff, 0, 0x80000000, out.length, 0xffff][Math.floor(r() * 6)];
    out.set(be32(v), at);
    return out;
  }
  const a = Math.floor(r() * out.length);
  const b = Math.floor(r() * out.length);
  return concat(out.subarray(0, Math.min(a, b)), out.subarray(Math.max(a, b)), out.subarray(Math.min(a, b), Math.max(a, b)));
}

module.exports = {
  bytes, concat, utf8, be16, be32, le16, le24, le32, crc32, deflate,
  T, TYPE_SIZES, tiff, cameraExif, icc, xmp, xmpThumbnail, XMP_HISTORY,
  J, jpeg, jpegSeg, injectJpeg,
  iim, psResource, IPTC_FIELDS,
  P, png, pngChunk,
  gif, lzw,
  W,
  rng, mutate,
};
