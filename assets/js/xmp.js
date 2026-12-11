/*!
 * PixelPeek – xmp.js
 *
 * Selected fields from an XMP packet. The packet is matched with bounded
 * regular expressions, never parsed as HTML or inserted into the page.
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

  function parseXmp(xml) {
    const result = { size: xml.length, fields: [] };
    for (const [prop, label] of XMP_PROPS) {
      const esc = prop.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      let value = null;
      const attr = xml.match(new RegExp(`\\s${esc}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
      if (attr) {
        value = attr[1] ?? attr[2];
      } else {
        const el = xml.match(new RegExp(`<${esc}(?:\\s[^>]*)?>([\\s\\S]*?)</${esc}>`));
        if (el) {
          const items = [...el[1].matchAll(/<rdf:li(?:\s[^>]*)?>([\s\S]*?)<\/rdf:li>/g)].map((m) => m[1]);
          value = (items.length ? items : [el[1]]).map((s) => s.replace(/<[^>]+>/g, '').trim()).filter(Boolean).join(', ');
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
