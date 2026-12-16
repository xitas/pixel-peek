'use strict';
/*
 * A made-up sample photo for the social preview and the README's pictures:
 * a drawn seascape (no real photo, no real person) with made-up metadata:
 *   camera   "Lumen X100", serial number "LX-000000"
 *   owner    "Sam Sample" (also as IPTC creator)
 *   GPS      47.000000, -35.000000: the open North Atlantic, nowhere near land
 *   date     2026-06-21 18:42, software "Example Editor 1.0"
 * plus an EXIF thumbnail, so the hidden data shows too.
 *
 *     const { samplePhoto } = require('./sample-image.js');
 *     const bytes = await samplePhoto();   // a JPEG, as a Uint8Array
 */
const I = require('../tests/helpers/images.js');

const { T, J } = I;
const NAME = 'sunset-at-sea.jpg';
const GPS = { latitude: 47, longitude: -35 };

/** The picture: sky, sun, sea and a small sailing boat, drawn as SVG. */
function sceneSvg(width = 1200, height = 800) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" width="${width}" height="${height}">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b3f73"/><stop offset=".55" stop-color="#e98a5d"/><stop offset="1" stop-color="#f6c26b"/></linearGradient>
    <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f5d7c"/><stop offset="1" stop-color="#10283b"/></linearGradient>
  </defs>
  <rect width="1200" height="520" fill="url(#sky)"/>
  <circle cx="820" cy="470" r="90" fill="#ffd98a"/>
  <rect y="500" width="1200" height="300" fill="url(#sea)"/>
  <g fill="#ffd98a" opacity=".55">${Array.from({ length: 9 }, (_, i) => `<rect x="${760 - i * 6}" y="${515 + i * 22}" width="${120 + i * 12}" height="5" rx="2"/>`).join('')}</g>
  <g transform="translate(300 430)">
    <path d="M0 95h220l-30 40H30z" fill="#1d1d1f"/>
    <path d="M110 0v92H20z" fill="#f4efe6"/>
    <path d="M116 18v74h80z" fill="#e7ddd0"/>
    <rect x="108" y="0" width="5" height="96" fill="#1d1d1f"/>
  </g>
</svg>`;
}

const ascii = (tag, value) => ({ tag, type: T.ASCII, value });
const dms = (deg) => [[Math.floor(deg), 1], [0, 1], [0, 1]];

/** The made-up EXIF block, with a thumbnail. */
function exifBlock(thumbnail) {
  return I.tiff({
    ifd0: [ascii(0x010f, 'Lumen'), ascii(0x0110, 'X100'), ascii(0x0131, 'Example Editor 1.0'), ascii(0x0132, '2026:06:21 19:05:00'),
      ascii(0x013b, 'Sam Sample'), ascii(0x8298, '(c) 2026 Sam Sample'), { tag: 0x0112, type: T.SHORT, value: 1 }],
    exif: [ascii(0x9003, '2026:06:21 18:42:10'), ascii(0xa431, 'LX-000000'), ascii(0xa430, 'Sam Sample'),
      { tag: 0x829a, type: T.RATIONAL, value: [[1, 250]] }, { tag: 0x829d, type: T.RATIONAL, value: [[56, 10]] }, { tag: 0x8827, type: T.SHORT, value: 200 },
      { tag: 0x920a, type: T.RATIONAL, value: [[35, 1]] }],
    gps: [ascii(0x0001, 'N'), { tag: 0x0002, type: T.RATIONAL, value: dms(GPS.latitude) }, ascii(0x0003, 'W'), { tag: 0x0004, type: T.RATIONAL, value: dms(-GPS.longitude) }],
    thumbnail,
  });
}

/** The sample photo: a JPEG of the scene with the made-up EXIF, XMP and IPTC. */
async function samplePhoto() {
  const sharp = require('sharp');
  const svg = Buffer.from(sceneSvg());
  const main = Uint8Array.from(await sharp(svg).jpeg({ quality: 88 }).toBuffer());
  const thumb = Uint8Array.from(await sharp(svg).resize(160, 107).jpeg({ quality: 70 }).toBuffer());
  const iptc = I.iim([[2, 5, 'Sunset at sea'], [2, 80, 'Sam Sample'], [2, 25, 'sunset'], [2, 25, 'sailing']]);
  return I.injectJpeg(main, [J.exif(exifBlock(thumb)), J.photoshop({ iptc }), J.xmp(I.xmp({ creatorTool: 'Example Editor 1.0', title: 'Sunset at sea', creator: 'Sam Sample', subject: ['sunset', 'sailing'] }))]);
}

module.exports = { NAME, GPS, sceneSvg, samplePhoto };
