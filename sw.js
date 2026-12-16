/*
 * PixelPeek – service worker: keeps the app's own files so it works offline.
 * Registered by pwa-view.js over https or on localhost only; opened from disk
 * (file://) there is none.
 *
 * It never sees users' images or metadata: files are read by the page and
 * its worker, which is built from the page's scripts through a Blob URL that
 * no service worker sees. Only the files listed below are ever cached, all
 * of them when this version installs, and nothing else is ever kept.
 *
 * The list, with a hash of each file's contents, is written by
 * tools/build-sw.js (npm run build-sw); a unit test fails if a file changed
 * without it.
 *
 * - The files are kept in a cache named after the version, and every cache
 *   name starts with "pixel-peek." (all of my apps share one origin). Other
 *   pixel-peek. caches are deleted when a new version activates.
 * - A new version waits until the user clicks Reload in the page (the
 *   "skip-waiting" message): nothing reloads by itself.
 */
'use strict';

// <files> written by tools/build-sw.js; do not edit by hand
var VERSION = "3de63cd699c8";
var FILES = {
  "index.html": "d6443ef7435912c8",
  "manifest.webmanifest": "cd3a6d4f8b4b0a47",
  "assets/css/style.css": "9acac99ac65fb691",
  "assets/js/app.js": "b87b38bbdcd0dbfd",
  "assets/js/batch-ui.js": "64245677ae9b20ec",
  "assets/js/batch.js": "5b42a27fe9ef4615",
  "assets/js/bytes.js": "73159d52924e35c0",
  "assets/js/clean-dialog.js": "abb19c59c95ef974",
  "assets/js/clean/clean.js": "10c0fe722ceafe28",
  "assets/js/clean/exif.js": "ebc3649938248f34",
  "assets/js/clean/gif.js": "1e4015023dfe07ba",
  "assets/js/clean/iptc.js": "c324d1eb46667983",
  "assets/js/clean/jpeg.js": "d5feac0e4c4f9607",
  "assets/js/clean/png.js": "d10bc76b94147a08",
  "assets/js/clean/webp.js": "e638e5f4e907af98",
  "assets/js/clean/xmp.js": "1c6dcf767e9e2af3",
  "assets/js/exif.js": "626ed2c27a557d43",
  "assets/js/formats/gif.js": "eae40821f0b834e1",
  "assets/js/formats/heif.js": "8bfce2bf4f7f1641",
  "assets/js/formats/jpeg.js": "64d8dedf56d6cd46",
  "assets/js/formats/png.js": "9700b2663c5feccb",
  "assets/js/formats/tiff-file.js": "997d6e9d7040ff9a",
  "assets/js/formats/webp.js": "ce861a86eb5be5a3",
  "assets/js/geo.js": "106d463167a3fc51",
  "assets/js/hidden.js": "2f1543be206017a4",
  "assets/js/icc.js": "9829b891453c742a",
  "assets/js/iptc.js": "f1763a6835e64e0b",
  "assets/js/isobmff.js": "a91f714eaf906be5",
  "assets/js/map.js": "2103a19c636bb3f2",
  "assets/js/metadata.js": "2f1861f412d691c6",
  "assets/js/pixels.js": "1bc6d1a2064d62c9",
  "assets/js/privacy.js": "974487dd287ed4ec",
  "assets/js/pwa-view.js": "4fb291307766759d",
  "assets/js/pwa.js": "1002ebad768ec8a5",
  "assets/js/reader.js": "b2f984a693c3e38c",
  "assets/js/render.js": "3a4a5dff576a42ef",
  "assets/js/settings.js": "988e9a36275850b6",
  "assets/js/tiff.js": "7847b3c6ae35c07f",
  "assets/js/view.js": "a9feb88b7b036c01",
  "assets/js/worker.js": "3416529f0863d4fc",
  "assets/js/xmp.js": "aa6056cc8d879694",
  "assets/js/zip.js": "46e735984310bdd0",
  "assets/data/world.js": "cef0b323e56a41ca",
  "assets/img/logo.svg": "54b271ecc28e91b9",
  "assets/icons/apple-touch-icon.png": "39da9ec60da81462",
  "assets/icons/favicon.ico": "cf32e4843bada544",
  "assets/icons/favicon.svg": "9694203343f91f6e",
  "assets/icons/icon-192.png": "05c73ae8bfec77ed",
  "assets/icons/icon-512.png": "05f9f7926196927b",
  "assets/icons/maskable-192.png": "6ea331ab1f48b2fa",
  "assets/icons/maskable-512.png": "1a366333f6afb67a"
};
// </files>

var PREFIX = 'pixel-peek.';
var CACHE = PREFIX + 'app-' + VERSION;
var SCOPE = self.registration.scope; // https://xitas.github.io/pixel-peek/
var INDEX = SCOPE + 'index.html';

self.addEventListener('install', function (event) {
  // Each file is fetched fresh (the hash in the query gets past HTTP caches)
  // and kept under its plain address.
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    return Promise.all(Object.keys(FILES).map(function (file) {
      return fetch(new Request(SCOPE + file + '?v=' + FILES[file], { cache: 'no-cache' })).then(function (response) {
        if (!response.ok) throw new Error('Could not fetch ' + file);
        return cache.put(SCOPE + file, response);
      });
    }));
  }));
});

self.addEventListener('activate', function (event) {
  // Only this app's caches from other versions go.
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) {
      return k.indexOf(PREFIX) === 0 && k !== CACHE;
    }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('message', function (event) {
  // The page asks the waiting version to take over, after the user clicked Reload.
  if (event.data && event.data.type === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin || url.href.indexOf(SCOPE) !== 0) return;
  var file = decodeURIComponent(url.pathname.slice(new URL(SCOPE).pathname.length));

  // The page itself, with any query (the manifest's shortcut): the kept index.html.
  if (req.mode === 'navigate' && (file === '' || file === 'index.html')) {
    event.respondWith(caches.match(INDEX, { cacheName: CACHE }).then(function (kept) {
      return kept || fetch(req);
    }));
    return;
  }
  if (Object.prototype.hasOwnProperty.call(FILES, file)) {
    event.respondWith(caches.match(SCOPE + file, { cacheName: CACHE }).then(function (kept) {
      return kept || fetch(req);
    }));
  }
  // Anything else goes to the network as usual, and is never kept.
});
