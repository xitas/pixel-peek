/*!
 * PixelPeek – xmp.js
 *
 * Selected fields from an XMP packet. The packet is scanned in linear time,
 * never parsed as HTML or inserted into the page.
 *
 * Pure: bytes in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekXmp (also module.exports in Node).
 */
(function pixelPeekXmp(global) {
  'use strict';

  const { cleanText, truncate, utf8Length } = global.PixelPeekBytes || require('./bytes.js');

  /* ================================================================== *
   * XMP packets
   * ================================================================== */

  const XMP_PROPS = [
    ['xmp:CreatorTool', 'Creator tool'],
    ['xmp:CreateDate', 'Create date'],
    ['xmp:ModifyDate', 'Modify date'],
    ['xmp:MetadataDate', 'Metadata date'],
    ['photoshop:DateCreated', 'Date created'],
    ['exif:DateTimeOriginal', 'Date taken'],
    ['tiff:Make', 'Camera make'],
    ['tiff:Model', 'Camera model'],
    ['aux:Lens', 'Lens'],
    ['exifEX:LensModel', 'Lens model'],
    ['dc:title', 'Title'],
    ['dc:creator', 'Creator'],
    ['dc:description', 'Description'],
    ['dc:rights', 'Rights'],
    ['dc:subject', 'Keywords'],
    ['photoshop:Credit', 'Credit'],
    ['xmpMM:DocumentID', 'Document ID'],
  ];

  const ENTITIES = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

  /** Decode references in one pass. A reference to an impossible character is dropped. */
  function decodeEntities(s) {
    return s.replace(/&(?:#[xX]([0-9a-fA-F]+)|#(\d+)|(lt|gt|quot|apos|amp));/g, (_, hex, dec, name) => {
      if (name) return ENTITIES[name];
      const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
      const valid = code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return valid ? String.fromCodePoint(code) : '';
    });
  }

  /*
   * The packet is scanned with indexOf instead of regular expressions: on
   * damaged or hostile packets (unclosed tags, runs of "<") a lazy pattern
   * rescans the rest of the packet from every start. Here every search
   * either moves forward or ends, so the time stays linear.
   */
  const isSpace = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\r';

  function skipSpaces(xml, at) {
    while (isSpace(xml[at])) at++;
    return at;
  }

  /** Value of the first `name="…"` or `name='…'` attribute, or null. */
  function findAttribute(xml, name) {
    for (let at = xml.indexOf(name); at >= 0; at = xml.indexOf(name, at + name.length)) {
      if (!isSpace(xml[at - 1])) continue;
      let p = skipSpaces(xml, at + name.length);
      if (xml[p] !== '=') continue;
      p = skipSpaces(xml, p + 1);
      const quote = xml[p];
      if (quote !== '"' && quote !== "'") continue;
      const end = xml.indexOf(quote, p + 1);
      if (end >= 0) return xml.slice(p + 1, end);
    }
    return null;
  }

  /** First `<name …>content</name>` at or after `from`, or null. Empty `<name/>` tags are skipped. */
  function findElement(xml, name, from = 0) {
    const open = `<${name}`;
    for (let at = xml.indexOf(open, from); at >= 0; at = xml.indexOf(open, at + open.length)) {
      const next = xml[at + open.length];
      if (next !== '>' && !isSpace(next)) continue;
      const tagEnd = xml.indexOf('>', at + open.length);
      if (tagEnd < 0) return null;
      if (xml[tagEnd - 1] === '/') continue;
      const close = xml.indexOf(`</${name}>`, tagEnd + 1);
      if (close < 0) return null;
      return { attributes: xml.slice(at + open.length, tagEnd), content: xml.slice(tagEnd + 1, close), end: close + name.length + 3 };
    }
    return null;
  }

  function listItems(xml) {
    const items = [];
    for (let li = findElement(xml, 'rdf:li'); li; li = findElement(xml, 'rdf:li', li.end)) items.push(li);
    return items;
  }

  function stripTags(s) {
    let out = '';
    let at = 0;
    for (;;) {
      const lt = s.indexOf('<', at);
      const gt = lt < 0 ? -1 : s.indexOf('>', lt);
      if (gt < 0) return out + s.slice(at);
      out += s.slice(at, lt);
      at = gt + 1;
    }
  }

  const toText = (xml) => cleanText(decodeEntities(stripTags(xml)));

  /** Translations of one text: "Sea (default) · Mer (fr)"; a single one needs no language. */
  function joinTranslations(items) {
    const texts = items
      .map((li) => ({ lang: cleanText(decodeEntities(findAttribute(li.attributes, 'xml:lang') || '')), text: toText(li.content) }))
      .filter((t) => t.text);
    // The default usually repeats one of the translations: keep the one with a real language.
    const named = texts.filter((t) => t.lang !== 'x-default');
    const shown = texts.filter((t) => t.lang !== 'x-default' || !named.some((n) => n.text === t.text));
    if (shown.length < 2) return shown.length ? shown[0].text : '';
    return shown.map((t) => (t.lang ? `${t.text} (${t.lang === 'x-default' ? 'default' : t.lang})` : t.text)).join(' · ');
  }

  function elementText(content) {
    const items = listItems(content);
    if (!items.length) return toText(content);
    if (content.includes('<rdf:Alt')) return joinTranslations(items);
    return items.map((li) => toText(li.content)).filter(Boolean).join(', ');
  }

  const MAX_THUMBNAIL_BYTES = 256 * 1024;
  const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

  /** The first XMP thumbnail (xmpGImg:image, base64 JPEG), as bytes, or null. */
  function xmpThumbnail(xml) {
    const el = findElement(xml, 'xmpGImg:image');
    const text = el ? el.content : findAttribute(xml, 'xmpGImg:image');
    if (!text) return null;
    // Adobe breaks the text into lines with &#xA; references.
    const b64 = decodeEntities(text).replace(/\s+/g, '');
    if (!BASE64.test(b64) || (b64.length * 3) / 4 > MAX_THUMBNAIL_BYTES || typeof atob !== 'function') return null;
    let binary;
    try {
      binary = atob(b64);
    } catch (err) {
      return null;
    }
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return bytes[0] === 0xff && bytes[1] === 0xd8 ? bytes : null;
  }

  // Properties that track a file across edits.
  const DOCUMENT_IDS = ['xmpMM:DocumentID', 'xmpMM:InstanceID', 'xmpMM:OriginalDocumentID', 'xmpMM:DerivedFrom', 'xmpMM:Ingredients'];

  /** The edit history: how many steps xmpMM:History records, and which document IDs are present. */
  function xmpHistory(xml) {
    const history = findElement(xml, 'xmpMM:History');
    // Steps are usually empty tags (<rdf:li stEvt:action="saved" .../>), so tags are counted.
    let events = 0;
    if (history) for (let at = history.content.indexOf('<rdf:li'); at >= 0; at = history.content.indexOf('<rdf:li', at + 7)) events++;
    const photoshop = findElement(xml, 'photoshop:History') || findAttribute(xml, 'photoshop:History');
    const ids = DOCUMENT_IDS.filter((prop) => findAttribute(xml, prop) !== null || findElement(xml, prop));
    return { events, photoshopHistory: !!photoshop, ids };
  }

  /** "48,51.5N" or "48,51,30N" (XMP's form for GPS) as signed degrees, or null. */
  function degrees(text, letters, limit) {
    if (!text || text.length > 64) return null;
    const m = /^\s*(\d{1,3}),(\d{1,2}(?:\.\d+)?)(?:,(\d{1,2}(?:\.\d+)?))?\s*([NSEW])\s*$/i.exec(text || '');
    if (!m) return null;
    const at = letters.indexOf(m[4].toUpperCase());
    const value = Number(m[1]) + Number(m[2]) / 60 + Number(m[3] || 0) / 3600;
    if (at < 0 || value > limit) return null;
    return at ? -value : value;
  }

  /** The position in exif:GPSLatitude and exif:GPSLongitude, as { latitude, longitude }, or null. */
  function xmpPosition(xml) {
    const read = (name, letters, limit) => {
      const attribute = findAttribute(xml, name);
      const element = attribute === null ? findElement(xml, name) : null;
      return degrees(attribute !== null ? attribute : element && element.content, letters, limit);
    };
    const latitude = read('exif:GPSLatitude', 'NS', 90);
    const longitude = read('exif:GPSLongitude', 'EW', 180);
    return latitude === null || longitude === null ? null : { latitude, longitude };
  }

  function parseXmp(xml) {
    const result = { size: utf8Length(xml), fields: [], history: xmpHistory(xml), thumbnail: xmpThumbnail(xml) };
    for (const [prop, label] of XMP_PROPS) {
      const attribute = findAttribute(xml, prop);
      const element = attribute === null ? findElement(xml, prop) : null;
      const value = element ? elementText(element.content) : cleanText(decodeEntities(attribute || ''));
      if (value) result.fields.push({ label, key: prop, value: truncate(value, 1000) });
    }
    return result;
  }

  const api = {
    XMP_PROPS, DOCUMENT_IDS, MAX_THUMBNAIL_BYTES, decodeEntities, findAttribute, findElement, listItems, xmpThumbnail, xmpHistory, xmpPosition, parseXmp,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekXmp})` });

  global.PixelPeekXmp = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
