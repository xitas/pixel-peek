/*!
 * PixelPeek – view.js
 *
 * What the page shows, as plain data: file validation and its limits,
 * display formatting, the rows of every card, the summary checklist and the
 * JSON export. The same models feed the UI and the export, so they always
 * agree. No DOM: render.js turns these models into elements.
 *
 * Pure: data in, data out. No network access, nothing is persisted.
 * Global: PixelPeekView (also module.exports in Node).
 */
(function pixelPeekView(global) {
  'use strict';

  const { fmtInt } = global.PixelPeekBytes || require('./bytes.js');
  const { FIELDS: IPTC_FIELDS } = global.PixelPeekIptc || require('./iptc.js');

  /* ------------------------------------------------------------------ *
   * Limits for accepted files
   * ------------------------------------------------------------------ */
  const MAX_FILE_SIZE = 100 * 1024 * 1024; // 100 MB
  const LARGE_FILE_SIZE = 25 * 1024 * 1024;
  const ACCEPTED_EXTENSIONS = ['jpg', 'jpeg', 'jpe', 'jfif', 'png', 'apng', 'webp', 'gif', 'tif', 'tiff', 'heic', 'heif', 'hif', 'avif'];
  const ACCEPTED_MIME = [
    'image/jpeg', 'image/pjpeg', 'image/png', 'image/apng', 'image/webp', 'image/gif', 'image/tiff', 'image/tiff-fx',
    'image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence', 'image/avif',
  ];

  /* ------------------------------------------------------------------ *
   * Formatting helpers
   * ------------------------------------------------------------------ */
  function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) return null;
    if (bytes < 1024) return `${bytes} B`;
    // 1,048,575 bytes would round to "1024.0 KB".
    if (bytes < 1023.95 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function gcd(a, b) {
    while (b) [a, b] = [b, a % b];
    return a;
  }

  const COMMON_RATIOS = [[1, 1], [5, 4], [4, 3], [3, 2], [16, 10], [16, 9], [2, 1], [21, 9], [32, 9], [3, 1]];

  function aspectRatio(w, h) {
    if (!(w > 0 && h > 0)) return null;
    const g = gcd(w, h);
    const a = w / g;
    const b = h / g;
    if (a === 8 && b === 5) return '16:10';
    if (a === 5 && b === 8) return '10:16';
    if (a <= 50 && b <= 50) return `${a}:${b}`;
    const ratio = w / h;
    let near = null;
    for (const [x, y] of COMMON_RATIOS) {
      if (Math.abs(ratio - x / y) / (x / y) < 0.01) near = `${x}:${y}`;
      else if (Math.abs(ratio - y / x) / (y / x) < 0.01) near = `${y}:${x}`;
    }
    const dec = ratio >= 1 ? `${ratio.toFixed(3).replace(/\.?0+$/, '')}:1` : `1:${(1 / ratio).toFixed(3).replace(/\.?0+$/, '')}`;
    return near ? `${dec} (≈ ${near})` : dec;
  }

  const SMALL_IMAGE = 100000; // below this, megapixels would read "0.0 MP"

  /** "12.0 MP", "48K pixels" or "48 pixels". */
  function formatPixels(n) {
    if (n >= SMALL_IMAGE) return `${(n / 1e6).toFixed(1)} MP`;
    if (n >= 1000) return `${Number((n / 1000).toFixed(1))}K pixels`;
    return plural(n, 'pixel');
  }

  function formatDuration(ms) {
    if (!Number.isFinite(ms)) return null;
    if (ms < 1000) return `${ms} ms`;
    return `${(ms / 1000).toFixed(2).replace(/\.?0+$/, '')} s`;
  }

  function formatDate(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return null;
    const d = new Date(ms);
    try {
      return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' }).format(d);
    } catch (err) {
      return d.toLocaleString();
    }
  }

  /** plural(1, 'tag') is "1 tag", plural(1234, 'tag') is "1,234 tags". */
  const plural = (n, one, many = `${one}s`) => `${fmtInt(n)} ${n === 1 ? one : many}`;

  function extensionOf(name) {
    const m = /\.([a-z0-9]+)$/i.exec(name || '');
    return m ? m[1].toLowerCase() : '';
  }

  const isOrientationRotated = (o) => o >= 5 && o <= 8;

  const hasValue = (v) => v !== null && v !== undefined && v !== '';

  /** What the progress panel says for each step of reading a file. */
  const STEP_TEXT = {
    read: 'Reading the file…',
    structure: 'Reading the file structure…',
    exif: 'Reading EXIF…',
    icc: 'Reading the color profile…',
    xmp: 'Reading XMP…',
    iptc: 'Reading IPTC…',
    text: 'Reading embedded text…',
  };

  /** Why the preview can't be shown. */
  function previewProblem(result) {
    if (result.kind === 'tiff') return "Most browsers can't display TIFF images. The metadata was still read from the file.";
    if (result.kind === 'heic') return `Most browsers can't display ${result.format} images; Safari can. The metadata was still read from the file.`;
    return "Your browser couldn't display this image: its image data may be damaged, or use a feature the browser doesn't support. The metadata was still read from the file.";
  }

  /* ------------------------------------------------------------------ *
   * File validation
   * ------------------------------------------------------------------ */
  function validateFile(file) {
    if (!file) return 'No file was selected.';
    if (file.size === 0) return `"${file.name}" is empty (0 bytes).`;
    if (file.size > MAX_FILE_SIZE) {
      const max = `${MAX_FILE_SIZE / (1024 * 1024)} MB`;
      const size = formatBytes(file.size) === formatBytes(MAX_FILE_SIZE) ? `just over ${max}` : formatBytes(file.size);
      return `"${file.name}" is too large (${size}). The limit is ${max}.`;
    }
    const ext = extensionOf(file.name);
    const type = (file.type || '').toLowerCase();
    const extOk = ACCEPTED_EXTENSIONS.includes(ext);
    const mimeOk = ACCEPTED_MIME.includes(type);
    if (!extOk && !mimeOk) {
      const what = type || (ext ? `.${ext}` : 'unknown type');
      return `"${file.name}" (${what}) isn't a supported format. Please choose a JPEG, PNG, WebP, GIF, TIFF, HEIC or AVIF image.`;
    }
    return null;
  }

  /* ------------------------------------------------------------------ *
   * Section models (shared by the UI and the JSON export)
   * ------------------------------------------------------------------ */
  function buildModel(file, result, preview, pixels, { pasted = false } = {}) {
    const w = result.width || (preview.ok ? preview.width : null);
    const hgt = result.height || (preview.ok ? preview.height : null);
    const exif = result.exif ? result.exif.fields : {};
    const pixelCount = w && hgt ? w * hgt : null;
    const rotated = result.exif && isOrientationRotated(result.exif.orientation);

    const basic = [
      { key: 'fileName', label: 'File name', value: file.name, mono: false },
      { key: 'format', label: 'Format', value: `${result.format}${file.name && extensionOf(file.name) ? ` (.${extensionOf(file.name)})` : ''}` },
      { key: 'mimeType', label: 'MIME type', value: result.mime + (file.type && file.type !== result.mime ? ` (browser reported ${file.type})` : '') },
      { key: 'fileSize', label: 'File size', value: `${formatBytes(file.size)} (${fmtInt(file.size)} bytes)` },
      { key: 'dimensions', label: 'Dimensions', value: w && hgt ? `${w} × ${hgt} px` : null },
      { key: 'aspectRatio', label: 'Aspect ratio', value: aspectRatio(w, hgt) },
      // Browsers date a pasted image with the time of pasting.
      { key: 'lastModified', label: 'Last modified', value: pasted ? null : formatDate(file.lastModified), mono: false, empty: pasted ? 'Pasted' : 'Not reported by browser' },
      { key: 'colorDepth', label: 'Color depth', value: result.colorDepth },
    ];

    const additional = [
      { key: 'pixelCount', label: 'Pixel count', value: pixelCount ? `${fmtInt(pixelCount)} pixels` : null },
      { key: 'megapixels', label: 'Megapixels', value: pixelCount ? (pixelCount < SMALL_IMAGE ? formatPixels(pixelCount) : `${(pixelCount / 1e6).toFixed(2)} MP`) : null },
      rotated && w && hgt ? { key: 'displayDimensions', label: 'Displayed as', value: `${hgt} × ${w} px (after EXIF rotation)` } : null,
      { key: 'colorModel', label: 'Color model', value: result.colorModel },
      { key: 'bitsPerPixel', label: 'Bits per pixel', value: result.bitsPerPixel ? String(result.bitsPerPixel) : null },
      { key: 'alpha', label: 'Alpha / transparency', value: result.alphaDetail || (result.alpha === null ? null : result.alpha ? 'Yes' : 'No') },
      { key: 'resolution', label: 'Resolution', value: result.resolution, empty: 'Not specified' },
      {
        key: 'colorProfile',
        label: 'Color profile',
        value: result.icc
          ? [result.icc.description || 'Embedded ICC profile', [result.icc.colorSpace, result.icc.version && `ICC v${result.icc.version}`].filter(Boolean).join(', ')].filter(Boolean).join(' · ')
          : null,
        empty: 'None embedded',
      },
      result.animation
        ? {
            key: 'animation',
            label: 'Animation',
            value: [plural(result.animation.frames, 'frame'), result.animation.durationMs ? formatDuration(result.animation.durationMs) : null, result.animation.loop ? `loop: ${result.animation.loop}` : null].filter(Boolean).join(' · '),
          }
        : null,
      ...result.encoding.map(([label, value]) => ({ key: label, label, value })),
    ].filter(Boolean);

    // undefined: still being checked; null: not possible (the image can't be decoded).
    const checking = { value: null, empty: 'Checking…', mono: false };
    const analysis = pixels === undefined
      ? [
          { key: 'transparentPixels', label: 'Transparent pixels', ...checking },
          { key: 'averageColor', label: 'Average color', ...checking },
          { key: 'grayscale', label: 'Grayscale content', ...checking },
        ]
      : pixels
      ? [
          { key: 'transparentPixels', label: 'Transparent pixels', value: describeTransparency(result, pixels), mono: false },
          { key: 'averageColor', label: 'Average color', value: pixels.average, swatch: pixels.average },
          { key: 'grayscale', label: 'Grayscale content', value: pixels.grayscale ? (pixels.wholeImage ? 'Yes' : 'Yes, in a sample') : 'No', mono: false },
        ]
      : null;

    const camera = [
      { key: 'make', label: 'Manufacturer', value: exif.make },
      { key: 'model', label: 'Model', value: exif.model },
      { key: 'lensMake', label: 'Lens make', value: exif.lensMake },
      { key: 'lensModel', label: 'Lens model', value: exif.lensModel },
      { key: 'lensSpecification', label: 'Lens specification', value: exif.lensSpecification },
      { key: 'bodySerialNumber', label: 'Body serial number', value: exif.bodySerialNumber },
      { key: 'lensSerialNumber', label: 'Lens serial number', value: exif.lensSerialNumber },
      { key: 'cameraOwner', label: 'Camera owner', value: exif.cameraOwner },
    ];
    const hasCamera = camera.some((r) => hasValue(r.value));

    const exifRows = [
      { key: 'dateTaken', label: 'Date taken', value: exif.dateTaken },
      { key: 'iso', label: 'ISO', value: exif.iso },
      { key: 'shutterSpeed', label: 'Shutter speed', value: exif.shutterSpeed },
      { key: 'aperture', label: 'Aperture', value: exif.aperture },
      { key: 'focalLength', label: 'Focal length', value: exif.focalLength },
      { key: 'orientation', label: 'Orientation', value: exif.orientation },
      { key: 'software', label: 'Software', value: exif.software },
      { key: 'exposureCompensation', label: 'Exposure compensation', value: exif.exposureCompensation },
      { key: 'exposureProgram', label: 'Exposure program', value: exif.exposureProgram },
      { key: 'exposureMode', label: 'Exposure mode', value: exif.exposureMode },
      { key: 'meteringMode', label: 'Metering mode', value: exif.meteringMode },
      { key: 'flash', label: 'Flash', value: exif.flash },
      { key: 'whiteBalance', label: 'White balance', value: exif.whiteBalance },
      { key: 'sceneType', label: 'Scene type', value: exif.sceneType },
      { key: 'digitalZoom', label: 'Digital zoom', value: exif.digitalZoom },
      { key: 'colorSpace', label: 'Color space (EXIF)', value: exif.colorSpace },
      { key: 'dateDigitized', label: 'Date digitized', value: exif.dateDigitized },
      { key: 'dateModified', label: 'Date modified (EXIF)', value: exif.dateModified },
      { key: 'artist', label: 'Artist', value: exif.artist },
      { key: 'copyright', label: 'Copyright', value: exif.copyright },
      { key: 'description', label: 'Description', value: exif.description },
      { key: 'keywords', label: 'Keywords', value: exif.keywords },
      { key: 'userComment', label: 'User comment', value: exif.userComment },
      { key: 'hostComputer', label: 'Host computer', value: exif.hostComputer },
      { key: 'uniqueId', label: 'Image unique ID', value: exif.uniqueId },
      { key: 'exifVersion', label: 'EXIF version', value: exif.exifVersion },
    ];
    // Always show the core fields; only show secondary fields when present.
    const CORE = new Set(['dateTaken', 'iso', 'shutterSpeed', 'aperture', 'focalLength', 'orientation', 'software']);
    const exifVisible = exifRows.filter((r) => CORE.has(r.key) || hasValue(r.value));

    const gps = result.gps
      ? [
          { key: 'coordinates', label: 'Coordinates (decimal)', value: result.gps.coordinates, empty: 'No coordinates recorded' },
          { key: 'latitude', label: 'Latitude', value: result.gps.latitudeDms },
          { key: 'longitude', label: 'Longitude', value: result.gps.longitudeDms },
          { key: 'altitude', label: 'Altitude', value: result.gps.altitude },
          { key: 'timestamp', label: 'GPS timestamp', value: result.gps.timestamp },
          { key: 'direction', label: 'Image direction', value: result.gps.direction },
          { key: 'speed', label: 'Speed', value: result.gps.speed },
          { key: 'horizontalError', label: 'Horizontal error', value: result.gps.horizontalError },
          { key: 'dop', label: 'Dilution of precision', value: result.gps.dop },
          { key: 'satellites', label: 'Satellites', value: result.gps.satellites },
          { key: 'mapDatum', label: 'Map datum', value: result.gps.mapDatum },
          { key: 'processingMethod', label: 'Processing method', value: result.gps.processingMethod },
        ].filter((r) => r.key === 'coordinates' || hasValue(r.value))
      : null;

    // Repeated fields (keywords, creators) are listed on one row.
    const iptc = result.iptc
      ? IPTC_FIELDS.map((f) => {
          const v = result.iptc.fields[f.key];
          return { key: f.key, label: f.label, value: Array.isArray(v) ? v.join(', ') : v, mono: false };
        }).filter((r) => hasValue(r.value))
      : null;

    return { pasted, w, h: hgt, pixelCount, basic, additional, analysis, camera, hasCamera, exifRows, exifVisible, gps, iptc };
  }

  /** A scaled-down sample can miss single pixels, so only a full check or the format itself proves opacity. */
  function describeTransparency(result, pixels) {
    if (pixels.transparent) return 'Yes – some pixels are not fully opaque';
    return pixels.wholeImage || result.alpha === false ? 'No – fully opaque' : 'None found in a sample';
  }

  function rowsToObject(rows) {
    const out = {};
    for (const r of rows || []) out[r.key] = hasValue(r.value) ? r.value : null;
    return out;
  }

  function buildExport(file, result, model, pixels) {
    return {
      generator: 'PixelPeek',
      generatedAt: new Date().toISOString(),
      note: 'Generated locally in the browser. Absent values were not present in the file.',
      file: {
        name: file.name,
        sizeBytes: file.size,
        size: formatBytes(file.size),
        browserMimeType: file.type || null,
        source: model.pasted ? 'pasted' : 'file',
        lastModified: file.lastModified && !model.pasted ? new Date(file.lastModified).toISOString() : null,
      },
      image: {
        format: result.format,
        mimeType: result.mime,
        width: model.w,
        height: model.h,
        aspectRatio: aspectRatio(model.w, model.h),
        pixelCount: model.pixelCount,
        megapixels: model.pixelCount ? Number((model.pixelCount / 1e6).toFixed(model.pixelCount < SMALL_IMAGE ? 6 : 2)) : null,
        colorDepth: result.colorDepth,
        bitsPerPixel: result.bitsPerPixel,
        colorModel: result.colorModel,
        alpha: result.alpha,
        resolution: result.resolution,
      },
      encoding: Object.fromEntries(result.encoding),
      colorProfile: result.icc,
      animation: result.animation,
      camera: model.hasCamera ? rowsToObject(model.camera) : null,
      exif: hasExif(result) ? rowsToObject(model.exifRows) : null,
      tiff: result.exif && !hasExif(result) ? rowsToObject(model.exifRows.filter((r) => hasValue(r.value))) : null,
      gps: result.gps,
      xmp: result.xmp && result.xmp.fields.length ? Object.fromEntries(result.xmp.fields.map((f) => [f.key, f.value])) : null,
      iptc: result.iptc ? { characterSet: result.iptc.charset, ...result.iptc.fields } : null,
      embeddedText: result.text.length ? result.text : null,
      rawTags: result.exif
        ? Object.fromEntries(result.exif.groups.map((g) => [g.name, Object.fromEntries(g.tags.map((t) => [`${t.name} (${t.id})`, t.value]))]))
        : null,
      pixelAnalysis: pixels ? { sampledAt: pixels.sampleSize, wholeImage: pixels.wholeImage, transparentPixels: pixels.transparent, averageColor: pixels.average, grayscale: pixels.grayscale } : null,
      warnings: result.warnings.length ? result.warnings : null,
    };
  }

  /**
   * Every TIFF file has tags for its size and layout. Only an EXIF or GPS
   * directory makes them EXIF metadata; other formats have tags only then.
   */
  const hasExif = (result) => !!result.exif && (result.kind !== 'tiff' || result.exif.hasExifIfd || !!result.gps);

  // How the brands write themselves, for makers that fill in "NIKON CORPORATION" and the like.
  const BRANDS = new Map(
    ['Apple', 'Canon', 'Casio', 'DJI', 'Fujifilm', 'Google', 'GoPro', 'Hasselblad', 'HTC', 'Huawei', 'Kodak', 'Konica', 'Leica', 'LG', 'Minolta', 'Motorola',
      'Nikon', 'Nokia', 'Olympus', 'OnePlus', 'Panasonic', 'Pentax', 'Ricoh', 'Samsung', 'Sigma', 'Sony', 'Xiaomi'].map((b) => [b.toLowerCase(), b]),
  );
  const COMPANY_SUFFIX = /[\s,]+(?:corporation|corp|company|co|ltd|limited|inc|gmbh|ag|imaging|optical|camera|electronics|techwin|digital)\b\.?/gi;

  /** "Nikon D850" from "NIKON CORPORATION" and "NIKON D850". */
  function cameraName(make, model) {
    const words = (s) => (s || '').split(/\s+/).filter(Boolean);
    const modelWords = words(model);
    const ownBrand = modelWords.length > 0 && BRANDS.get(modelWords[0].toLowerCase());
    if (ownBrand) return [ownBrand, ...modelWords.slice(1)].join(' ');
    const brand = BRANDS.get((words(make)[0] || '').replace(/,$/, '').toLowerCase()) || words((make || '').replace(COMPANY_SUFFIX, '')).join(' ');
    const name = modelWords.join(' ');
    if (!brand || name.toLowerCase().startsWith(brand.toLowerCase())) return name;
    return [brand, name].filter(Boolean).join(' ');
  }

  /** Checklist items and headline for the summary card. */
  function summaryModel(file, result, model) {
    const items = [];
    const exif = result.exif;
    const f = exif ? exif.fields : {};

    items.push(
      hasExif(result)
        ? { status: 'ok', label: 'EXIF metadata', detail: `${plural(exif.tagCount, 'tag')} found` }
        : { status: 'none', label: 'EXIF metadata', detail: exif ? `None, only ${plural(exif.tagCount, 'TIFF tag')}` : 'None found' },
    );
    const camLabel = cameraName(f.make, f.model);
    items.push(camLabel ? { status: 'ok', label: 'Camera', detail: camLabel } : { status: 'none', label: 'Camera', detail: 'Not recorded' });
    items.push(f.dateTaken ? { status: 'ok', label: 'Capture date', detail: f.dateTaken } : { status: 'none', label: 'Capture date', detail: 'Not recorded' });
    if (result.gps && result.gps.coordinates) items.push({ status: 'warn', label: 'GPS location', detail: 'Present – reveals where the photo was taken' });
    else if (result.gps) items.push({ status: 'ok', label: 'GPS data', detail: 'Present, without coordinates' });
    else items.push({ status: 'none', label: 'GPS location', detail: 'Not present' });
    items.push(result.icc ? { status: 'ok', label: 'Color profile', detail: result.icc.description || 'Embedded' } : { status: 'none', label: 'Color profile', detail: 'None embedded' });
    items.push(result.xmp ? { status: 'ok', label: 'XMP packet', detail: plural(result.xmp.fields.length, 'recognized field') } : { status: 'none', label: 'XMP packet', detail: 'Not present' });
    if (result.iptc) items.push({ status: 'ok', label: 'IPTC data', detail: plural(model.iptc.length, 'common field') });
    if (result.text.length) items.push({ status: 'ok', label: 'Embedded text', detail: plural(result.text.length, 'entry', 'entries') });
    if (result.animation) items.push({ status: 'ok', label: 'Animation', detail: plural(result.animation.frames, 'frame') });

    const headline = [result.format, model.w && model.h ? `${model.w} × ${model.h}` : null, model.pixelCount ? formatPixels(model.pixelCount) : null, formatBytes(file.size)].filter(Boolean).join(' · ');
    return { headline, items };
  }

  /** File name for the JSON download, derived from the image's file name. */
  function exportFileName(name) {
    // Letters and digits of every script are fine in file names; the rest could be unsafe.
    const base = name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{M}\p{N}_.\-]+/gu, '_') || 'image';
    return `${base}-metadata.json`;
  }

  const api = {
    MAX_FILE_SIZE, LARGE_FILE_SIZE, STEP_TEXT, previewProblem, ACCEPTED_EXTENSIONS, ACCEPTED_MIME, formatBytes, gcd, COMMON_RATIOS,
    aspectRatio, formatPixels, formatDuration, formatDate, extensionOf, isOrientationRotated, hasValue, validateFile,
    buildModel, rowsToObject, buildExport, hasExif, cameraName, plural, summaryModel,
    exportFileName,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekView})` });

  global.PixelPeekView = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
