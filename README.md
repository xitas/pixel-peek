# PixelPeek – Image Metadata Viewer

Inspect image metadata (basic properties, encoding, EXIF, camera, GPS, ICC, XMP, IPTC, embedded text) of JPEG, PNG, WebP, GIF, TIFF, HEIC and AVIF images entirely in the browser. Images are never uploaded or stored; only your theme choice is remembered.

## Run

Open `index.html` directly in a modern browser, or serve the folder with any static server:

```
npx serve .        # or
python -m http.server
```

No build step, no backend, no external requests.

## Map and several files

Files with GPS coordinates show an **offline map**: country shapes drawn as SVG, a marker at the location with the direction the camera faced, three zoom levels (buttons, + and − keys, double-click), the country found by checking which shape holds the point, small countries first (or "Near" the one country within 25 km, as the coastline is approximate), and the coordinates to copy as decimal degrees, degrees-minutes-seconds or a `geo:` link. No map tiles are loaded. "Open in OpenStreetMap" is a plain link that sends the coordinates only when you click it.

**Several files** can be chosen, dropped or pasted at once (up to 200 files and 2 GB). They're read one at a time and listed with a thumbnail, the highest privacy level and key details. You can open any file's full results, compare two or more side by side (with an option to show only the differences), remove metadata from all of them into one ZIP (written straight to the file you choose where the browser allows; files that can't be cleaned are listed in `skipped.txt`), and export everything as JSON or a CSV summary. A single file still opens straight into its results.

## Layout and settings

Every results card can be folded from its title, and Expand all, Collapse all and Reset layout are in the results toolbar. The file list and compare have a Columns menu. PixelPeek remembers the theme, the last Remove metadata choice, which cards are open and which columns are shown, in `localStorage` under keys starting with `pixel-peek.`. These are settings only: no image or metadata is ever stored.

## Install and offline use

At https://xitas.github.io/pixel-peek/ PixelPeek keeps its own files with a service worker after the first visit, so it works offline: one file or several, every format, the map, Remove metadata, the ZIP and the exports. The service worker only ever keeps the app's files (listed with a hash of each in `sw.js`, in a cache named `pixel-peek.app-…`). It never sees your images or their metadata: those are read by the page itself and never stored. Opened from disk (`file://`) there is no service worker, and everything still works, just not offline.

- **Install:** use **Install app** in the header where your browser offers it (Chrome, Edge), or the browser's own install option. On iPhone and iPad, tap Share, then Add to Home Screen.
- **Open images with it:** on desktop Chrome and Edge the installed app can open JPEG, PNG, WebP, GIF, TIFF, HEIC, HEIF and AVIF files from your file manager; several at once go to the file list. Its shortcut **Inspect several files** opens it ready for several images. There is no share target, as that would mean the service worker receiving your images.
- **Updates:** when a new version is ready, a bar says "A new version is available." with Reload and Not now. Nothing reloads by itself. Reloading clears the files you have open (they are never kept); your settings stay.
- **Remove the app:** in Chrome or Edge, open the installed app's menu (⋮) and choose Uninstall, or go to `chrome://apps` or `edge://apps`. On iPhone and iPad, press and hold the icon and choose Remove App. On Android, press and hold the icon and choose Uninstall.
- **Clear its cache and settings:** in the browser's site settings for xitas.github.io, use Clear data or Delete data (in Chrome: the padlock icon in the address bar, then Site settings, then Delete data). This removes the kept app files and the remembered theme, cards, columns and Remove metadata choice. Note that all apps on xitas.github.io share that site's storage.

After changing any of the app's files, run `npm run build-sw` and commit `sw.js`: a unit test fails while its file list is out of date. `npm run icons` makes the icons again from `tools/make-icons.js`.

## Privacy

The **What this file reveals** card lists what a file can tell about the person who made it, each marked High, Medium or Info: GPS location, serial numbers, names, dates, camera, software and edit history, comments, embedded thumbnails (and whether they show a different picture, for example before a crop), extra images, data after the end of the image and unrecognized data. It never calls a file safe: these checks look for common metadata only.

**Remove metadata…** (in the results toolbar, or **Clean all…** for several files) opens a dialog: pick a preset or customize the options, see what will be removed, and download. It saves a cleaned copy (`name-clean.ext`) of a JPEG, PNG, WebP or GIF without re-compressing it: only metadata segments and chunks are removed or rewritten, so the image data is copied exactly. The orientation and the color profile are kept unless chosen. IPTC fields are removed one by one, and the rest of the Photoshop data is kept. Files that are damaged or unclear are refused rather than risk a broken file. TIFF, HEIC and AVIF can't be cleaned yet: HEIC and AVIF files say where each part lies, so removing anything means rewriting those offsets.

## Structure

```
index.html                     Markup, Content-Security-Policy, theme script and the script load order
assets/css/style.css           Styles (responsive, light and dark theme)
assets/img/logo.svg            Logo / favicon
assets/data/world.js           Offline world map (Natural Earth), loaded only for files with GPS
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
  geo.js                       PixelPeekGeo       Map projection, country lookup, coordinate formats
  zip.js                       PixelPeekZip       ZIP writer (files stored without compression)
  batch.js                     PixelPeekBatch     Several files: limits, list rows, compare, CSV
  clean/exif.js                PixelPeekCleanExif Removes EXIF tags in place
  clean/xmp.js                 PixelPeekCleanXmp  Removes XMP properties
  clean/iptc.js                PixelPeekCleanIptc Removes IPTC fields, rebuilds Photoshop data
  clean/jpeg.js, png.js,       PixelPeekClean…    One cleaner per format, without re-compressing
    webp.js, gif.js
  settings.js                  PixelPeekSettings  Remembered settings: clean choice, open cards, columns (checked when read)
  clean/clean.js               PixelPeekClean     Remove metadata options, presets, cleanFile() and the "Will remove" preview
  view.js                      PixelPeekView      Validation, card rows, summary and JSON export models
  worker.js                    PixelPeekWorker    Reads, parses and cleans files in a background worker
  render.js                    PixelPeekRender    Cards, rows, copy buttons, toast (DOM)
  pwa.js                       PixelPeekPwa       Installed and offline app: decisions
  map.js                       PixelPeekMap       The offline GPS map (DOM)
  clean-dialog.js              PixelPeekCleanDialog The Remove metadata dialog (DOM)
  batch-ui.js                  PixelPeekBatchUi   File list, compare, clean all, exports (DOM)
  pwa-view.js                  PixelPeekPwaView   Service worker, updates, Install app, opened files (DOM)
  app.js                       –                  Upload, drag and drop, paste, preview, events (DOM)
tests/unit/                    Node unit tests
tests/slow/                    Fuzzing, large files, exiftool comparison
tests/browser/                 Playwright tests (Chromium and Firefox, file:// and server)
tests/browser-slow/            Browser tests with large files (part of npm run test:slow)
tests/helpers/                 Test image builders and the shared test corpus
sw.js                          Service worker: keeps the app's own files for offline use (file list written by tools/build-sw.js)
manifest.webmanifest           App manifest: names, icons, file handlers and the shortcut
assets/icons/                  App icons and favicons, made by tools/make-icons.js
tools/                         Local test server, the golden before/after check, build-world.js (map data), build-sw.js and make-icons.js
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

## Credits

The world map is made with [Natural Earth](https://www.naturalearthdata.com/) data, which is in the public domain: the 1:110m Admin 0 countries, plus the 65 countries the 1:50m set adds (small states such as Singapore, Monaco and Vatican City, and island nations), drawn from the 1:10m set for accuracy. `tools/build-world.js` turns them into `assets/data/world.js` (144.1 KB, 54.9 KB gzipped).

## License

PixelPeek is free for personal and other non-commercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE). Commercial use needs my permission: open a GitHub issue to ask.

## Contributing

Bug reports and ideas are welcome as issues. Pull requests aren't accepted at the moment.
