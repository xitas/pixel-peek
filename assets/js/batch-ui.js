/*!
 * PixelPeek – batch-ui.js
 *
 * Several files at once: the list (thumbnail, name, format, size, highest
 * privacy level, date, camera, location), reading them one at a time with
 * overall progress and Cancel, comparing two or more side by side,
 * cleaning them all into one ZIP, and the JSON and CSV exports. Only the
 * metadata of each file is kept: the files themselves are read again when
 * needed, so memory stays low.
 *
 * DOM. Global: PixelPeekBatchUi. app.js gives it the work it needs done
 * (reading, cleaning, opening a file, downloading) through create().
 */
(function (global) {
  'use strict';

  const Batch = global.PixelPeekBatch;
  const Settings = global.PixelPeekSettings;
  const Zip = global.PixelPeekZip;
  const Clean = global.PixelPeekClean;
  const Privacy = global.PixelPeekPrivacy;
  const V = global.PixelPeekView;
  const R = global.PixelPeekRender;
  const { h, announce, toast } = R;

  const $ = (sel) => document.querySelector(sel);
  const ICON_DIFFERS = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M5 9h14M5 15h14M16 4L8 20"/></svg>';

  /**
   * @param {object} deps
   * @param {(file: File, isCancelled: () => boolean) => Promise<object>} deps.read  analyze a file
   * @param {(file: File) => Promise<object|null>} deps.hidden  the hidden-data scan, or null
   * @param {(file: File) => Promise<Blob|null>} deps.thumbnail  a small image for the list
   * @param {(file: File, options: object) => Promise<{ bytes: Uint8Array }>} deps.clean
   * @param {() => void} deps.cancelWork  stop the worker's current job
   * @param {(file: File) => void} deps.open  show one file's full results
   * @param {(blob: Blob, name: string) => void} deps.download
   * @param {() => void} deps.pickFiles  open the file picker
   * @param {() => void} deps.reset  back to the start page
   * @param {object} deps.dialog  the Remove metadata dialog (clean-dialog.js)
   */
  function create(deps) {
    const els = {
      section: $('#batch'),
      title: $('#batch-title'),
      limit: $('#batch-limit'),
      progress: $('#batch-progress'),
      progressText: $('#batch-progress-text'),
      progressBar: $('#batch-progress-bar'),
      cancelBtn: $('#batch-cancel-btn'),
      rows: $('#batch-rows'),
      compareBtn: $('#compare-btn'),
      jsonBtn: $('#batch-json-btn'),
      csvBtn: $('#batch-csv-btn'),
      hint: $('#batch-hint'),
      compare: $('#compare'),
      compareTitle: $('#compare-title'),
      compareSummary: $('#compare-summary'),
      compareTable: $('#compare-table'),
      onlyDiff: $('#compare-only-diff'),
      compareClose: $('#compare-close-btn'),
      cleanBtn: $('#batch-clean-btn'),
      cleanStatus: $('#batch-clean-status'),
      list: $('#batch-list'),
      columnsMenu: $('#columns-menu'),
      columnsOptions: $('#columns-options'),
      resetColumnsBtn: $('#reset-columns-btn'),
      memoryNote: $('#batch-memory-note'),
      addBtn: $('#batch-add-btn'),
      clearBtn: $('#batch-clear-btn'),
    };
    const state = { entries: [], token: 0, busy: false, lastOpened: null, memoryWarning: null };

    /* ---------------- progress ---------------- */
    function startWork(text) {
      state.busy = true;
      els.section.setAttribute('aria-busy', 'true');
      els.progress.hidden = false;
      els.progressBar.value = 0;
      els.progressText.textContent = text;
      syncButtons();
      return ++state.token;
    }
    function showProgress(done, total, text) {
      els.progressBar.value = Math.round((done / total) * 100);
      els.progressText.textContent = text;
    }
    function stopWork() {
      state.busy = false;
      els.section.setAttribute('aria-busy', 'false');
      const hadFocus = els.progress.contains(document.activeElement);
      els.progress.hidden = true;
      syncButtons();
      if (hadFocus) els.title.focus({ preventScroll: true });
    }
    function cancel() {
      if (!state.busy) return;
      state.token++;
      deps.cancelWork();
      stopWork();
      announce('Stopped.');
    }

    const readable = () => state.entries.filter((e) => e.result);
    const selected = () => state.entries.filter((e) => e.selected && e.result);
    function syncButtons() {
      const n = selected().length;
      els.compareBtn.disabled = state.busy || n < 2;
      els.compareBtn.textContent = n >= 2 ? `Compare ${n} selected` : 'Compare selected';
      els.hint.textContent = n >= 2 ? `${n} files selected.` : 'Select two or more files to compare them.';
      els.jsonBtn.disabled = els.csvBtn.disabled = state.busy || !state.entries.some((e) => e.done);
      els.cleanBtn.disabled = state.busy || !readable().length;
      for (const e of state.entries) {
        // A file that couldn't be read has no results to open.
        if (e.openBtn) e.openBtn.disabled = (state.busy && !e.done) || !e.result;
        if (e.box) e.box.disabled = !e.result;
      }
    }

    /* ---------------- the list ---------------- */
    const levelBadge = (row) => h('span', { class: `level level-${row.level}` }, h('span', { class: 'level-icon', icon: row.level }), h('span', { text: row.levelWord }));
    function levelCell(row) {
      if (!row.level) return h('td', { class: 'na', 'data-col': 'privacy', text: '—' });
      return h('td', { 'data-col': 'privacy', 'data-label': Settings.COLUMN_LABELS.privacy }, levelBadge(row));
    }
    const thumbFor = (entry) =>
      entry.thumbUrl ? h('img', { src: entry.thumbUrl, alt: '', width: 48, height: 48, class: 'batch-thumb' }) : h('span', { class: 'batch-thumb batch-thumb-none', 'aria-hidden': 'true' });

    /* ---------------- columns ---------------- */
    const storage = Settings.pageStorage();
    let shown = Settings.loadColumns(storage);
    const columnBoxes = Settings.COLUMNS.map((col) => {
      const box = h('input', { type: 'checkbox', value: col });
      els.columnsOptions.append(h('label', { class: 'option' }, box, h('span', { class: 'option-label', text: Settings.COLUMN_LABELS[col] })));
      box.addEventListener('change', () => {
        shown = Settings.COLUMNS.filter((c) => (c === col ? box.checked : shown.includes(c)));
        Settings.saveColumns(storage, shown);
        applyColumns();
      });
      return box;
    });
    /** Hide the columns not chosen, in the list (also as phone cards) and in compare. */
    function applyColumns() {
      const hidden = Settings.COLUMNS.filter((c) => !shown.includes(c)).join(' ');
      els.list.dataset.hide = hidden;
      els.compareTable.dataset.hide = hidden;
      for (const box of columnBoxes) box.checked = shown.includes(box.value);
    }
    function resetColumns() {
      Settings.resetLayout(storage);
      shown = Settings.loadColumns(storage);
      applyColumns();
    }
    applyColumns();
    els.columnsMenu.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !els.columnsMenu.open) return;
      e.preventDefault();
      e.stopPropagation();
      els.columnsMenu.open = false;
      els.columnsMenu.querySelector('summary').focus();
    });
    // Like other menus, it closes on a click elsewhere.
    document.addEventListener('click', (e) => {
      if (els.columnsMenu.open && !els.columnsMenu.contains(e.target)) els.columnsMenu.open = false;
    });
    els.resetColumnsBtn.addEventListener('click', () => {
      resetColumns();
      announce('Layout reset: every column is shown.');
    });

    function renderRow(entry) {
      const { row } = entry;
      entry.box = h('input', { type: 'checkbox', 'aria-label': `Select ${entry.file.name}`, disabled: !entry.result });
      entry.box.checked = entry.selected;
      entry.box.addEventListener('change', () => {
        entry.selected = entry.box.checked;
        syncButtons();
      });
      entry.openBtn = h('button', { type: 'button', class: 'link-btn file-open', text: entry.file.name, title: entry.file.name });
      entry.openBtn.addEventListener('click', () => {
        state.lastOpened = entry;
        deps.open(entry.file);
      });
      const thumb = thumbFor(entry);
      const cell = (col, props) => h('td', { 'data-col': col, 'data-label': Settings.COLUMN_LABELS[col], ...props });
      const cells = entry.problem
        ? [h('td', { colspan: '6', class: 'batch-problem', text: entry.problem })]
        : entry.done
          ? [
              cell('format', { text: row.format }),
              cell('size', { text: V.formatBytes(row.size) }),
              Object.assign(levelCell(row), { title: 'Highest privacy level' }),
              cell('date', { class: row.date ? '' : 'na', text: row.date || 'Not recorded' }),
              cell('camera', { class: row.camera ? '' : 'na', text: row.camera || 'Not recorded' }),
              cell('location', { text: row.location ? 'Yes' : 'No' }),
            ]
          : [h('td', { colspan: '6', class: 'na', text: 'Waiting…' })];
      const tr = h('tr', { class: entry.problem ? 'batch-row has-problem' : 'batch-row' }, h('td', { class: 'batch-select' }, entry.box), h('td', { class: 'batch-thumb-cell', 'data-col': 'thumbnail' }, thumb), h('th', { scope: 'row', class: 'batch-name' }, entry.openBtn), cells);
      if (entry.tr) entry.tr.replaceWith(tr);
      entry.tr = tr;
      return tr;
    }

    function releaseThumbs() {
      for (const e of state.entries) if (e.thumbUrl) URL.revokeObjectURL(e.thumbUrl);
    }

    /** Start a batch with these files (more than one). */
    async function start(files) {
      reset({ quiet: true });
      const { files: taken, message } = Batch.takeBatch(files);
      els.limit.hidden = !message;
      els.limit.textContent = message || '';
      state.memoryWarning = Batch.memoryWarning(taken.reduce((n, f) => n + f.size, 0), canStream());
      // Said on the page before cleaning, and again in the dialog.
      els.memoryNote.hidden = !state.memoryWarning;
      els.memoryNote.textContent = state.memoryWarning || '';
      state.entries = taken.map((file) => ({ file, result: null, report: null, row: null, done: false, problem: null, selected: false }));
      els.rows.replaceChildren(...state.entries.map(renderRow));
      els.title.textContent = V.plural(taken.length, 'file');
      els.section.hidden = false;
      els.title.focus({ preventScroll: true });
      if (message) announce(message);
      await readAll();
    }

    async function readAll() {
      const total = state.entries.length;
      const token = startWork(`Reading 1 of ${total}…`);
      let i = 0;
      for (const entry of state.entries) {
        if (token !== state.token) break;
        i++;
        showProgress(i - 1, total, `Reading ${i} of ${total}: ${entry.file.name}`);
        const problem = V.validateFile(entry.file);
        if (problem) {
          entry.problem = problem;
        } else {
          try {
            const result = await deps.read(entry.file, () => token !== state.token);
            if (token !== state.token) break;
            const hidden = await deps.hidden(entry.file).catch(() => null);
            if (token !== state.token) break;
            // Only what the list, compare and exports need; the file is read again to open it.
            entry.result = { ...result, thumbnails: result.thumbnails.map((t) => ({ source: t.source, bytes: { length: t.bytes.length } })) };
            entry.report = Privacy.privacyReport(entry.result, { hidden, thumbnails: null });
            entry.exported = V.buildExport(entry.file, entry.result, V.buildModel(entry.file, entry.result, { ok: false }, null), null);
            const f = result.exif ? result.exif.fields : {};
            entry.row = Batch.listRow(entry.file, entry.result, entry.report, V.cameraName(f.make, f.model));
            const thumb = await deps.thumbnail(entry.file).catch(() => null);
            if (thumb && token === state.token) entry.thumbUrl = URL.createObjectURL(thumb);
          } catch (err) {
            if (token !== state.token) break;
            entry.problem = err.name === 'UnsupportedFormatError' ? err.message : `Couldn't be read: ${err.message || 'unknown error'}.`;
          }
        }
        entry.done = true;
        renderRow(entry);
      }
      const finished = token === state.token;
      if (finished) {
        showProgress(total, total, `Read ${V.plural(total, 'file')}.`);
        stopWork();
      }
      const read = state.entries.filter((e) => e.done).length;
      for (const e of state.entries) {
        if (!e.done) {
          e.problem = 'Not read: reading was stopped.';
          e.done = true;
          renderRow(e);
        }
      }
      syncButtons();
      announce(finished ? `Read ${V.plural(total, 'file')}.` : `Stopped after ${read} of ${total} files.`);
    }

    /* ---------------- compare ---------------- */
    function renderCompare() {
      const chosen = selected();
      if (chosen.length < 2) return;
      const { names, rows } = Batch.compare(chosen.map((e) => ({ name: e.file.name, exported: e.exported })));
      const differing = rows.filter((r) => r.differs).length;
      els.compareSummary.textContent = `${V.plural(names.length, 'file')} · ${V.plural(differing, 'field')} differ out of ${V.plural(rows.length, 'field')}`;
      const head = h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: 'Field' }), names.map((n) => h('th', { scope: 'col', text: n }))));
      // The chosen columns first, as key details.
      const keyRow = (col, values, differs) =>
        h('tr', { class: `key-row ${differs ? 'differs' : 'same'}`, 'data-col': col, hidden: !differs && els.onlyDiff.checked },
          h('th', { scope: 'row' }, differs ? [h('span', { class: 'differs-icon', title: 'Differs' }), h('span', { class: 'visually-hidden', text: 'Differs: ' })] : null, h('span', { text: Settings.COLUMN_LABELS[col] })),
          values.map((v) => h('td', {}, v)));
      const keys = [
        ['thumbnail', chosen.map(thumbFor), false],
        ...[['format', (r) => r.format], ['size', (r) => V.formatBytes(r.size)], ['privacy', (r) => r.levelWord], ['date', (r) => r.date || 'Not recorded'],
          ['camera', (r) => r.camera || 'Not recorded'], ['location', (r) => (r.location ? 'Yes' : 'No')]].map(([col, get]) => {
          const texts = chosen.map((e) => get(e.row));
          return [col, col === 'privacy' ? chosen.map((e) => levelBadge(e.row)) : texts, texts.some((t) => t !== texts[0])];
        }),
      ];
      const keyBody = h('tbody', { class: 'key-details' }, keys.map(([col, values, differs]) => keyRow(col, values, differs)));
      const body = h(
        'tbody',
        {},
        rows.map((r) =>
          h(
            'tr',
            { class: r.differs ? 'differs' : 'same', hidden: !r.differs && els.onlyDiff.checked },
            h('th', { scope: 'row' }, r.differs ? h('span', { class: 'differs-icon', title: 'Differs' }) : null, r.differs ? h('span', { class: 'visually-hidden', text: 'Differs: ' }) : null, h('span', { text: r.field })),
            r.values.map((v) => h('td', { class: v === null ? 'na' : '', text: v === null ? '—' : v })),
          ),
        ),
      );
      for (const icon of [...keyBody.querySelectorAll('.differs-icon'), ...body.querySelectorAll('.differs-icon')]) icon.innerHTML = ICON_DIFFERS;
      els.compareTable.replaceChildren(head, keyBody, body);
      els.compare.hidden = false;
      els.compareTitle.focus({ preventScroll: true });
      els.compare.scrollIntoView({ block: 'start' });
      announce(`Comparing ${names.length} files: ${differing} fields differ.`);
    }
    function filterCompare() {
      for (const tr of els.compareTable.querySelectorAll('tbody tr.same')) tr.hidden = els.onlyDiff.checked;
    }

    /* ---------------- clean them all ---------------- */
    const ZIP_NAME = 'pixelpeek-cleaned.zip';
    /** Can the ZIP be written straight into a file the user chooses? */
    const canStream = () => typeof global.showSaveFilePicker === 'function';

    /** Ask where to save the ZIP; null if the user cancels. */
    async function chooseTarget() {
      try {
        const handle = await global.showSaveFilePicker({ suggestedName: ZIP_NAME, types: [{ description: 'ZIP archive', accept: { 'application/zip': ['.zip'] } }] });
        return { name: handle.name || ZIP_NAME, writable: await handle.createWritable() };
      } catch (err) {
        if (err && err.name === 'AbortError') return null;
        throw err;
      }
    }

    /** The Remove metadata dialog, for every file. */
    function openCleanDialog() {
      deps.dialog.open({
        opener: els.cleanBtn,
        mode: 'batch',
        describe: (options) => Clean.previewRemoval(null, options).text,
        note: ['Cleaned files are saved together in one ZIP. TIFF, HEIC, AVIF and damaged files are skipped, with the reasons in skipped.txt.', state.memoryWarning].filter(Boolean).join(' '),
        run: cleanAll,
        cancel,
      });
    }

    async function cleanAll(options, ui) {
      els.cleanStatus.textContent = '';
      const report = (text) => {
        ui.status(text);
        els.cleanStatus.textContent = text;
      };
      // Where the browser allows, the ZIP is written to the chosen file as each file is cleaned.
      let target = null;
      if (canStream()) {
        try {
          target = await chooseTarget();
        } catch (err) {
          report(`The ZIP couldn't be saved there (${err.message}).`);
          return;
        }
        if (!target) {
          report('No file was chosen, so nothing was cleaned.');
          return;
        }
      }
      const todo = state.entries;
      const token = startWork(`Cleaning 1 of ${todo.length}…`);
      const zip = Zip.createZip(target ? { sink: { write: (part) => target.writable.write(part) } } : {});
      let failure = null;
      const stopped = () => {
        if (target) target.writable.abort().catch(() => {});
      };
      const skipped = [];
      let i = 0;
      for (const entry of todo) {
        if (token !== state.token) return stopped();
        i++;
        showProgress(i - 1, todo.length, `Cleaning ${i} of ${todo.length}: ${entry.file.name}`);
        ui.progress(i - 1, todo.length, `Cleaning ${i} of ${todo.length}: ${entry.file.name}`);
        const why = !entry.result ? entry.problem || "It couldn't be read." : Clean.notCleanable(entry.result.kind, entry.result.format);
        if (why) {
          skipped.push({ name: entry.file.name, reason: why.endsWith('.') ? why : `${why}.` });
          continue;
        }
        try {
          const cleaned = await deps.clean(entry.file, options);
          if (token !== state.token) return stopped();
          zip.add(Clean.cleanName(entry.file.name), cleaned.bytes, new Date(entry.file.lastModified || Date.now()));
        } catch (err) {
          if (token !== state.token) return stopped();
          skipped.push({ name: entry.file.name, reason: err.name === 'CleanRefused' ? err.message : `It couldn't be cleaned (${err.message}).` });
        }
        try {
          // Written out before the next file is read, so cleaned files don't pile up in memory.
          await zip.flush();
        } catch (err) {
          failure = err; // the file can't be written (a full disk, say): stop here
          break;
        }
      }
      const cleanedCount = zip.count;
      if (skipped.length) zip.add('skipped.txt', new TextEncoder().encode(Batch.skippedText(skipped)));
      let saved = false;
      try {
        if (failure) throw failure;
        if (cleanedCount) {
          const blob = await zip.finish();
          if (target) await target.writable.close();
          else deps.download(blob, ZIP_NAME);
          saved = true;
        } else {
          stopped();
        }
      } catch (err) {
        stopped();
        failure = err;
      }
      stopWork();
      const what = `${V.plural(cleanedCount, 'cleaned file')}${skipped.length ? `, ${skipped.length} skipped (listed below and in skipped.txt)` : ''}`;
      if (failure) report(`The ZIP couldn't be saved (${failure.message}).`);
      else if (saved) report(target ? `Saved ${target.name}: ${what}.` : `Downloaded ${ZIP_NAME}: ${what}.`);
      else report(`No file could be cleaned, so nothing was ${target ? 'saved' : 'downloaded'}. The reasons are listed below.`);
      if (!failure) ui.skipped(skipped);
    }

    /* ---------------- exports ---------------- */
    function exportRows() {
      return state.entries.filter((e) => e.done).map((e) => (e.row ? { ...e.row } : { name: e.file.name, size: e.file.size, format: null, problem: e.problem }));
    }
    function downloadJson() {
      const data = {
        generator: 'PixelPeek',
        generatedAt: new Date().toISOString(),
        note: 'Generated locally in the browser. Absent values were not present in the files.',
        files: state.entries.filter((e) => e.done).map((e) => e.exported || { file: { name: e.file.name, sizeBytes: e.file.size }, problem: e.problem }),
      };
      deps.download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), 'pixelpeek-metadata.json');
      toast('Metadata of every file downloaded as JSON');
    }
    function downloadCsv() {
      // A byte order mark, so spreadsheet programs read the names as UTF-8.
      deps.download(new Blob(['﻿', Batch.csvSummary(exportRows())], { type: 'text/csv' }), 'pixelpeek-summary.csv');
      toast('CSV summary downloaded');
    }

    /* ---------------- showing and leaving ---------------- */
    function show() {
      els.section.hidden = false;
      const back = state.lastOpened && state.lastOpened.openBtn;
      (back && back.isConnected ? back : els.title).focus({ preventScroll: false });
    }
    function hide() {
      els.section.hidden = true;
    }
    function reset({ quiet = false } = {}) {
      if (state.busy) cancel();
      state.token++;
      releaseThumbs();
      state.entries = [];
      state.lastOpened = null;
      els.rows.replaceChildren();
      els.compare.hidden = true;
      els.compareTable.replaceChildren();
      els.cleanStatus.textContent = '';
      els.limit.hidden = true;
      els.memoryNote.hidden = true;
      els.section.hidden = true;
      syncButtons();
      if (!quiet) announce('Files removed.');
    }

    els.cancelBtn.addEventListener('click', cancel);
    els.compareBtn.addEventListener('click', renderCompare);
    els.onlyDiff.addEventListener('change', filterCompare);
    els.compareClose.addEventListener('click', () => {
      els.compare.hidden = true;
      els.compareBtn.focus();
    });
    els.cleanBtn.addEventListener('click', openCleanDialog);
    els.jsonBtn.addEventListener('click', downloadJson);
    els.csvBtn.addEventListener('click', downloadCsv);
    els.addBtn.addEventListener('click', () => deps.pickFiles());
    els.clearBtn.addEventListener('click', () => {
      reset();
      deps.reset();
    });

    return {
      start,
      resetColumns,
      show,
      hide,
      reset,
      cancel,
      get active() {
        return state.entries.length > 0;
      },
      get busy() {
        return state.busy;
      },
    };
  }

  global.PixelPeekBatchUi = { create };
})(typeof window !== 'undefined' ? window : globalThis);
