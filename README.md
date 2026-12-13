# PixelPeek – Image Metadata Viewer

Inspect image metadata (basic properties, encoding, EXIF, camera, GPS, ICC, XMP, embedded text) entirely in the browser. Images are never uploaded or stored; only your theme choice is remembered.

## Run

Open `index.html` directly in a modern browser, or serve the folder with any static server:

```
npx serve .        # or
python -m http.server
```

No build step, no backend, no external requests.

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
  formats/jpeg.js              PixelPeekJpeg      JPEG markers, quality, JFIF, EXIF, XMP, ICC, comments
  formats/png.js               PixelPeekPng       PNG chunks, text chunks, APNG
  formats/gif.js               PixelPeekGif       GIF blocks, frames, loop, comments, XMP
  formats/webp.js              PixelPeekWebp      WebP chunks, VP8/VP8L/VP8X, animation
  formats/tiff-file.js         PixelPeekTiffFile  TIFF image properties
  metadata.js                  PixelPeekMetadata  Format detection and analyze()
  reader.js                    PixelPeekReader    Reads only the parts of a file the parsers need
  pixels.js                    PixelPeekPixels    Opaque, gray and average color checks
  view.js                      PixelPeekView      Validation, card rows, summary and JSON export models
  worker.js                    PixelPeekWorker    Reads and parses files in a background worker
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
| JPEG | SOF header (size, precision, components, subsampling), DQT (estimated quality), JFIF, APP1 EXIF + XMP, APP2 ICC, COM comments |
| PNG  | IHDR, PLTE, tRNS, pHYs, gAMA, sRGB, iCCP, tIME, acTL (APNG), eXIf, tEXt / zTXt / iTXt (incl. XMP) |
| GIF  | Logical screen, color tables, frames, delays, loop count, comments, XMP |
| WebP | VP8 / VP8L / VP8X headers, ALPH, ANIM/ANMF, ICCP, EXIF, XMP |
| TIFF | IFD0 tags, EXIF and GPS sub-IFDs, ICC, XMP, page count |

Maker notes, IPTC and HEIC/AVIF aren't decoded. When they're present, PixelPeek says so instead of guessing. A page-level Content-Security-Policy (`connect-src 'none'`) prevents any network transmission.

## License

PixelPeek is free for personal and other non-commercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE). Commercial use needs my permission: open a GitHub issue to ask.

## Contributing

Bug reports and ideas are welcome as issues. Pull requests aren't accepted at the moment.
