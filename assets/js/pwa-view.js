/*!
 * PixelPeek – pwa-view.js
 *
 * Offline use, updates and installing.
 * - Registers the service worker (sw.js) over https or on localhost. Opened
 *   from disk (file://) it does nothing, quietly, and the page works as
 *   before, just without offline use.
 * - When a new version is ready, says so with Reload and Not now. Nothing
 *   reloads by itself. Files are never kept, so the bar says plainly that
 *   reloading clears the files that are open; settings stay, as they are
 *   stored already.
 * - Install app, where the browser offers installing (hidden once
 *   installed); on iPhone and iPad it says how (Share, Add to Home Screen).
 * - The installed app's shortcut (?action=batch) and files opened with it
 *   (launchQueue), which go through the same checks as an upload.
 *
 * DOM. Global: PixelPeekPwaView. app.js calls init() with its hooks.
 */
(function (global) {
  'use strict';

  const Pwa = global.PixelPeekPwa;
  const $ = (sel) => document.querySelector(sel);
  let els = null;
  let hooks = {};
  let waitingWorker = null;
  let reloading = false;
  let lastFocus = null; // where the user was before reaching the update bar

  // Reading navigator.serviceWorker can throw where storage is blocked (Firefox), so only `in` here.
  const supported = () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  const say = (text) => hooks.announce && hooks.announce(text);

  /* ------------------------------------------------------------------ *
   * Install app
   * ------------------------------------------------------------------ */
  let installPrompt = null;
  const overHttp = () => /^https?:$/.test(location.protocol);
  const isInstalled = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  const isIOS = () => Pwa.isIOS(navigator.userAgent, navigator.platform, navigator.maxTouchPoints);

  function syncInstall() {
    const wasShown = !els.install.hidden;
    els.install.hidden = !overHttp() || isInstalled() || !(installPrompt || isIOS());
    // Focus doesn't vanish with the button.
    if (wasShown && els.install.hidden && document.activeElement === document.body) {
      const theme = document.querySelector('#theme-switch input:checked');
      if (theme) theme.focus();
    }
  }

  function note(text) {
    els.installNote.textContent = text;
    els.installNote.hidden = !text;
  }

  async function installApp() {
    if (installPrompt) {
      const prompt = installPrompt;
      installPrompt = null; // each offer can be used once
      try {
        prompt.prompt();
        await prompt.userChoice;
      } catch (err) {
        /* closed */
      }
      syncInstall();
      return;
    }
    if (isIOS()) {
      note(Pwa.IOS_TIP);
      say(Pwa.IOS_TIP);
    }
  }

  function initInstall() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault(); // the page's own button instead of the browser's banner
      installPrompt = e;
      syncInstall();
    });
    window.addEventListener('appinstalled', () => {
      installPrompt = null;
      syncInstall();
      note('PixelPeek is installed.');
      say('PixelPeek is installed.');
    });
    els.install.addEventListener('click', installApp);
    syncInstall();
  }

  /* ------------------------------------------------------------------ *
   * The shortcut, and files opened with the installed app
   * ------------------------------------------------------------------ */
  let startupHref = null; // the shortcut this page was opened with, already applied

  function startupAction() {
    if (Pwa.launchAction(location.href) !== 'batch') return;
    startupHref = location.href;
    // Drop ?action= from the address, so a reload opens the plain page.
    try {
      history.replaceState(history.state, '', location.pathname + location.hash);
    } catch (err) {
      /* not allowed here */
    }
    hooks.prepareBatch();
  }

  function initLaunchQueue() {
    const queue = window.launchQueue;
    if (!queue || typeof queue.setConsumer !== 'function') return;
    queue.setConsumer(async (params) => {
      if (!params) return;
      if (params.files && params.files.length) {
        const files = [];
        for (const handle of params.files) {
          try {
            files.push(await handle.getFile());
          } catch (err) {
            /* a file that can't be read is left out */
          }
        }
        if (files.length) hooks.openFiles(files);
        else say("That file couldn't be opened.");
        return;
      }
      // The shortcut, used while the app is open (launch_handler: focus-existing).
      // The launch that opened this page was handled already.
      if (params.targetURL && params.targetURL === startupHref) {
        startupHref = null;
        return;
      }
      startupHref = null;
      if (Pwa.launchAction(params.targetURL) === 'batch') hooks.prepareBatch();
    });
  }

  /* ------------------------------------------------------------------ *
   * A new version is ready
   * ------------------------------------------------------------------ */
  function showUpdate(worker) {
    waitingWorker = worker;
    els.bar.hidden = false;
    // Set after showing, so screen readers announce it.
    els.text.textContent = Pwa.updateText(hooks.hasOpenFiles());
  }

  function hideUpdate() {
    els.bar.hidden = true;
    els.text.textContent = '';
    if (lastFocus && lastFocus.isConnected) lastFocus.focus();
  }

  function reloadForUpdate() {
    els.reload.disabled = true;
    if (!waitingWorker) {
      location.reload();
      return;
    }
    reloading = true;
    // The new version takes over; controllerchange then reloads the page.
    waitingWorker.postMessage({ type: 'skip-waiting' });
  }

  function registerWorker() {
    if (!Pwa.canUseServiceWorker(location, supported())) return;
    let sw;
    try {
      sw = navigator.serviceWorker;
    } catch (err) {
      return;
    }
    // Relative, so on GitHub Pages it is /pixel-peek/sw.js with the scope /pixel-peek/.
    sw.register('sw.js', { scope: './' }).then((reg) => {
      // A new version waits; it's offered only when this page already runs on an older one.
      const offer = (w) => {
        if (w && sw.controller) showUpdate(w);
      };
      offer(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (w) w.addEventListener('statechange', () => {
          if (w.state === 'installed') offer(w);
        });
      });
      // Look for a new version now and then, and when the page comes back into view.
      const check = () => reg.update().catch(() => {});
      setInterval(check, 60 * 60 * 1000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
    }).catch(() => {
      /* no offline use; everything else works */
    });
    sw.addEventListener('controllerchange', () => {
      if (reloading) location.reload();
    });
  }

  /**
   * @param {object} options
   * @param {(files: File[]) => void} options.openFiles  as if uploaded
   * @param {() => void} options.prepareBatch  the start page, ready for several files
   * @param {() => boolean} options.hasOpenFiles  whether a reload would clear something
   * @param {(text: string) => void} options.announce
   */
  function init(options) {
    hooks = options;
    els = {
      bar: $('#update-bar'),
      text: $('#update-text'),
      reload: $('#update-reload'),
      later: $('#update-later'),
      install: $('#install-btn'),
      installNote: $('#install-note'),
    };
    document.addEventListener('focusin', (e) => {
      if (!els.bar.contains(e.target)) lastFocus = e.target;
    });
    els.reload.addEventListener('click', reloadForUpdate);
    els.later.addEventListener('click', hideUpdate);
    startupAction();
    initInstall();
    initLaunchQueue();
    registerWorker();
  }

  global.PixelPeekPwaView = { init };
})(typeof window !== 'undefined' ? window : globalThis);
