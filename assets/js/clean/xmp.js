/*!
 * PixelPeek – clean/xmp.js
 *
 * Removes properties from an XMP packet for the cleaners: an attribute
 * (prefix:Name="…") or a whole element (<prefix:Name …>…</prefix:Name>),
 * which keeps the packet well formed. The packet is scanned, not parsed as
 * HTML, and the work is bounded. If the result looks wrong, it refuses.
 *
 * Pure. Global: PixelPeekCleanXmp (also module.exports in Node).
 */
(function pixelPeekCleanXmp(global) {
  'use strict';

  const { CleanRefused } = global.PixelPeekCleanExif || require('./exif.js');

  const MAX_REMOVALS = 10000;
  const NAME_CHAR = /[A-Za-z0-9_.:-]/;

  /**
   * What each option removes from XMP. Entries ending in ":" match a whole
   * namespace prefix; others match a property name, or a name prefix when
   * they end in "*".
   */
  const PROPERTIES = {
    location: ['exif:GPS*', 'photoshop:City', 'photoshop:State', 'photoshop:Country', 'Iptc4xmpCore:Location', 'Iptc4xmpCore:CountryCode', 'Iptc4xmpExt:LocationCreated', 'Iptc4xmpExt:LocationShown'],
    camera: ['tiff:Make', 'tiff:Model', 'aux:', 'exifEX:', 'exif:ExposureTime', 'exif:FNumber', 'exif:ISOSpeedRatings', 'exif:FocalLength', 'exif:FocalLengthIn35mmFilm', 'exif:Flash', 'exif:ExposureProgram', 'exif:MeteringMode', 'exif:LensModel'],
    dates: ['xmp:CreateDate', 'xmp:ModifyDate', 'xmp:MetadataDate', 'photoshop:DateCreated', 'exif:DateTimeOriginal', 'exif:DateTimeDigitized', 'tiff:DateTime'],
    owner: ['dc:creator', 'dc:rights', 'xmpRights:', 'photoshop:Credit', 'photoshop:AuthorsPosition', 'photoshop:CaptionWriter', 'Iptc4xmpCore:CreatorContactInfo', 'plus:'],
    software: ['xmp:CreatorTool', 'xmpMM:', 'photoshop:History', 'photoshop:DocumentAncestors', 'crs:', 'tiff:Software'],
    text: ['dc:title', 'dc:description', 'dc:subject', 'photoshop:Headline', 'photoshop:Instructions', 'exif:UserComment', 'xmp:Label'],
    thumbnails: ['xmp:Thumbnails', 'GImage:', 'GDepth:', 'GContainer:', 'Container:', 'Item:'],
  };

  function matcher(options) {
    const rules = Object.entries(PROPERTIES).filter(([option]) => options[option]).flatMap(([, list]) => list);
    return (name) => rules.some((r) => (r.endsWith(':') || r.endsWith('*') ? name.startsWith(r.replace(/\*$/, '')) : name === r));
  }

  const isSpace = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\r';

  /** The end of the element whose start tag begins at `at` (named `name`), or -1. */
  function elementEnd(xml, at, name) {
    const tagEnd = xml.indexOf('>', at);
    if (tagEnd < 0) return -1;
    if (xml[tagEnd - 1] === '/') return tagEnd + 1;
    // Count nested elements of the same name to find the matching end tag.
    let depth = 1;
    let p = tagEnd + 1;
    const open = `<${name}`;
    const close = `</${name}>`;
    while (depth > 0) {
      const c = xml.indexOf(close, p);
      if (c < 0) return -1;
      for (let o = xml.indexOf(open, p); o >= 0 && o < c; o = xml.indexOf(open, o + open.length)) {
        const after = xml[o + open.length];
        if (after !== '>' && after !== '/' && !isSpace(after)) continue;
        const end = xml.indexOf('>', o);
        if (end > 0 && xml[end - 1] !== '/') depth++;
      }
      depth--;
      p = c + close.length;
    }
    return p;
  }

  /**
   * Remove the properties `options` select.
   * @returns {{ xml: string, removed: string[] }} removed lists property names
   */
  function removeProperties(xml, options) {
    const matches = matcher(options);
    const cuts = [];
    let p = 0;
    while (p < xml.length) {
      // Tag by tag: a property is an element, or an attribute in a start tag. Text between tags is skipped.
      const lt = xml.indexOf('<', p);
      if (lt < 0) break;
      const tagEnd = xml.indexOf('>', lt);
      if (tagEnd < 0) break;
      if (xml[lt + 1] === '/' || xml[lt + 1] === '?' || xml[lt + 1] === '!') {
        p = tagEnd + 1;
        continue;
      }
      let q = lt + 1;
      while (q < tagEnd && NAME_CHAR.test(xml[q])) q++;
      const name = xml.slice(lt + 1, q);
      if (matches(name)) {
        const end = elementEnd(xml, lt, name);
        if (end < 0) throw new CleanRefused('The XMP data is unclear (an element without its end), so the file was left as it is.');
        cuts.push({ from: lt, to: end, name });
        p = end;
        continue;
      }
      // Attributes in this start tag.
      let a = q;
      while (a < tagEnd) {
        while (a < tagEnd && isSpace(xml[a])) a++;
        const nameStart = a;
        while (a < tagEnd && NAME_CHAR.test(xml[a])) a++;
        const attr = xml.slice(nameStart, a);
        let v = a;
        while (isSpace(xml[v])) v++;
        if (!attr || xml[v] !== '=') {
          a = Math.max(a, nameStart + 1);
          continue;
        }
        v++;
        while (isSpace(xml[v])) v++;
        const quote = xml[v];
        const close = quote === '"' || quote === "'" ? xml.indexOf(quote, v + 1) : -1;
        if (close < 0) throw new CleanRefused('The XMP data is unclear (an attribute without its end), so the file was left as it is.');
        if (matches(attr)) {
          let from = nameStart;
          while (from > lt && isSpace(xml[from - 1])) from--;
          cuts.push({ from, to: close + 1, name: attr });
        }
        a = close + 1;
      }
      p = tagEnd + 1;
      if (cuts.length > MAX_REMOVALS) throw new CleanRefused('The XMP data holds too many properties to remove safely, so the file was left as it is.');
    }
    let out = '';
    let at = 0;
    for (const c of cuts) {
      out += xml.slice(at, c.from);
      at = c.to;
    }
    out += xml.slice(at);
    return { xml: out, removed: [...new Set(cuts.map((c) => c.name))] };
  }

  const api = {
    PROPERTIES, removeProperties,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekCleanXmp})` });

  global.PixelPeekCleanXmp = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
