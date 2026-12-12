/*!
 * PixelPeek – xmp.js
 *
 * Selected fields from an XMP packet. The packet is scanned in linear time,
 * never parsed as HTML or inserted into the page.
 *
 * Pure: bytes in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekXmp (also module.exports in Node).
 */
(function (global) {
  'use strict';

  const { cleanText, truncate } = global.PixelPeekBytes || require('./bytes.js');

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

  function decodeEntities(s) {
    return s
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
      .replace(/&amp;/g, '&');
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

  function parseXmp(xml) {
    const result = { size: xml.length, fields: [] };
    for (const [prop, label] of XMP_PROPS) {
      let value = findAttribute(xml, prop);
      if (value === null) {
        const el = findElement(xml, prop);
        if (el) {
          const items = listItems(el.content);
          value = (items.length ? items.map((li) => li.content) : [el.content]).map((s) => stripTags(s).trim()).filter(Boolean).join(', ');
        }
      }
      if (value) {
        value = cleanText(decodeEntities(value));
        if (value) result.fields.push({ label, key: prop, value: truncate(value, 1000) });
      }
    }
    return result;
  }

  const api = {
    XMP_PROPS, decodeEntities, parseXmp,
  };

  global.PixelPeekXmp = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
