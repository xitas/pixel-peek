/*!
 * PixelPeek – exif.js
 *
 * EXIF and GPS tag names, enums and value formatting, the raw tag lists, and
 * the interpretation of EXIF and GPS directories into display fields.
 *
 * Pure: bytes in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekExif (also module.exports in Node).
 */
(function pixelPeekExif(global) {
  'use strict';

  const {
    decodeText, ascii, cleanText, truncate, round, fmtNum, fmtInt, num, str, pad2, isPrintable
  } = global.PixelPeekBytes || require('./bytes.js');
  const { getTag } = global.PixelPeekTiff || require('./tiff.js');

  /* ================================================================== *
   * Tag dictionaries
   * ================================================================== */

  const IFD0_TAGS = {
    0x00fe: 'NewSubfileType', 0x0100: 'ImageWidth', 0x0101: 'ImageHeight', 0x0102: 'BitsPerSample',
    0x0103: 'Compression', 0x0106: 'PhotometricInterpretation', 0x010d: 'DocumentName',
    0x010e: 'ImageDescription', 0x010f: 'Make', 0x0110: 'Model', 0x0112: 'Orientation',
    0x0115: 'SamplesPerPixel', 0x0116: 'RowsPerStrip', 0x011a: 'XResolution', 0x011b: 'YResolution',
    0x011c: 'PlanarConfiguration', 0x0128: 'ResolutionUnit', 0x0131: 'Software', 0x0132: 'DateTime',
    0x013b: 'Artist', 0x013c: 'HostComputer', 0x013d: 'Predictor', 0x013e: 'WhitePoint',
    0x013f: 'PrimaryChromaticities', 0x0142: 'TileWidth', 0x0143: 'TileLength', 0x0152: 'ExtraSamples',
    0x0153: 'SampleFormat', 0x0211: 'YCbCrCoefficients', 0x0212: 'YCbCrSubSampling',
    0x0213: 'YCbCrPositioning', 0x0214: 'ReferenceBlackWhite', 0x02bc: 'XMLPacket (XMP)',
    0x4746: 'Rating', 0x4749: 'RatingPercent', 0x8298: 'Copyright', 0x83bb: 'IPTC-NAA',
    0x8649: 'PhotoshopSettings', 0x8773: 'InterColorProfile (ICC)', 0x9c9b: 'XPTitle',
    0x9c9c: 'XPComment', 0x9c9d: 'XPAuthor', 0x9c9e: 'XPKeywords', 0x9c9f: 'XPSubject',
  };

  const EXIF_TAGS = {
    0x829a: 'ExposureTime', 0x829d: 'FNumber', 0x8822: 'ExposureProgram', 0x8824: 'SpectralSensitivity',
    0x8827: 'ISOSpeedRatings', 0x8830: 'SensitivityType', 0x8831: 'StandardOutputSensitivity',
    0x8832: 'RecommendedExposureIndex', 0x8833: 'ISOSpeed', 0x8834: 'ISOSpeedLatitudeyyy',
    0x8835: 'ISOSpeedLatitudezzz', 0x9000: 'ExifVersion', 0x9003: 'DateTimeOriginal',
    0x9004: 'DateTimeDigitized', 0x9010: 'OffsetTime', 0x9011: 'OffsetTimeOriginal',
    0x9012: 'OffsetTimeDigitized', 0x9101: 'ComponentsConfiguration', 0x9102: 'CompressedBitsPerPixel',
    0x9201: 'ShutterSpeedValue', 0x9202: 'ApertureValue', 0x9203: 'BrightnessValue',
    0x9204: 'ExposureBiasValue', 0x9205: 'MaxApertureValue', 0x9206: 'SubjectDistance',
    0x9207: 'MeteringMode', 0x9208: 'LightSource', 0x9209: 'Flash', 0x920a: 'FocalLength',
    0x9214: 'SubjectArea', 0x927c: 'MakerNote', 0x9286: 'UserComment', 0x9290: 'SubSecTime',
    0x9291: 'SubSecTimeOriginal', 0x9292: 'SubSecTimeDigitized', 0xa000: 'FlashpixVersion',
    0xa001: 'ColorSpace', 0xa002: 'PixelXDimension', 0xa003: 'PixelYDimension',
    0xa20e: 'FocalPlaneXResolution', 0xa20f: 'FocalPlaneYResolution', 0xa210: 'FocalPlaneResolutionUnit',
    0xa215: 'ExposureIndex', 0xa217: 'SensingMethod', 0xa300: 'FileSource', 0xa301: 'SceneType',
    0xa401: 'CustomRendered', 0xa402: 'ExposureMode', 0xa403: 'WhiteBalance', 0xa404: 'DigitalZoomRatio',
    0xa405: 'FocalLengthIn35mmFilm', 0xa406: 'SceneCaptureType', 0xa407: 'GainControl', 0xa408: 'Contrast',
    0xa409: 'Saturation', 0xa40a: 'Sharpness', 0xa40c: 'SubjectDistanceRange', 0xa420: 'ImageUniqueID',
    0xa430: 'CameraOwnerName', 0xa431: 'BodySerialNumber', 0xa432: 'LensSpecification',
    0xa433: 'LensMake', 0xa434: 'LensModel', 0xa435: 'LensSerialNumber', 0xa460: 'CompositeImage',
  };

  const GPS_TAGS = {
    0x00: 'GPSVersionID', 0x01: 'GPSLatitudeRef', 0x02: 'GPSLatitude', 0x03: 'GPSLongitudeRef',
    0x04: 'GPSLongitude', 0x05: 'GPSAltitudeRef', 0x06: 'GPSAltitude', 0x07: 'GPSTimeStamp',
    0x08: 'GPSSatellites', 0x09: 'GPSStatus', 0x0a: 'GPSMeasureMode', 0x0b: 'GPSDOP', 0x0c: 'GPSSpeedRef',
    0x0d: 'GPSSpeed', 0x0e: 'GPSTrackRef', 0x0f: 'GPSTrack', 0x10: 'GPSImgDirectionRef',
    0x11: 'GPSImgDirection', 0x12: 'GPSMapDatum', 0x13: 'GPSDestLatitudeRef', 0x14: 'GPSDestLatitude',
    0x15: 'GPSDestLongitudeRef', 0x16: 'GPSDestLongitude', 0x17: 'GPSDestBearingRef',
    0x18: 'GPSDestBearing', 0x19: 'GPSDestDistanceRef', 0x1a: 'GPSDestDistance',
    0x1b: 'GPSProcessingMethod', 0x1c: 'GPSAreaInformation', 0x1d: 'GPSDateStamp',
    0x1e: 'GPSDifferential', 0x1f: 'GPSHPositioningError',
  };

  /** Structural tags that carry offsets rather than meaningful values. */
  const SKIP_TAGS = new Set([0x8769, 0x8825, 0xa005, 0x0111, 0x0117, 0x0144, 0x0145, 0x0201, 0x0202, 0x014a]);

  const TIFF_COMPRESSION = {
    1: 'Uncompressed', 2: 'CCITT modified Huffman RLE', 3: 'CCITT Group 3 fax', 4: 'CCITT Group 4 fax',
    5: 'LZW', 6: 'JPEG (old-style)', 7: 'JPEG', 8: 'Deflate (Adobe)', 32773: 'PackBits',
    32946: 'Deflate', 34712: 'JPEG 2000', 34887: 'LERC', 34925: 'LZMA', 50000: 'Zstandard', 50001: 'WebP',
  };

  const ENUMS = {
    Orientation: {
      1: 'Horizontal (normal)', 2: 'Mirrored horizontally', 3: 'Rotated 180°', 4: 'Mirrored vertically',
      5: 'Mirrored horizontally, rotated 270° CW', 6: 'Rotated 90° CW',
      7: 'Mirrored horizontally, rotated 90° CW', 8: 'Rotated 270° CW',
    },
    ResolutionUnit: { 1: 'None', 2: 'Inches', 3: 'Centimeters' },
    FocalPlaneResolutionUnit: { 1: 'None', 2: 'Inches', 3: 'Centimeters' },
    Compression: TIFF_COMPRESSION,
    PhotometricInterpretation: {
      0: 'WhiteIsZero', 1: 'BlackIsZero', 2: 'RGB', 3: 'Palette', 4: 'Transparency mask', 5: 'CMYK',
      6: 'YCbCr', 8: 'CIE L*a*b*', 9: 'ICC L*a*b*', 10: 'ITU L*a*b*', 32844: 'LogL', 32845: 'LogLuv',
      34892: 'Linear raw',
    },
    PlanarConfiguration: { 1: 'Chunky (interleaved)', 2: 'Planar' },
    YCbCrPositioning: { 1: 'Centered', 2: 'Co-sited' },
    ExposureProgram: {
      0: 'Not defined', 1: 'Manual', 2: 'Normal program', 3: 'Aperture priority', 4: 'Shutter priority',
      5: 'Creative program', 6: 'Action program', 7: 'Portrait mode', 8: 'Landscape mode',
    },
    MeteringMode: {
      0: 'Unknown', 1: 'Average', 2: 'Center-weighted average', 3: 'Spot', 4: 'Multi-spot',
      5: 'Multi-segment (pattern)', 6: 'Partial', 255: 'Other',
    },
    LightSource: {
      0: 'Unknown', 1: 'Daylight', 2: 'Fluorescent', 3: 'Tungsten (incandescent)', 4: 'Flash',
      9: 'Fine weather', 10: 'Cloudy', 11: 'Shade', 12: 'Daylight fluorescent', 13: 'Day white fluorescent',
      14: 'Cool white fluorescent', 15: 'White fluorescent', 16: 'Warm white fluorescent', 17: 'Standard light A', 18: 'Standard light B',
      19: 'Standard light C', 20: 'D55', 21: 'D65', 22: 'D75', 23: 'D50', 24: 'ISO studio tungsten',
      255: 'Other',
    },
    ColorSpace: { 1: 'sRGB', 2: 'Adobe RGB', 65535: 'Uncalibrated' },
    SensingMethod: {
      1: 'Not defined', 2: 'One-chip color area', 3: 'Two-chip color area', 4: 'Three-chip color area',
      5: 'Color sequential area', 7: 'Trilinear', 8: 'Color sequential linear',
    },
    CustomRendered: { 0: 'Normal process', 1: 'Custom process' },
    ExposureMode: { 0: 'Auto', 1: 'Manual', 2: 'Auto bracket' },
    WhiteBalance: { 0: 'Auto', 1: 'Manual' },
    SceneCaptureType: { 0: 'Standard', 1: 'Landscape', 2: 'Portrait', 3: 'Night scene' },
    GainControl: { 0: 'None', 1: 'Low gain up', 2: 'High gain up', 3: 'Low gain down', 4: 'High gain down' },
    Contrast: { 0: 'Normal', 1: 'Low', 2: 'High' },
    Saturation: { 0: 'Normal', 1: 'Low', 2: 'High' },
    Sharpness: { 0: 'Normal', 1: 'Soft', 2: 'Hard' },
    SubjectDistanceRange: { 0: 'Unknown', 1: 'Macro', 2: 'Close', 3: 'Distant' },
    SensitivityType: {
      0: 'Unknown', 1: 'Standard output sensitivity', 2: 'Recommended exposure index', 3: 'ISO speed',
      4: 'SOS + REI', 5: 'SOS + ISO speed', 6: 'REI + ISO speed', 7: 'SOS + REI + ISO speed',
    },
    CompositeImage: {
      0: 'Unknown', 1: 'Not a composite image', 2: 'General composite image',
      3: 'Composite captured while shooting',
    },
    SampleFormat: { 1: 'Unsigned integer', 2: 'Signed integer', 3: 'Floating point', 4: 'Undefined' },
    Predictor: { 1: 'None', 2: 'Horizontal differencing', 3: 'Floating point' },
    ExtraSamples: { 0: 'Unspecified', 1: 'Associated alpha', 2: 'Unassociated alpha' },
    // EXIF 3.0 added 2 and 3 for heights measured from sea level itself.
    GPSAltitudeRef: { 0: 'Above sea level', 1: 'Below sea level', 2: 'Above sea level', 3: 'Below sea level' },
    GPSDifferential: { 0: 'No correction', 1: 'Differential corrected' },
  };

  /* ================================================================== *
   * EXIF value formatting
   * ================================================================== */

  // Damaged APEX values lead to absurd numbers; nothing is shown for those.
  const MAX_EXPOSURE_SECONDS = 1e7;
  const MIN_EXPOSURE_SECONDS = 1e-9;
  const MAX_F_NUMBER = 1000;

  function formatExposureTime(t) {
    if (!(t >= MIN_EXPOSURE_SECONDS && t <= MAX_EXPOSURE_SECONDS)) return null;
    if (t >= 1) return `${round(t, 1)} s`;
    const d = 1 / t;
    const n = Math.round(d);
    if (n >= 2 && (d > 3 || Math.abs(d - n) < 0.05 * d)) return `1/${n} s`;
    return `${round(t, 2)} s`;
  }

  function formatAperture(f) {
    return f > 0 && f <= MAX_F_NUMBER ? `f/${round(f, 1)}` : null;
  }

  function formatEv(v) {
    if (v == null || !Number.isFinite(v)) return null;
    const ev = round(Math.abs(v), 2);
    if (ev === 0) return '0 EV';
    return `${v > 0 ? '+' : '−'}${ev} EV`;
  }

  function formatFlash(v) {
    const n = num(v);
    if (n == null) return null;
    if (n & 0x20) return 'No flash function';
    const parts = [n & 1 ? 'Fired' : 'Did not fire'];
    const mode = (n >> 3) & 3;
    if (mode === 1) parts.push('compulsory');
    else if (mode === 2) parts.push('suppressed');
    else if (mode === 3) parts.push('auto mode');
    const ret = (n >> 1) & 3;
    if (ret === 2) parts.push('return not detected');
    else if (ret === 3) parts.push('return detected');
    if (n & 0x40) parts.push('red-eye reduction');
    return parts.join(', ');
  }

  /** "2024-05-06 07:08:09.12 (UTC+02:00)"; without an offset the zone is unknown, which is said. */
  function formatExifDate(dt, subsec, offset) {
    if (typeof dt !== 'string') return null;
    const m = dt.match(/^(\d{4})[:\-](\d{2})[:\-](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
    const isDateOnly = m && !m[4];
    // After a date without a time only blanks may follow ("2024:05:06   :  :  ").
    if (!m || (isDateOnly && !/^[\s:]*$/.test(dt.slice(10)))) return /^[\s0:\-]*$/.test(dt) ? null : dt.trim();
    if (m[1] === '0000') return null;
    const date = `${m[1]}-${m[2]}-${m[3]}`;
    if (isDateOnly) return date;
    let out = `${date} ${m[4]}:${m[5]}`;
    if (m[6]) {
      out += `:${m[6]}`;
      const ss = str(subsec);
      if (ss && /^\d+$/.test(ss)) out += '.' + ss;
    }
    const off = str(offset);
    if (off === 'Z') return `${out} (UTC)`;
    return off && /^[+-]\d{2}:\d{2}$/.test(off) ? `${out} (UTC${off})` : `${out} (time zone unknown)`;
  }

  function formatLensSpec(v) {
    if (!Array.isArray(v) || v.length < 2) return null;
    const [minF, maxF, minA, maxA] = v;
    if (!(minF > 0)) return null;
    let out = maxF > 0 && maxF !== minF ? `${round(minF, 1)}–${round(maxF, 1)} mm` : `${round(minF, 1)} mm`;
    if (minA > 0) out += maxA > 0 && maxA !== minA ? ` f/${round(minA, 1)}–${round(maxA, 1)}` : ` f/${round(minA, 1)}`;
    return out;
  }

  function formatVersion(v) {
    if (!(v instanceof Uint8Array) || v.length < 4) return null;
    const s = ascii(v, 0, 4);
    if (!/^\d{4}$/.test(s)) return genericValue(v);
    return `${parseInt(s.slice(0, 2), 10)}.${s.slice(2)}`;
  }

  function formatResolution(x, y, unit) {
    const rx = num(x);
    const ry = num(y);
    if (!(rx > 0)) return null;
    const u = { 2: 'dpi', 3: 'dots/cm' }[num(unit) ?? 2] || '(no unit)';
    if (!(ry > 0) || ry === rx) return `${round(rx, 2)} ${u}`;
    return `${round(rx, 2)} × ${round(ry, 2)} ${u}`;
  }

  function decodeXp(v) {
    if (!(v instanceof Uint8Array)) return null;
    try {
      const text = cleanText(new TextDecoder('utf-16le').decode(v));
      return text || null;
    } catch (err) {
      return null;
    }
  }

  /**
   * UTF-16 without a byte order mark should follow the file's byte order, but
   * many writers ignore that. Western text has a zero in every other byte,
   * which shows the real order; other text falls back to the file's.
   */
  function decodeUtf16(bytes, littleEndian) {
    let even = 0;
    let odd = 0;
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      if (bytes[i] === 0 && bytes[i + 1] !== 0) even++;
      else if (bytes[i + 1] === 0 && bytes[i] !== 0) odd++;
    }
    const le = even === odd ? littleEndian : odd > even;
    const hasBom = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
    return hasBom ? decodeText(bytes) : new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(bytes);
  }

  /** JIS text: ISO-2022-JP with escape codes, or Shift JIS, which some writers use instead. */
  function decodeJis(bytes) {
    const encoding = bytes.includes(0x1b) ? 'iso-2022-jp' : 'shift_jis';
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  }

  function decodeUserComment(v, littleEndian) {
    if (typeof v === 'string') return str(v);
    if (!(v instanceof Uint8Array) || v.length <= 8) return null;
    const header = ascii(v, 0, 8);
    const body = v.subarray(8);
    let text = null;
    try {
      if (header.startsWith('UNICODE')) text = decodeUtf16(body, littleEndian);
      else if (header.startsWith('JIS')) text = decodeJis(body);
      else text = decodeText(body); // "ASCII" or no code: often UTF-8 or Latin-1
    } catch (err) {
      text = null;
    }
    text = text ? cleanText(text) : '';
    return text || null;
  }

  /** A comment for the raw tag list, which also tells unreadable from empty. */
  function describeComment(v, littleEndian) {
    const text = decodeUserComment(v, littleEndian);
    if (text) return text;
    const unreadable = v instanceof Uint8Array && v.subarray(8).some((b) => b !== 0 && b !== 0x20);
    return unreadable ? `${fmtInt(v.length - 8)} bytes of text that could not be decoded` : '(empty)';
  }

  /** "Photographer", "Photographer (editor: Editor)" or "Editor (editor)". */
  function formatCopyright(v) {
    if (typeof v !== 'string') return null;
    const [photographer, editor] = v.split('\0').map((s) => s.trim());
    if (!editor) return photographer || null;
    return photographer ? `${photographer} (editor: ${editor})` : `${editor} (editor)`;
  }

  const UNKNOWN_REFERENCE = 'reference unknown';

  /** The hemisphere letter ("N", "S", "E" or "W"), or null when the file doesn't say. */
  function hemisphere(ref, positive, negative) {
    const r = (str(ref) || '').charAt(0).toUpperCase();
    return r === positive || r === negative ? r : null;
  }

  function toDecimalDegrees(v, ref, max) {
    let d;
    if (Array.isArray(v)) {
      const [a, b = 0, c = 0] = v;
      if (![a, b, c].every(Number.isFinite)) return null;
      d = a + b / 60 + c / 3600;
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      d = v;
    } else {
      return null;
    }
    const r = str(ref);
    if (r && /^[SW]/i.test(r)) d = -Math.abs(d);
    return Math.abs(d) > max ? null : d;
  }

  /** `pos` and `neg` name the hemispheres; pass a null `neg` to show only `pos` (an unknown reference). */
  function formatDms(decimal, pos, neg) {
    const abs = Math.abs(decimal);
    let deg = Math.floor(abs);
    let min = Math.floor((abs - deg) * 60);
    let sec = (abs - deg - min / 60) * 3600;
    if (sec.toFixed(2) === '60.00') {
      sec = 0;
      min += 1;
    }
    if (min === 60) {
      min = 0;
      deg += 1;
    }
    return `${deg}° ${min}′ ${sec.toFixed(2)}″ ${decimal < 0 && neg ? neg : pos}`;
  }

  function formatDmsArray(v) {
    if (!Array.isArray(v) || v.length < 3 || !v.every(Number.isFinite)) return genericValue(v);
    return `${fmtNum(v[0])}° ${fmtNum(v[1])}′ ${fmtNum(round(v[2], 4))}″`;
  }

  function formatGpsTime(v) {
    if (!Array.isArray(v) || v.length < 3 || !v.every(Number.isFinite)) return null;
    // Work in hundredths of a second, so 59.999 carries into the next minute.
    let total = Math.round((v[0] * 3600 + v[1] * 60 + v[2]) * 100);
    // Past midnight it would need the next date, so stay just before it.
    if (v[0] < 24 && total >= 8640000) total = 8639999;
    const part = total % 6000;
    const secs = part % 100 === 0 ? pad2(part / 100) : (part / 100).toFixed(2).padStart(5, '0');
    return `${pad2(Math.floor(total / 360000))}:${pad2(Math.floor(total / 6000) % 60)}:${secs}`;
  }

  function genericValue(v) {
    if (v && v.omitted) return `${fmtInt(v.count)} values (omitted)`;
    if (typeof v === 'string') return v || '(empty)';
    if (typeof v === 'number') return fmtNum(v);
    if (v instanceof Uint8Array) {
      if (v.length <= 64 && isPrintable(v)) return cleanText(ascii(v, 0, v.length)) || '(empty)';
      return v.length <= 16 ? Array.from(v).join(' ') : `${fmtInt(v.length)} bytes (binary)`;
    }
    if (Array.isArray(v)) {
      const items = v.slice(0, 16).map(fmtNum);
      return items.join(', ') + (v.length > 16 ? `, … (${v.length} values)` : '');
    }
    return String(v);
  }

  function enumText(name, v) {
    const n = num(v);
    if (n == null) return null;
    return (ENUMS[name] && ENUMS[name][n]) || `Unknown (${n})`;
  }

  const describeApex = (n, meaning) => `${fmtNum(round(n, 3))} APEX${meaning ? ` (≈ ${meaning})` : ''}`;

  function formatTagValue(name, entry, le) {
    const v = entry.value;
    if (v && v.omitted) return `${fmtInt(v.count)} values (omitted)`;
    if (ENUMS[name] && num(v) != null) return enumText(name, v);
    const n = num(v);
    switch (name) {
      case 'ExposureTime':
        return formatExposureTime(n) || genericValue(v);
      case 'ShutterSpeedValue':
        return n != null ? describeApex(n, formatExposureTime(Math.pow(2, -n))) : genericValue(v);
      case 'FNumber':
        return formatAperture(n) || genericValue(v);
      case 'ApertureValue':
      case 'MaxApertureValue':
        return n != null ? describeApex(n, formatAperture(Math.pow(Math.SQRT2, n))) : genericValue(v);
      case 'FocalLength':
        return n != null ? `${fmtNum(round(n, 2))} mm` : genericValue(v);
      case 'FocalLengthIn35mmFilm':
        return n != null ? `${n} mm` : genericValue(v);
      case 'ExposureBiasValue':
        return formatEv(n) || genericValue(v);
      case 'SubjectDistance':
        if (entry.infinite) return 'Infinity';
        if (n === 0) return 'Unknown';
        return n != null ? `${fmtNum(round(n, 2))} m` : genericValue(v);
      case 'Flash':
        return formatFlash(v) || genericValue(v);
      case 'ExifVersion':
      case 'FlashpixVersion':
        return formatVersion(v) || genericValue(v);
      case 'ComponentsConfiguration':
        return v instanceof Uint8Array
          ? Array.from(v).map((c) => ['', 'Y', 'Cb', 'Cr', 'R', 'G', 'B'][c] || '').filter(Boolean).join(', ') || '—'
          : genericValue(v);
      case 'FileSource':
        return n === 3 ? 'Digital still camera' : genericValue(v);
      case 'SceneType':
        return n === 1 ? 'Directly photographed' : genericValue(v);
      case 'UserComment':
      case 'GPSProcessingMethod':
      case 'GPSAreaInformation':
        return describeComment(v, le);
      case 'Copyright':
        return formatCopyright(v) || genericValue(v);
      case 'XPTitle':
      case 'XPComment':
      case 'XPAuthor':
      case 'XPKeywords':
      case 'XPSubject':
        return decodeXp(v) || '(empty)';
      case 'GPSLatitude':
      case 'GPSLongitude':
      case 'GPSDestLatitude':
      case 'GPSDestLongitude':
        return formatDmsArray(v);
      case 'GPSTimeStamp':
        return (formatGpsTime(v) && `${formatGpsTime(v)} UTC`) || genericValue(v);
      case 'GPSAltitude':
        return n != null ? `${fmtNum(round(n, 2))} m` : genericValue(v);
      case 'GPSVersionID':
        return v instanceof Uint8Array ? Array.from(v).join('.') : genericValue(v);
      case 'LensSpecification':
        return formatLensSpec(v) || genericValue(v);
      case 'MakerNote':
        return `${fmtInt(entry.count)} bytes (proprietary, not decoded)`;
      default:
        return genericValue(v);
    }
  }

  function listTags(ifd, dict, le) {
    if (!ifd) return [];
    const rows = [];
    for (const [tag, entry] of ifd.tags) {
      if (SKIP_TAGS.has(tag)) continue;
      const name = dict[tag] || `Unknown tag`;
      let value;
      try {
        value = formatTagValue(name, entry, le);
      } catch (err) {
        value = genericValue(entry.value);
      }
      rows.push({ id: '0x' + tag.toString(16).toUpperCase().padStart(4, '0'), name, value: truncate(String(value), 2000) });
    }
    return rows;
  }

  /* ================================================================== *
   * EXIF / GPS interpretation
   * ================================================================== */

  function interpretExif(tiff) {
    const { ifd0, exif, gps, ifd1, littleEndian } = tiff;
    const t0 = (tag) => getTag(ifd0, tag);
    const te = (tag) => getTag(exif, tag);
    const fields = {};
    const set = (key, value) => {
      if (value !== null && value !== undefined && value !== '') fields[key] = truncate(value);
    };

    // Camera
    set('make', str(t0(0x010f)));
    set('model', str(t0(0x0110)));
    set('lensMake', str(te(0xa433)));
    set('lensModel', str(te(0xa434)));
    set('lensSpecification', formatLensSpec(te(0xa432)));
    set('bodySerialNumber', str(te(0xa431)));
    set('lensSerialNumber', str(te(0xa435)));
    set('cameraOwner', str(te(0xa430)));

    // Capture
    set('dateTaken', formatExifDate(te(0x9003), te(0x9291), te(0x9011)));
    set('dateDigitized', formatExifDate(te(0x9004), te(0x9292), te(0x9012)));
    set('dateModified', formatExifDate(t0(0x0132), te(0x9290), te(0x9010)));

    // The classic tag ends at 65,535; newer tags hold the real value above that.
    const iso = num(te(0x8827));
    const newerIso = [0x8833, 0x8832, 0x8831].map((tag) => num(te(tag))).find((n) => n > 0);
    if (iso > 0 && iso < 65535) set('iso', String(iso));
    else if (newerIso) set('iso', String(newerIso));
    else if (iso === 65535) set('iso', '65535 or higher');

    let exposure = num(te(0x829a));
    if (!(exposure > 0)) {
      const apex = num(te(0x9201));
      if (apex != null) exposure = Math.pow(2, -apex);
    }
    set('shutterSpeed', exposure > 0 ? formatExposureTime(exposure) : null);

    let fnumber = num(te(0x829d));
    if (!(fnumber > 0)) {
      const apex = num(te(0x9202));
      if (apex != null) fnumber = Math.pow(Math.SQRT2, apex);
    }
    set('aperture', formatAperture(fnumber));

    const fl = num(te(0x920a));
    const fl35 = num(te(0xa405));
    if (fl > 0) {
      const equiv = fl35 > 0 && Math.round(fl35) !== Math.round(fl) ? ` (${fl35} mm in 35 mm equiv.)` : '';
      set('focalLength', `${round(fl, 1)} mm${equiv}`);
    } else if (fl35 > 0) {
      set('focalLength', `${fl35} mm (35 mm equiv.)`);
    }

    set('exposureCompensation', formatEv(num(te(0x9204))));
    set('exposureProgram', te(0x8822) != null ? enumText('ExposureProgram', te(0x8822)) : null);
    set('exposureMode', te(0xa402) != null ? enumText('ExposureMode', te(0xa402)) : null);
    set('meteringMode', te(0x9207) != null ? enumText('MeteringMode', te(0x9207)) : null);
    set('flash', formatFlash(te(0x9209)));
    set('whiteBalance', te(0xa403) != null ? enumText('WhiteBalance', te(0xa403)) : null);
    set('sceneType', te(0xa406) != null ? enumText('SceneCaptureType', te(0xa406)) : null);
    set('colorSpace', te(0xa001) != null ? enumText('ColorSpace', te(0xa001)) : null);
    set('digitalZoom', num(te(0xa404)) > 0 ? `${round(num(te(0xa404)), 2)}×` : null);

    const orientation = num(t0(0x0112));
    set('orientation', orientation ? `${ENUMS.Orientation[orientation] || 'Unknown'} (${orientation})` : null);
    set('software', str(t0(0x0131)));
    set('hostComputer', str(t0(0x013c)));
    set('artist', str(t0(0x013b)) || decodeXp(t0(0x9c9d)));
    set('copyright', formatCopyright(t0(0x8298)));
    set('description', str(t0(0x010e)) || decodeXp(t0(0x9c9b)) || decodeXp(t0(0x9c9c)));
    set('keywords', decodeXp(t0(0x9c9e)));
    set('userComment', decodeUserComment(te(0x9286), littleEndian));
    set('exifVersion', formatVersion(te(0x9000)));
    set('resolution', formatResolution(t0(0x011a), t0(0x011b), t0(0x0128)));
    set('uniqueId', str(te(0xa420)));

    const groups = [
      { name: 'IFD0 · Main image', tags: listTags(ifd0, IFD0_TAGS, littleEndian) },
      { name: 'EXIF sub-IFD', tags: listTags(exif, EXIF_TAGS, littleEndian) },
      { name: 'GPS sub-IFD', tags: listTags(gps, GPS_TAGS, littleEndian) },
    ].filter((g) => g.tags.length);

    const thumbLength = ifd1 ? num(getTag(ifd1, 0x0202)) : null;

    return {
      fields,
      groups,
      tagCount: groups.reduce((n, g) => n + g.tags.length, 0),
      hasExifIfd: !!exif,
      orientation: orientation || null,
      thumbnailBytes: getTag(ifd1, 0x0201) != null && thumbLength ? thumbLength : null,
      hasMakerNote: !!(exif && exif.tags.has(0x927c)),
    };
  }

  function interpretGps(ifd, littleEndian) {
    if (!ifd || !ifd.tags.size) return null;
    const g = (tag) => getTag(ifd, tag);
    const out = {};

    const lat = toDecimalDegrees(g(0x02), g(0x01), 90);
    const lon = toDecimalDegrees(g(0x04), g(0x03), 180);
    if (lat != null && lon != null) {
      // A minus sign says as much as a reference; a plain number without one could be either side.
      const latKnown = lat < 0 || hemisphere(g(0x01), 'N', 'S');
      const lonKnown = lon < 0 || hemisphere(g(0x03), 'E', 'W');
      const unknown = `(${UNKNOWN_REFERENCE})`;
      if (latKnown) out.latitude = round(lat, 6);
      if (lonKnown) out.longitude = round(lon, 6);
      out.latitudeDms = latKnown ? formatDms(lat, 'N', 'S') : formatDms(lat, unknown, null);
      out.longitudeDms = lonKnown ? formatDms(lon, 'E', 'W') : formatDms(lon, unknown, null);
      out.coordinates = `${lat.toFixed(6)}, ${lon.toFixed(6)}${latKnown && lonKnown ? '' : ` ${unknown}`}`;
    }

    const alt = num(g(0x06));
    if (alt != null) {
      const below = [1, 3].includes(num(g(0x05)));
      out.altitude = `${round(alt, 1)} m ${below ? 'below' : 'above'} sea level`;
    }

    const date = str(g(0x1d));
    const time = formatGpsTime(g(0x07));
    if (date || time) out.timestamp = `${date ? date.replace(/:/g, '-') : ''} ${time || ''}`.trim() + ' UTC';

    const dir = num(g(0x11));
    if (dir != null) {
      const north = { T: 'true north', M: 'magnetic north' }[(str(g(0x10)) || '').toUpperCase()];
      out.direction = `${round(dir, 1)}° (${north || UNKNOWN_REFERENCE})`;
    }

    const speed = num(g(0x0d));
    if (speed != null) {
      const unit = { K: 'km/h', M: 'mph', N: 'knots' }[str(g(0x0c)) || 'K'] || 'km/h';
      out.speed = `${round(speed, 2)} ${unit}`;
    }

    const err = num(g(0x1f));
    if (err != null) out.horizontalError = `${round(err, 1)} m`;
    const dop = num(g(0x0b));
    if (dop != null) out.dop = String(round(dop, 2));
    const datum = str(g(0x12));
    if (datum) out.mapDatum = datum;
    const sats = str(g(0x08));
    if (sats) out.satellites = sats;
    const method = decodeUserComment(g(0x1b), littleEndian);
    if (method) out.processingMethod = method;

    return Object.keys(out).length ? out : null;
  }

  const api = {
    IFD0_TAGS, EXIF_TAGS, GPS_TAGS, SKIP_TAGS, TIFF_COMPRESSION, ENUMS, formatExposureTime, formatAperture, formatEv,
    formatFlash, formatExifDate, formatLensSpec, formatVersion, formatResolution, decodeXp, decodeUserComment,
    formatCopyright,
    toDecimalDegrees, formatDms, formatDmsArray, formatGpsTime, genericValue, enumText, formatTagValue,
    listTags, interpretExif, interpretGps,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekExif})` });

  global.PixelPeekExif = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
