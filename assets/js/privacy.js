/*!
 * PixelPeek – privacy.js
 *
 * What a file reveals about the person who made it: a list of findings,
 * each High, Medium or Info, with a plain one-line explanation.
 * It never calls a file safe: these checks look for common metadata only.
 *
 * Pure. Global: PixelPeekPrivacy (also module.exports in Node).
 */
(function pixelPeekPrivacy(global) {
  'use strict';

  const LEVELS = ['high', 'medium', 'info'];
  const LEVEL_WORDS = { high: 'High', medium: 'Medium', info: 'Info' };
  const NOTHING_FOUND = 'No personal details found';
  const DISCLAIMER = 'These checks look for common metadata. Other hidden data may exist.';

  const xmpValue = (result, key) => {
    const field = result.xmp && result.xmp.fields.find((f) => f.key === key);
    return field ? field.value : null;
  };
  const textEntry = (result, pattern) => result.text.find((t) => pattern.test(t.key));
  const list = (values) => values.filter(Boolean).join(', ');
  const kb = (n) => (n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

  /**
   * The findings for a parse result.
   * @param {object} result from analyze()
   * @param {object} [checks]
   * @param {object|null} [checks.hidden] from scanHidden(); undefined while it runs
   * @param {Array|null} [checks.thumbnails] from compareThumbnails(); undefined while it runs
   * @returns {{ findings: { level, id, title, detail }[], counts, nothingPersonal: boolean, checking: boolean }}
   */
  function privacyReport(result, checks = {}) {
    const findings = [];
    const add = (level, id, title, detail) => findings.push({ level, id, title, detail });
    const f = result.exif ? result.exif.fields : {};
    const iptc = result.iptc ? result.iptc.fields : {};
    const many = (v) => (Array.isArray(v) ? v.join(', ') : v);

    /* ---------- High ---------- */
    if (result.gps && result.gps.coordinates) {
      add('high', 'location', 'GPS location', `The place the photo was taken (${result.gps.coordinates}). Anyone with the file can find it on a map.`);
    }
    const serials = [f.bodySerialNumber && `camera ${f.bodySerialNumber}`, f.lensSerialNumber && `lens ${f.lensSerialNumber}`];
    if (serials.some(Boolean)) {
      add('high', 'serials', 'Camera and lens serial numbers', `Serial numbers (${list(serials)}) can link this photo to other photos from the same camera, or to its owner.`);
    }
    const names = [
      f.artist && `artist: ${f.artist}`,
      f.cameraOwner && `owner: ${f.cameraOwner}`,
      f.copyright && `copyright: ${f.copyright}`,
      xmpValue(result, 'dc:creator') && `creator: ${xmpValue(result, 'dc:creator')}`,
      xmpValue(result, 'photoshop:Credit') && `credit: ${xmpValue(result, 'photoshop:Credit')}`,
      xmpValue(result, 'dc:rights') && `rights: ${xmpValue(result, 'dc:rights')}`,
      iptc.creator && `IPTC creator: ${many(iptc.creator)}`,
      iptc.credit && `IPTC credit: ${iptc.credit}`,
      iptc.copyright && `IPTC copyright: ${iptc.copyright}`,
      ...result.text.filter((t) => /^(author|copyright|creator|artist|owner)$/i.test(t.key)).map((t) => `${t.key.toLowerCase()}: ${t.value}`),
    ];
    if (names.some(Boolean)) add('high', 'names', 'Owner, artist or author names', `Names can identify who took or owns the photo (${list(names)}).`);
    const places = [iptc.location, iptc.city, iptc.region, iptc.country];
    if (places.some(Boolean)) add('high', 'places', 'Place names', `Where the photo was taken or what it shows (${list(places)}), written in the IPTC data.`);
    const changed = (checks.thumbnails || []).filter((t) => t.same === false);
    if (changed.length) {
      add('high', 'thumbnail', 'Embedded thumbnail differs', `The embedded thumbnail shows a different picture. It may reveal what was cropped out (${list(changed.map((t) => `${t.source} thumbnail`))}).`);
    }

    /* ---------- Medium ---------- */
    if (result.gps && !result.gps.coordinates) add('medium', 'gps-other', 'GPS data without a position', 'The file holds GPS data, such as altitude, direction or time, but no position.');
    const dates = [f.dateTaken, !f.dateTaken && f.dateDigitized, result.gps && result.gps.timestamp && `GPS ${result.gps.timestamp}`, xmpValue(result, 'exif:DateTimeOriginal'), xmpValue(result, 'photoshop:DateCreated'), iptc.dateCreated && `IPTC ${iptc.dateCreated}`];
    // A date's own parentheses would nest inside the finding's: "… 18:42:10 UTC+02:00", "… in an unknown time zone".
    const plainDate = (d) => d && String(d).replace(/ \(time zone unknown\)$/, ' in an unknown time zone').replace(/ \(([^()]*)\)$/, ' $1');
    if (dates.some(Boolean)) add('medium', 'date', 'Exact capture date and time', `When the photo was taken (${list(dates.map(plainDate))}). It can show where someone was and when.`);
    const camera = [f.make, f.model, f.lensModel, xmpValue(result, 'tiff:Make'), xmpValue(result, 'tiff:Model')];
    if (camera.some(Boolean)) add('medium', 'camera', 'Camera make and model', `The device used (${list([...new Set(camera.filter(Boolean))])}) helps tell one person's photos from another's.`);
    if (result.exif && result.exif.hasMakerNote) add('medium', 'maker-notes', 'Maker notes', "Camera-specific data that PixelPeek can't read; it often holds serial numbers and settings.");
    const software = [f.software, f.hostComputer && `computer: ${f.hostComputer}`, xmpValue(result, 'xmp:CreatorTool')];
    if (software.some(Boolean)) add('medium', 'software', 'Editing software', `Programs that made or edited the file (${list([...new Set(software.filter(Boolean))])}).`);
    const history = result.xmp && result.xmp.history;
    if (history && (history.events || history.photoshopHistory || history.ids.length)) {
      const parts = [history.events && `${history.events} recorded edit step${history.events === 1 ? '' : 's'}`, history.photoshopHistory && 'a Photoshop history', history.ids.length && `${history.ids.length} document ID${history.ids.length === 1 ? '' : 's'}`];
      add('medium', 'history', 'Edit history and document IDs', `How the file was edited (${list(parts)}). Document IDs can link it to other versions of the same file.`);
    }
    const texts = [
      ...result.text.filter((t) => !/^(author|copyright|creator|artist|owner)$/i.test(t.key)).map((t) => t.key),
      f.description && 'description', f.userComment && 'user comment', f.keywords && 'keywords',
      xmpValue(result, 'dc:title') && 'XMP title', xmpValue(result, 'dc:description') && 'XMP description', xmpValue(result, 'dc:subject') && 'XMP keywords',
      iptc.title && 'IPTC title', iptc.caption && 'IPTC caption', iptc.keywords && 'IPTC keywords', iptc.instructions && 'IPTC instructions',
    ];
    if (texts.some(Boolean)) add('medium', 'text', 'Comments and text', `Text stored in the file (${list([...new Set(texts.filter(Boolean))])}) can say more than intended.`);
    const extra = (result.multiPicture || []).slice(1);
    if (extra.length) {
      add('medium', 'extra-images', `${extra.length} extra image${extra.length === 1 ? '' : 's'}`, `The file holds more images than the one shown (${list(extra.map((m) => `${m.type}, ${kb(m.size)}`))}).`);
    }
    const hidden = checks.hidden;
    if (hidden && hidden.trailing) {
      const padding = hidden.trailing.type === 'zero bytes (padding)';
      add(padding ? 'info' : 'medium', 'trailing', 'Data after the end of the image', `${kb(hidden.trailing.size)} after the image ends, which looks like ${hidden.trailing.type}. PixelPeek doesn't open it.`);
    }
    if (hidden && hidden.unknown.length) {
      add('medium', 'unknown', 'Unrecognized metadata', `Segments or chunks PixelPeek doesn't know can hold anything (${list(hidden.unknown.map((u) => `${u.name}, ${kb(u.size)}`))}).`);
    }

    /* ---------- Info ---------- */
    const same = (checks.thumbnails || []).filter((t) => t.same === true);
    if (result.thumbnails && result.thumbnails.length && !changed.length) {
      const sources = list(result.thumbnails.map((t) => `${t.source} thumbnail`));
      // Once the checks have run, a thumbnail that wasn't compared may still show something else.
      const detail = same.length === result.thumbnails.length ? 'it shows the same picture as the image.'
        : checks.thumbnails === undefined ? 'a small copy of the image.' : "it couldn't be compared with the image, so it may show a different picture.";
      add('info', 'thumbnails', 'Embedded thumbnail', `${sources}: ${detail}`);
    }
    if (result.icc) add('info', 'color-profile', 'Color profile', `${result.icc.description || 'An embedded profile'}: how colors are shown. It says nothing about you.`);
    if (result.width && result.height) add('info', 'dimensions', 'Dimensions', `${result.width} × ${result.height} pixels.`);
    add('info', 'technical', 'Format and encoding', `${result.format} details such as compression and color depth. They're needed to show the image.`);

    const counts = Object.fromEntries(LEVELS.map((l) => [l, findings.filter((x) => x.level === l).length]));
    return {
      findings: findings.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level)),
      counts,
      nothingPersonal: counts.high === 0 && counts.medium === 0,
      checking: checks.hidden === undefined || checks.thumbnails === undefined,
    };
  }

  const api = {
    LEVELS, LEVEL_WORDS, NOTHING_FOUND, DISCLAIMER, privacyReport,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekPrivacy})` });

  global.PixelPeekPrivacy = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
