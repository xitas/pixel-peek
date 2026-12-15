/*!
 * PixelPeek – clean-dialog.js
 *
 * The Remove metadata dialog, for one file or for several: presets as radio
 * buttons (Remove personal details first chosen), Customize with every
 * option, a live "Will remove: …" preview, then Download clean copy and
 * Cancel. After cleaning it shows what was removed, or, for several files,
 * what was skipped. The last choice is remembered (settings.js).
 *
 * A native modal <dialog>: the page behind it is inert, so focus stays
 * inside; Esc and Cancel close it, and focus goes back to the button that
 * opened it. Its title and description are its accessible name and description.
 *
 * DOM. Global: PixelPeekCleanDialog.
 */
(function (global) {
  'use strict';

  const Clean = global.PixelPeekClean;
  const Settings = global.PixelPeekSettings;
  const { h, announce } = global.PixelPeekRender;

  const $ = (sel) => document.querySelector(sel);
  const MAX_LISTED = 12;
  const PRESET_HINTS = {
    location: 'GPS position and place names only; everything else stays.',
    personal: 'Location, camera, dates, names, software, thumbnails and text.',
    everything: 'All metadata except the color profile and orientation.',
    custom: 'Your own choice, under Customize.',
  };

  function create() {
    const els = {
      dialog: $('#clean-dialog'),
      title: $('#clean-dialog-title'),
      presets: $('#clean-presets'),
      customize: $('#clean-customize'),
      options: $('#clean-options'),
      preview: $('#clean-preview'),
      note: $('#clean-note'),
      choose: $('#clean-choose'),
      status: $('#clean-status'),
      progress: $('#clean-progress'),
      result: $('#clean-result'),
      removedList: $('#removed-list'),
      skipped: $('#clean-skipped'),
      skippedList: $('#clean-skipped-list'),
      againBtn: $('#download-clean-btn'),
      reportBtn: $('#view-clean-report-btn'),
      runBtn: $('#clean-btn'),
      cancelBtn: $('#clean-cancel-btn'),
    };
    const storage = Settings.pageStorage();
    let current = null; // the open request: { opener, mode, describe, run, cancel, ... }
    let busy = false;

    // Radio buttons for the presets, and "Custom".
    const presetKeys = [...Object.keys(Clean.PRESETS), 'custom'];
    const radios = presetKeys.map((key) => {
      const input = h('input', { type: 'radio', name: 'clean-preset', value: key, id: `clean-preset-${key}` });
      els.presets.append(
        h('label', { class: 'preset-option', for: input.id }, input, h('span', { class: 'option-text' },
          h('span', { class: 'option-label', text: key === 'custom' ? 'Custom' : Clean.PRESETS[key].label }),
          h('span', { class: 'option-hint', text: PRESET_HINTS[key] }))),
      );
      return input;
    });
    const boxes = Clean.OPTIONS.map((o) => {
      const input = h('input', { type: 'checkbox', name: 'remove', value: o.key });
      els.options.append(h('label', { class: 'option' }, input, h('span', { class: 'option-text' }, h('span', { class: 'option-label', text: o.label }), h('span', { class: 'option-hint', text: o.hint }))));
      return input;
    });

    const getOptions = () => Object.fromEntries(boxes.map((b) => [b.value, b.checked]));
    function setOptions(options) {
      for (const b of boxes) b.checked = !!options[b.value];
    }
    const preset = () => (radios.find((r) => r.checked) || {}).value;
    function choose(key) {
      for (const r of radios) r.checked = r.value === key;
    }

    function refresh() {
      if (!current) return;
      const options = getOptions();
      els.preview.textContent = current.describe(options);
      els.runBtn.disabled = busy || !!current.blocked || !Clean.ALL.some((k) => options[k]);
    }
    function remember() {
      Settings.saveClean(storage, { preset: preset(), options: getOptions() }, Clean.ALL);
    }

    els.presets.addEventListener('change', () => {
      const key = preset();
      if (key === 'custom') els.customize.open = true;
      else setOptions(Clean.optionsFor(key));
      remember();
      refresh();
    });
    els.options.addEventListener('change', () => {
      // A checkbox makes it Custom, unless the boxes now match a preset again.
      choose(Clean.presetOf(getOptions()) || 'custom');
      remember();
      refresh();
    });

    function showChoosing() {
      els.choose.hidden = false;
      els.result.hidden = true;
      els.skipped.hidden = true;
      els.progress.hidden = true;
      els.status.textContent = '';
      els.cancelBtn.textContent = 'Cancel';
      els.runBtn.hidden = false;
    }

    /**
     * Open the dialog.
     * @param {object} request
     * @param {HTMLElement} request.opener  focus goes back here
     * @param {'file'|'batch'} request.mode
     * @param {string} [request.preset]  a preset to show instead of the remembered choice
     * @param {(options) => string} request.describe  the preview
     * @param {string|null} [request.note]  shown under the preview
     * @param {string|null} [request.blocked]  why cleaning can't start now (then Download is off)
     * @param {(options, ui) => Promise} request.run  does the cleaning, reporting through ui
     * @param {() => void} [request.cancel]  stops a run
     */
    function open(request) {
      current = request;
      const stored = Settings.loadClean(storage, Clean.ALL);
      if (request.preset) {
        choose(request.preset);
        setOptions(Clean.optionsFor(request.preset));
      } else if (stored.preset === 'custom') {
        choose('custom');
        setOptions(stored.options);
      } else {
        choose(stored.preset);
        setOptions(Clean.optionsFor(stored.preset));
      }
      els.customize.open = preset() === 'custom';
      els.runBtn.textContent = request.mode === 'batch' ? 'Download clean copies (ZIP)' : 'Download clean copy';
      els.title.textContent = request.mode === 'batch' ? 'Remove metadata from every file' : 'Remove metadata';
      els.note.hidden = !request.note;
      els.note.textContent = request.note || '';
      showChoosing();
      setStatus(request.blocked || '');
      refresh();
      if (!els.dialog.open) els.dialog.showModal();
      (radios.find((r) => r.checked) || els.runBtn).focus();
    }

    /** Update the open dialog's text, for example when the file's checks finish. */
    function update(changes) {
      if (!current) return;
      Object.assign(current, changes);
      els.note.hidden = !current.note;
      els.note.textContent = current.note || '';
      if (!busy && els.result.hidden && els.skipped.hidden) setStatus(current.blocked || '');
      refresh();
    }

    function setStatus(text) {
      els.status.textContent = text;
    }

    function close() {
      if (els.dialog.open) els.dialog.close();
    }

    els.dialog.addEventListener('close', () => {
      if (busy && current && current.cancel) current.cancel();
      busy = false;
      const opener = current && current.opener;
      current = null;
      if (opener && opener.isConnected && opener.getClientRects().length) opener.focus();
    });
    els.cancelBtn.addEventListener('click', close);

    // The page behind is inert, but Tab past the last control would reach the browser's
    // own toolbar: wrap it round, so focus stays inside.
    const focusable = () => [...els.dialog.querySelectorAll('button, input, summary, a[href], [tabindex]:not([tabindex="-1"])')]
      .filter((el) => !el.disabled && el.getClientRects().length && !(el.type === 'radio' && !el.checked));
    els.dialog.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const list = focusable();
      if (!list.length) return;
      const [first, last] = [list[0], list[list.length - 1]];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    });

    els.runBtn.addEventListener('click', async () => {
      if (!current || els.runBtn.disabled) return;
      const request = current;
      const options = getOptions();
      remember();
      busy = true;
      refresh();
      els.result.hidden = true;
      els.skipped.hidden = true;
      const ui = {
        progress(done, total, text) {
          els.progress.hidden = false;
          els.progress.value = Math.round((done / total) * 100);
          setStatus(text);
        },
        status: setStatus,
        /** One file: what was removed and the bytes saved. */
        result({ removed, saved, onDownload, onViewReport }) {
          const shown = removed.slice(0, MAX_LISTED).map((r) => h('li', { text: r }));
          if (removed.length > MAX_LISTED) shown.push(h('li', { text: `and ${removed.length - MAX_LISTED} more` }));
          shown.push(h('li', { class: 'saved', text: `${global.PixelPeekView.formatBytes(Math.max(0, saved))} smaller (${saved.toLocaleString('en-US')} bytes saved)` }));
          els.removedList.replaceChildren(...shown);
          els.againBtn.onclick = onDownload;
          els.reportBtn.onclick = () => {
            close();
            onViewReport();
          };
          els.choose.hidden = true;
          els.result.hidden = false;
          els.runBtn.hidden = true;
          els.cancelBtn.textContent = 'Close';
          els.againBtn.focus();
        },
        /** Several files: what was skipped, and why. */
        skipped(list) {
          els.skippedList.replaceChildren(...list.map((s) => h('li', {}, h('span', { class: 'skipped-name', text: s.name }), h('span', { text: `: ${s.reason}` }))));
          els.skipped.hidden = !list.length;
          els.choose.hidden = true;
          els.runBtn.hidden = true;
          els.cancelBtn.textContent = 'Close';
          els.cancelBtn.focus();
        },
      };
      try {
        await request.run(options, ui);
      } finally {
        if (current === request) {
          busy = false;
          els.progress.hidden = true;
          refresh();
          announce(els.status.textContent);
        }
      }
    });

    return {
      open,
      update,
      close,
      get isOpen() {
        return els.dialog.open;
      },
      get busy() {
        return busy;
      },
    };
  }

  global.PixelPeekCleanDialog = { create, PRESET_HINTS };
})(typeof window !== 'undefined' ? window : globalThis);
