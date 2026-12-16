/*!
 * PixelPeek – pwa.js
 *
 * The installed and offline app, as plain decisions (pwa-view.js does the rest):
 *   canUseServiceWorker(location, supported)  over https or on this computer only
 *   isIOS(userAgent, platform, maxTouchPoints)  where installing is Share, Add to Home Screen
 *   launchAction(href)                         the manifest shortcut a page was opened with
 *   updateText(hasOpenFiles)                   what the update bar says
 *
 * Pure. Global: PixelPeekPwa (also module.exports in Node).
 */
(function pixelPeekPwa(global) {
  'use strict';

  const UPDATE_TEXT = 'A new version is available.';
  const UPDATE_CLEARS = 'Reloading clears the files you have open.';
  const IOS_TIP = 'Tap Share, then Add to Home Screen.';
  const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

  /**
   * A service worker only over https, or over http on this computer (as the
   * browser allows it); never from file://, where registering would fail.
   */
  function canUseServiceWorker(location, supported) {
    if (!supported || !location) return false;
    if (location.protocol === 'https:') return true;
    return location.protocol === 'http:' && LOCAL_HOSTS.has(location.hostname);
  }

  /** iPhone and iPad, including iPads that call themselves Macs. */
  function isIOS(userAgent = '', platform = '', maxTouchPoints = 0) {
    if (/iPhone|iPad|iPod/.test(userAgent)) return true;
    return platform === 'MacIntel' && maxTouchPoints > 1;
  }

  /** "batch" for the manifest's "Inspect several files" shortcut (?action=batch), else null. */
  function launchAction(href) {
    try {
      return new URL(href).searchParams.get('action') === 'batch' ? 'batch' : null;
    } catch (err) {
      return null;
    }
  }

  /** The update bar's text: nothing about the files is kept across a reload, so it says so. */
  const updateText = (hasOpenFiles) => (hasOpenFiles ? `${UPDATE_TEXT} ${UPDATE_CLEARS}` : UPDATE_TEXT);

  const api = { UPDATE_TEXT, UPDATE_CLEARS, IOS_TIP, canUseServiceWorker, isIOS, launchAction, updateText };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekPwa})` });

  global.PixelPeekPwa = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
