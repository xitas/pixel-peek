<p align="center">
  <img src="assets/icons/icon-192.png" width="96" height="96" alt="">
</p>

<h1 align="center">PixelPeek</h1>

<p align="center">See what your photos reveal – GPS location, camera, dates, names, hidden thumbnails – and remove it, entirely in your browser.</p>

<p align="center"><strong>PixelPeek is now also the Inspect tool in <a href="https://xitas.github.io/pixelstudio/#inspect">PixelStudio</a></strong>, beside Convert, Compress and Resize &amp; Crop. PixelPeek stays online and keeps working; new features come to PixelStudio, and PixelPeek gets only important fixes.</p>

<p align="center">
  <a href="https://xitas.github.io/pixel-peek/"><strong>Try it live</strong></a>
</p>

<p align="center">
  <a href="https://github.com/xitas/pixel-peek/actions/workflows/test.yml"><img src="https://github.com/xitas/pixel-peek/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-555" alt="License: PolyForm Noncommercial 1.0.0"></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/hero-dark.png">
  <img src="media/hero-light.png" alt="PixelPeek showing what a sample photo reveals: its GPS location, a camera serial number and the owner's name marked High, then the capture date, camera and editing software marked Medium.">
</picture>

<p align="center">
  <img src="media/demo.gif" width="800" alt="Dropping a sample photo onto PixelPeek, its privacy report, the offline map, the Remove metadata dialog, the download, and the cleaned file's report: no personal details found.">
</p>

The pictures use a made-up sample photo with made-up metadata: a fake camera, a fake owner and a GPS point in the open Atlantic.

## Features

**What it reads**
- Basic properties, encoding and color details, EXIF (with every raw tag), GPS, XMP, IPTC, ICC color profiles and embedded text.
- JPEG, PNG (and APNG), WebP, GIF, TIFF, HEIC, HEIF and AVIF; see [Supported formats](#supported-formats).

**The privacy report**
- "What this file reveals": each finding marked High, Medium or Info, by an icon and a word, with a one-line explanation.
- High: GPS location, place names, serial numbers, owner and author names, a thumbnail showing a different picture. Medium: dates, camera, software and edit history, comments, extra images, data after the end. Info: color profile, dimensions, encoding.
- It never calls a file safe: the checks look for common metadata only.

**Hidden data**
- Embedded thumbnails (EXIF, Photoshop, XMP, HEIF), shown and compared with the image, so a thumbnail made before a crop is caught.
- Extra images (multi-picture JPEGs, depth maps, gain maps), data after the end of the image (named by its first bytes, never opened) and unrecognized segments.

**Remove metadata**
- A dialog with presets (location only, personal details, everything) or your own choice, and a live preview of what will be removed.
- The image is never re-compressed: metadata is removed or rewritten and the image data copied byte for byte, checked against a real decoder in the tests.
- IPTC fields are removed one by one; the orientation and color profile are kept unless chosen. Damaged or unclear files are refused instead of risking a broken file.

**The map**
- An offline map of GPS locations, drawn from bundled data (no tiles, no requests), with three zoom levels and the direction the camera faced.
- The country, found offline ("Near …" just off a coast, "Not inside a country shape" when it can't say); coordinates to copy; an OpenStreetMap link that sends them only when you click it.

**Several files**
- Up to 200 files or 2 GB, by picker, drop or paste, listed with a thumbnail, the highest privacy level and key details.
- Compare files side by side, with differences marked; clean them all into one ZIP; export JSON or a CSV summary.

**Offline and install**
- Works offline after the first visit, and can be installed; the installed app opens images from your file manager (desktop Chrome and Edge).

**Themes and layout**
- System, Light and Dark themes, all monochrome: the only color comes from your image.
- Foldable cards, Expand all and Collapse all, and a Columns menu; your layout is remembered.

## Supported formats

| Format | What's read | Can be cleaned |
| ------ | ----------- | -------------- |
| JPEG | Frame (size, subsampling), estimated quality, JFIF, EXIF, XMP and extended XMP, ICC, multi-picture images, Photoshop data (IPTC, thumbnail), comments | Yes |
| PNG, APNG | Header, palette, transparency, color chunks, iCCP, tIME, animation, eXIf, text chunks (with XMP and raw EXIF, XMP and IPTC profiles) | Yes |
| WebP | VP8, VP8L and VP8X headers, alpha, animation, ICC, EXIF, XMP | Yes |
| GIF | Screen and frames, delays, loop count, comments, XMP | Yes |
| TIFF | Tags, EXIF and GPS directories, ICC, XMP, IPTC, page count | Not yet |
| HEIC, HEIF | Brands, items and their data, size, color, rotation and mirroring, bit depth, grids, thumbnails, depth maps and other auxiliary images, Exif and XMP items | Not yet |
| AVIF | As HEIF | Not yet |

## Privacy

- **Everything runs in your browser.** Files are read in memory, in a background worker built from the page's own scripts. Nothing is uploaded.
- **The page can't send anything.** Its Content-Security-Policy (`connect-src 'none'`, with no forms, frames or objects) blocks every network request from the page.
- **Only settings are stored**, under keys starting with `pixel-peek.`: the theme, the last Remove metadata choice, which cards are open and which columns are shown. Never an image or its metadata.
- **The service worker only keeps the app's own files** (listed with their hashes in `sw.js`). It never sees your images.

## Limitations

- **Maker notes** (camera makers' own data) are detected but not decoded.
- **Cleaning TIFF, HEIC and AVIF** isn't supported yet: in these formats the data's positions are recorded throughout the file, so removing anything means rewriting them. PixelPeek says so instead of trying.
- **The map is coarse.** Country shapes are Natural Earth's 1:110m, with 1:10m shapes only for small countries, so coastlines and borders can be kilometres off; points near them get "Near …" or "Not inside a country shape" instead of a guess.
- **HEIC previews** need Safari; other browsers still read the metadata.
- **Hidden data checks** look for common places; data hidden in other ways (for example inside the pixels) isn't found.
- **Opened from disk in Chrome**, the page may sometimes forget its settings (theme, open cards, columns, Remove metadata choice) after a reload; over the web it keeps them.

## Keyboard shortcuts

| Keys | Where | What it does |
| ---- | ----- | ------------ |
| <kbd>Ctrl</kbd> + <kbd>V</kbd> (<kbd>⌘</kbd> + <kbd>V</kbd>) | Anywhere | Paste one or more images |
| <kbd>Enter</kbd> or <kbd>Space</kbd> | A card's title | Fold or unfold the card |
| <kbd>+</kbd> / <kbd>-</kbd> | The focused map | Zoom in / out |
| <kbd>0</kbd> or <kbd>Home</kbd> | The focused map | Back to the whole world |
| <kbd>Esc</kbd> | While reading or cleaning | Cancel |
| <kbd>Esc</kbd> | Remove metadata dialog, Columns menu | Close |
| <kbd>Tab</kbd> / <kbd>Shift</kbd> + <kbd>Tab</kbd> | Remove metadata dialog | Move between its controls (focus stays inside) |
| <kbd>←</kbd> <kbd>→</kbd> / <kbd>↑</kbd> <kbd>↓</kbd> | Theme switch, presets | Choose |

## Browser support

Current versions of Chrome, Edge, Firefox and Safari. The tests run in Chromium and Firefox, from `file://` and over http.

- Opening images with the installed app, and saving a batch ZIP straight to a file, need desktop Chrome or Edge; elsewhere the ZIP is downloaded.
- Previews of HEIC images need Safari; AVIF previews work in current browsers.
- Opened from disk (`file://`) everything works except offline use and installing.

## Install and offline use

At https://xitas.github.io/pixel-peek/ PixelPeek keeps its own files with a service worker after the first visit, so it works offline: one file or several, every format, the map, Remove metadata, the ZIP and the exports. The service worker only ever keeps the app's files (listed with a hash of each in `sw.js`, in a cache named `pixel-peek.app-…`). It never sees your images or their metadata: those are read by the page itself and never stored. Opened from disk (`file://`) there is no service worker, and everything still works, just not offline.

- **Install:** use **Install app** in the header where your browser offers it (Chrome, Edge), or the browser's own install option. On iPhone and iPad, tap Share, then Add to Home Screen.
- **Open images with it:** on desktop Chrome and Edge the installed app can open JPEG, PNG, WebP, GIF, TIFF, HEIC, HEIF and AVIF files from your file manager; several at once go to the file list. Its shortcut **Inspect several files** opens it ready for several images. There is no share target, as that would mean the service worker receiving your images.
- **Updates:** when a new version is ready, a bar says "A new version is available." with Reload and Not now. Nothing reloads by itself. Reloading clears the files you have open (they are never kept); your settings stay.
- **Remove the app:** in Chrome or Edge, open the installed app's menu (⋮) and choose Uninstall, or go to `chrome://apps` or `edge://apps`. On iPhone and iPad, press and hold the icon and choose Remove App. On Android, press and hold the icon and choose Uninstall.
- **Clear its cache and settings:** in the browser's site settings for xitas.github.io, use Clear data or Delete data (in Chrome: the padlock icon in the address bar, then Site settings, then Delete data). This removes the kept app files and the remembered theme, cards, columns and Remove metadata choice. Note that all apps on xitas.github.io share that site's storage.

## Development

No build step and no runtime dependencies: open `index.html` directly, or serve the folder (`node tools/serve.js` serves it at http://127.0.0.1:4173/pixel-peek/, as on GitHub Pages). Development dependencies are for tests and tools only.

```
npm install
npx playwright install chromium firefox
```

| Script | What it does |
| ------ | ------------ |
| `npm test` | Unit tests (Node) |
| `npm run test:slow` | Fuzzing, large files (also in browsers), the exiftool comparison (when exiftool is installed) |
| `npm run test:browser` | Browser tests: Chromium and Firefox, from `file://` and a local server |
| `npm run test:browser:chromium` | The browser tests in Chromium only |
| `npm run golden:record` / `golden:compare` | Record, then compare, the JSON output, messages and screenshots before and after a change (kept in `scratch/golden/`) |
| `npm run build-sw` | Write the service worker's file list and hashes into `sw.js` |
| `npm run icons` | Make the app icons and favicons |
| `npm run og-image` | Make the link preview picture (`og-image.png`) |
| `npm run readme-media` | Make the README's pictures and the repository's social preview (`media/`) |

Test images are generated at test time; no image files are committed for the tests.

**Time limits:** `npm test` under 15 seconds, the full browser suite under 3 minutes on Windows, `npm run test:slow` under 5 minutes, and each CI job under 5 minutes.

**After changing any of the app's files, run `npm run build-sw` and commit `sw.js`.** A unit test fails while its file list is out of date, so a change can't be published without a new cache version.

The map data is made by `node tools/build-world.js` from Natural Earth's GeoJSON files (see the script for the three it takes).

## Credits

- The world map is made with [Natural Earth](https://www.naturalearthdata.com/) data, which is in the public domain: the 1:110m Admin 0 countries, plus the 65 countries the 1:50m set adds (small states such as Singapore, Monaco and Vatican City, and island nations), drawn from the 1:10m set for accuracy. `tools/build-world.js` turns them into `assets/data/world.js` (144.1 KB, 54.9 KB gzipped).
- The sample photo in the pictures is drawn by `tools/sample-image.js`; its metadata is made up.

## Project structure

```
index.html                     Markup, Content-Security-Policy, theme script and the script load order
assets/css/style.css           Styles (responsive, light and dark theme)
assets/img/logo.svg            Logo in the header
assets/data/world.js           Offline world map (Natural Earth), loaded only for files with GPS
assets/js/                     Plain scripts, loaded in this order; each defines one global
  bytes.js                     PixelPeekBytes     Byte, text and number helpers, size-capped inflate
  tiff.js                      PixelPeekTiff      TIFF/IFD reader with entry, array and page limits
  exif.js                      PixelPeekExif      EXIF and GPS tags, enums, formatting, interpretation
  icc.js                       PixelPeekIcc       ICC color profile header and description
  xmp.js                       PixelPeekXmp       Selected XMP fields and the XMP GPS position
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
og-image.png, robots.txt,      Link preview picture and search files (not kept by the service worker)
  sitemap.xml
media/                         The README's pictures and the social preview (not kept by the service worker)
tools/                         Local test server, the golden before/after check, build-world.js (map data), build-sw.js,
                               make-icons.js, make-og-image.js, make-readme-media.js and sample-image.js (the made-up sample photo)
```

Everything up to `worker.js` is pure (no DOM) and also runs in Node.

Files are read and parsed in a Web Worker, so the page never freezes. A page opened from disk can't load a worker script, so the worker is built from the source of the scripts already loaded, through a Blob URL; this needs no change to the Content-Security-Policy. Where no worker can start, the page does the same work itself in small slices.

## Contributing

Bug reports and ideas are welcome as issues. Pull requests aren't accepted at the moment.

## License

PixelPeek is free for personal and other non-commercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE). Commercial use needs my permission: open a GitHub issue to ask.
