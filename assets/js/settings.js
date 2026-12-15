/*!
 * PixelPeek – settings.js
 *
 * The page's remembered settings, in localStorage. Only settings are kept,
 * never file data, and only under these keys (all apps on this origin share it):
 *   pixel-peek.clean-options  the Remove metadata preset, or custom options
 *   pixel-peek.cards          the result cards left open
 *   pixel-peek.columns        the columns shown in the file list and compare
 * (the theme, pixel-peek.theme, is kept by the inline script in index.html).
 * Stored values are checked when read: anything damaged, unknown or from an
 * older version is ignored in favour of the defaults. Storage that is blocked
 * or full is ignored too: the page works without it.
 *
 * Pure (takes the storage object). Global: PixelPeekSettings (also module.exports in Node).
 */
(function pixelPeekSettings(global) {
  'use strict';

  const KEYS = {
    clean: 'pixel-peek.clean-options',
    cards: 'pixel-peek.cards',
    columns: 'pixel-peek.columns',
    theme: 'pixel-peek.theme',
  };
  const MAX_STORED = 4096; // characters: far more than any of these needs

  const PRESETS = ['location', 'personal', 'everything'];
  const CLEAN_DEFAULT = { preset: 'personal' };

  /** The result cards, in page order, and which are open for first-time visitors. */
  const CARDS = ['privacy', 'summary', 'basic', 'encoding', 'exif', 'camera', 'gps', 'iptc', 'xmp', 'text', 'hidden'];
  const CARDS_OPEN = ['privacy', 'summary', 'basic', 'gps'];

  /** The optional columns of the file list and compare; the file name is always shown. */
  const COLUMNS = ['thumbnail', 'format', 'size', 'privacy', 'date', 'camera', 'location'];
  const COLUMN_LABELS = { thumbnail: 'Thumbnail', format: 'Format', size: 'Size', privacy: 'Privacy level', date: 'Date taken', camera: 'Camera', location: 'Location' };

  /** A stored JSON value, or undefined when missing, unreadable, too long or blocked. */
  function read(storage, key) {
    try {
      const text = storage && storage.getItem(key);
      if (typeof text !== 'string' || text.length > MAX_STORED) return undefined;
      return JSON.parse(text);
    } catch (err) {
      return undefined;
    }
  }

  /** Store a value; false when storage is blocked or full. */
  function write(storage, key, value) {
    try {
      if (!storage) return false;
      storage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      return false;
    }
  }

  function remove(storage, key) {
    try {
      if (storage) storage.removeItem(key);
    } catch (err) {
      /* blocked: nothing was stored either */
    }
  }

  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  /** Known names from a stored list, in their own order, each once; null if it isn't a list of strings. */
  function knownNames(value, known) {
    if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) return null;
    return known.filter((k) => value.includes(k));
  }

  /* ---------------- Remove metadata ---------------- */

  /**
   * The remembered choice: { preset } for a preset, or { preset: 'custom', options }
   * with every option of `optionKeys` true or false.
   */
  function loadClean(storage, optionKeys) {
    const v = read(storage, KEYS.clean);
    if (!isObject(v)) return { ...CLEAN_DEFAULT };
    if (PRESETS.includes(v.preset)) return { preset: v.preset };
    if (v.preset === 'custom' && isObject(v.options)) {
      // Options this version doesn't know are dropped; ones it knows but weren't stored stay off.
      const options = Object.fromEntries(optionKeys.map((k) => [k, v.options[k] === true]));
      if (optionKeys.some((k) => options[k])) return { preset: 'custom', options };
    }
    return { ...CLEAN_DEFAULT };
  }

  function saveClean(storage, choice, optionKeys) {
    if (PRESETS.includes(choice.preset)) return write(storage, KEYS.clean, { preset: choice.preset });
    const options = Object.fromEntries(optionKeys.map((k) => [k, !!(choice.options && choice.options[k])]));
    return write(storage, KEYS.clean, { preset: 'custom', options });
  }

  /* ---------------- Cards ---------------- */

  /** The names of the cards to show open. */
  function loadCards(storage) {
    const v = read(storage, KEYS.cards);
    const open = isObject(v) ? knownNames(v.open, CARDS) : null;
    return open || CARDS_OPEN.slice();
  }

  const saveCards = (storage, open) => write(storage, KEYS.cards, { open: knownNames(open, CARDS) || [] });

  /* ---------------- Columns ---------------- */

  /** The names of the optional columns to show. */
  function loadColumns(storage) {
    const v = read(storage, KEYS.columns);
    const shown = isObject(v) ? knownNames(v.shown, COLUMNS) : null;
    return shown || COLUMNS.slice();
  }

  const saveColumns = (storage, shown) => write(storage, KEYS.columns, { shown: knownNames(shown, COLUMNS) || [] });

  /** Back to the defaults for the cards and the columns (the theme and the clean options stay). */
  function resetLayout(storage) {
    remove(storage, KEYS.cards);
    remove(storage, KEYS.columns);
  }

  /** The page's localStorage, or null where reading it is blocked. */
  function pageStorage() {
    try {
      return global.localStorage || null;
    } catch (err) {
      return null;
    }
  }

  /** The storage keys this page may write. */
  const ALLOWED_KEYS = Object.values(KEYS);

  const api = {
    KEYS, ALLOWED_KEYS, MAX_STORED, PRESETS, CLEAN_DEFAULT, CARDS, CARDS_OPEN, COLUMNS, COLUMN_LABELS, read, write, remove,
    loadClean, saveClean, loadCards, saveCards, loadColumns, saveColumns, resetLayout, pageStorage,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekSettings})` });

  global.PixelPeekSettings = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
