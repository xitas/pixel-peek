# PixelPeek – Image Metadata Viewer

Inspect image metadata (basic properties, encoding, EXIF, camera, GPS, ICC, XMP, IPTC, embedded text) of JPEG, PNG, WebP, GIF, TIFF, HEIC and AVIF images entirely in the browser. Images are never uploaded or stored; only your theme choice is remembered.

## Run

Open `index.html` directly in a modern browser, or serve the folder with any static server:

```
npx serve .        # or
python -m http.server
```

No build step, no backend, no external requests.

## Privacy

The **What this file reveals** card lists what a file can tell about the person who made it, each marked High, Medium or Info: GPS location, serial numbers, names, dates, camera, software and edit history, comments, embedded thumbnails (and whether they show a different picture, for example before a crop), extra images, data after the end of the image and unrecognized data. It never calls a file safe: these checks look for common metadata only.

**Remove metadata** saves a cleaned copy (`name-clean.ext`) of a JPEG, PNG, WebP or GIF without re-compressing it: only metadata segments and chunks are removed or rewritten, so the image data is copied exactly. The orientation and the color profile are kept unless chosen. IPTC fields are removed one by one, and the rest of the Photoshop data is kept. Files that are damaged or unclear are refused rather than risk a broken file. TIFF, HEIC and AVIF can't be cleaned yet: HEIC and AVIF files say where each part lies, so removing anything means rewriting those offsets.

## Structure

```
index.html                     Markup, Content-Security-Policy, theme script and the script load order
assets/css/style.css           Styles (responsive, light and dark theme)
assets/img/logo.svg            Logo / favicon
assets/js/                     Plain scripts, loaded in this order; each defines one global
  bytes.js                     PixelPeekBytes     Byte, text and number helpers, size-capped inflate
  tiff.js                      PixelPeekTiff      TIFF/IFD reader with entry, array and page limits
  exif.js                      PixelPeekExif      EXIF and GPS tags, enums, formatting, interpretation
  icc.js                       PixelPeekIcc       ICC color profile header and description
  xmp.js                       PixelPeekXmp       Selected XMP fields
  iptc.js                      PixelPeekIptc      IPTC fields and the Photoshop resources that carry them
  isobmff.js                   PixelPeekIsobmff   HEIF boxes and items, with depth, count and size limits
  formats/jpeg.js              PixelPeekJpeg      JPEG markers, quality, JFIF, EXIF, XMP, ICC, comments
  formats/png.js               PixelPeekPng       PNG chunks, text chunks, APNG
  formats/gif.js               PixelPeekGif       GIF blocks, frames, loop, comments, XMP
  formats/webp.js              PixelPeekWebp      WebP chunks, VP8/VP8L/VP8X, animation
  formats/tiff-file.js         PixelPeekTiffFile  TIFF image properties
  formats/heif.js              PixelPeekHeif      HEIC and AVIF: items, properties, grids, thumbnails, auxiliary images
  metadata.js                  PixelPeekMetadata  Format detection and analyze()
  reader.js                    PixelPeekReader    Reads only the parts of a file the parsers need
  pixels.js                    PixelPeekPixels    Opaque, gray and average color checks; thumbnail comparison
  hidden.js                    PixelPeekHidden    Data after the end of the image, unknown segments and chunks
  privacy.js                   PixelPeekPrivacy   What a file reveals: High, Medium and Info findings
  clean/exif.js                PixelPeekCleanExif Removes EXIF tags in place
  clean/xmp.js                 PixelPeekCleanXmp  Removes XMP properties
  clean/iptc.js                PixelPeekCleanIptc Removes IPTC fields, rebuilds Photoshop data
  clean/jpeg.js, png.js,       PixelPeekClean…    One cleaner per format, without re-compressing
    webp.js, gif.js
  clean/clean.js               PixelPeekClean     Remove metadata options, presets and cleanFile()
  view.js                      PixelPeekView      Validation, card rows, summary and JSON export models
  worker.js                    PixelPeekWorker    Reads, parses and cleans files in a background worker
  render.js                    PixelPeekRender    Cards, rows, copy buttons, toast (DOM)
  app.js                       –                  Upload, drag and drop, paste, preview, events (DOM)
tests/unit/                    Node unit tests
tests/slow/                    Fuzzing, large files, exiftool comparison
tests/browser/                 Playwright tests (Chromium and Firefox, file:// and server)
tests/browser-slow/            Browser tests with large files (part of npm run test:slow)
tests/helpers/                 Test image builders and the shared test corpus
tools/                         Local test server and the golden before/after check
```

Everything up to `worker.js` is pure (no DOM) and also runs in Node.

Files are read and parsed in a Web Worker, so the page never freezes. A page opened from disk can't load a worker script, so the worker is built from the source of the scripts already loaded, through a Blob URL; this needs no change to the Content-Security-Policy. Where no worker can start, the page does the same work itself in small slices.

## Tests

Test images are generated at test time; no image files are committed.

```
npm install
npx playwright install chromium firefox

npm test                 # unit tests (Node)
npm run test:slow        # fuzzing, large files (also in browsers), exiftool comparison (if installed)
npm run test:browser     # Chromium and Firefox, from file:// and a local server
```

## What is read

| Format | Source of data |
| ------ | -------------- |
| JPEG | SOF header (size, precision, components, subsampling), DQT (estimated quality), JFIF, APP1 EXIF + XMP, APP2 ICC and MPF, APP13 Photoshop data (IPTC, thumbnail), COM comments |
| PNG  | IHDR, PLTE, tRNS, pHYs, gAMA, sRGB, iCCP, tIME, acTL (APNG), eXIf, tEXt / zTXt / iTXt (incl. XMP and raw EXIF, XMP and IPTC profiles) |
| GIF  | Logical screen, color tables, frames, delays, loop count, comments, XMP |
| WebP | VP8 / VP8L / VP8X headers, ALPH, ANIM/ANMF, ICCP, EXIF, XMP |
| TIFF | IFD0 tags, EXIF and GPS sub-IFDs, ICC, XMP, IPTC (tags 33723 and 34377), page count |
| HEIC, HEIF, AVIF | ftyp brands, primary item, items and their data (every iloc construction method), ispe, colr (nclx, ICC), irot, imir, pixi, hvcC / av1C, grids, thumbnails, depth maps and other auxiliary images, Exif and XMP items |

IPTC text is UTF-8 when its character set field says so, and Latin-1 otherwise. Maker notes aren't decoded; when they're present, PixelPeek says so instead of guessing. Most browsers can't show HEIC images (Safari can); their metadata is read all the same. A page-level Content-Security-Policy (`connect-src 'none'`) prevents any network transmission.

## License

PixelPeek is free for personal and other non-commercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE). Commercial use needs my permission: open a GitHub issue to ask.

## Contributing

Bug reports and ideas are welcome as issues. Pull requests aren't accepted at the moment.
