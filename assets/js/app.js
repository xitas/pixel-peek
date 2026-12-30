/*!
 * PixelPeek – app.js
 * Page UI: file intake (picker, drag and drop, paste), preview, pixel
 * sampling, download and event wiring. Models come from view.js and
 * elements from render.js.
 * Images never leave the browser – there is no network code in this app,
 * and the page's Content-Security-Policy blocks outgoing connections.
 */
(function () {
  'use strict';

  const MD = window.PixelPeekMetadata;
  const Pixels = window.PixelPeekPixels;
  const {
    STEP_TEXT, previewProblem, validateFile, buildModel, buildExport, hasExif, plural, exportFileName
  } = window.PixelPeekView;
  const {
    h, toast, announce, copyText, flashCopied, renderSummary, renderCards, renderPreviewBadges, renderWarnings
  } = window.PixelPeekRender;
  const Render = window.PixelPeekRender;
  const Privacy = window.PixelPeekPrivacy;
  const Clean = window.PixelPeekClean;
  const Settings = window.PixelPeekSettings;
  const store = Settings.pageStorage();

  const PREVIEW_TIMEOUT = 15000;
  // How long the page's own thread may parse before it lets the page respond.
  const SLICE_MS = 8;
  // Reading faster than this shows no progress panel at all.
  const PROGRESS_DELAY = 300;

  // Parsing and pixel checks run in a worker (see worker.js); start it early.
  const analyzer = window.PixelPeekWorker.createAnalyzer();
  analyzer.ready();

  /* ------------------------------------------------------------------ *
   * DOM helpers
   * ------------------------------------------------------------------ */
  const $ = (sel) => document.querySelector(sel);

  const els = {
    uploadSection: $('#upload-section'),
    dropzone: $('#dropzone'),
    fileInput: $('#file-input'),
    brand: $('.brand'),
    browseBtn: $('#browse-btn'),
    uploadError: $('#upload-error'),
    uploadErrorText: $('#upload-error-text'),
    errorDismiss: $('#error-dismiss'),
    intro: $('#intro'),
    results: $('#results'),
    resultsTitle: $('#results-title'),
    resultsMeta: $('#results-meta'),
    replaceBtn: $('#replace-btn'),
    removeBtn: $('#remove-btn'),
    previewFrame: $('#preview-frame'),
    previewImg: $('#preview-img'),
    previewFallback: $('#preview-fallback'),
    previewProblem: $('#preview-problem'),
    summaryBody: $('#summary-body'),
    warnings: $('#warnings'),
    cards: $('#cards'),
    copyJsonBtn: $('#copy-json-btn'),
    downloadJsonBtn: $('#download-json-btn'),
    loading: $('#loading'),
    loadingText: $('#loading-text'),
    hiddenData: $('#hidden-data'),
    loadingStep: $('#loading-step'),
    loadingProgress: $('#loading-progress'),
    cancelBtn: $('#cancel-btn'),
    dragOverlay: $('#drag-overlay'),
    backBtn: $('#back-to-list-btn'),
    dropzoneBatch: $('#dropzone-batch'),
    openCleanBtn: $('#open-clean-btn'),
    expandAllBtn: $('#expand-all-btn'),
    collapseAllBtn: $('#collapse-all-btn'),
    resetLayoutBtn: $('#reset-layout-btn'),
  };

  const state = {
    token: 0,
    file: null,
    objectUrl: null,
    result: null,
    checks: {},
    thumbUrls: [],
    cleaned: null,
    parsedIn: null,
    progressTimer: null,
    returnFocus: null,
    exportData: null,
    busy: false,
    map: null,
  };

  /* ------------------------------------------------------------------ *
   * Feedback: loading and errors
   * ------------------------------------------------------------------ */
  function startProgress(file) {
    state.busy = true;
    document.body.setAttribute('aria-busy', 'true');
    els.loadingText.textContent = `Reading ${file.name}`;
    showStep('read');
    clearTimeout(state.progressTimer);
    state.progressTimer = setTimeout(() => {
      // Remember where the user was, to go back there on Cancel.
      state.returnFocus = document.activeElement;
      els.loading.hidden = false;
      els.cancelBtn.focus({ preventScroll: true });
    }, PROGRESS_DELAY);
  }

  function showStep(step) {
    els.loadingStep.textContent = STEP_TEXT[step] || els.loadingStep.textContent;
    // Parsing has no measurable share, so the bar shows only while the file is read.
    els.loadingProgress.hidden = step !== 'read';
  }

  function showBytes(done, total) {
    els.loadingProgress.value = Math.round((done / total) * 100);
  }

  function stopProgress() {
    clearTimeout(state.progressTimer);
    state.busy = false;
    document.body.setAttribute('aria-busy', 'false');
    const hadFocus = !els.loading.hidden && els.loading.contains(document.activeElement);
    els.loading.hidden = true;
    els.loadingProgress.value = 0;
    return hadFocus;
  }

  /** Stop reading the current file and go back to where the user was. */
  function cancel() {
    if (!state.busy) return;
    state.token++;
    analyzer.cancel();
    const hadFocus = stopProgress();
    const back = state.returnFocus;
    const usable = back && back.isConnected && back !== document.body && back.getClientRects().length;
    if (hadFocus) (usable ? back : els.results.hidden ? els.browseBtn : els.resultsTitle).focus({ preventScroll: true });
    announce('Reading cancelled.');
  }

  const scrollBehavior = () => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

  function showError(message) {
    els.uploadErrorText.textContent = message;
    els.uploadError.hidden = false;
    // Above the results the message may be scrolled out of view.
    els.uploadError.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
    announce(message);
  }

  function clearError() {
    els.uploadError.hidden = true;
    els.uploadErrorText.textContent = '';
  }

  /* ------------------------------------------------------------------ *
   * Download
   * ------------------------------------------------------------------ */
  function downloadJson(data, filename) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /* ------------------------------------------------------------------ *
   * Preview & pixel analysis
   * ------------------------------------------------------------------ */
  /** Show the image, decoded by the browser off the page's thread; ok is false if it can't be shown. */
  async function loadPreview(url) {
    const img = els.previewImg;
    img.src = url;
    let timer = null;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(false), PREVIEW_TIMEOUT);
    });
    const ok = await Promise.race([img.decode().then(() => img.naturalWidth > 0, () => false), timeout]);
    clearTimeout(timer);
    return { ok, width: ok ? img.naturalWidth : null, height: ok ? img.naturalHeight : null };
  }

  /** The pixel checks on the page's own thread, from the decoded preview. */
  function analyzePixels(img) {
    try {
      const w = img.naturalWidth;
      const hgt = img.naturalHeight;
      if (!w || !hgt) return null;
      const size = Pixels.sampleSize(w, hgt);
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, size.width, size.height);
      const data = ctx.getImageData(0, 0, size.width, size.height).data;
      canvas.width = canvas.height = 0; // release memory
      return Pixels.summarize(data, size.width, size.height, size.wholeImage);
    } catch (err) {
      return null;
    }
  }

  /* ------------------------------------------------------------------ *
   * File intake
   * ------------------------------------------------------------------ */
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function releasePreview() {
    if (state.objectUrl) {
      URL.revokeObjectURL(state.objectUrl);
      state.objectUrl = null;
    }
    els.previewImg.removeAttribute('src');
  }

  /* ------------------------------------------------------------------ *
   * Parsing: in the worker, or on the page's own thread in small slices
   * ------------------------------------------------------------------ */
  // A plain task, not scheduler.yield(): that resumes ahead of drawing, so frames would wait.
  const yieldToPage = () => new Promise((resolve) => setTimeout(resolve, 0));

  /** A pause for analyze() that lets the page respond every SLICE_MS, and stops work for an old file. */
  function slicer(token) {
    let since = performance.now();
    return () => {
      if (token !== state.token) throw new MD.AnalysisCancelled();
      if (performance.now() - since < SLICE_MS) return undefined;
      return yieldToPage().then(() => {
        if (token !== state.token) throw new MD.AnalysisCancelled();
        since = performance.now();
      });
    };
  }

  async function parse(file, token, onStep) {
    const onProgress = (done, total) => token === state.token && showBytes(done, total);
    try {
      // The worker reads only the parts it needs (see reader.js); the file is passed, not copied.
      const result = await analyzer.analyze(file, { onStep, onProgress });
      if (result) {
        state.parsedIn = 'worker';
        return result;
      }
    } catch (err) {
      if (err.name !== 'WorkerFailed') throw err;
    }
    // No worker: the same work on the page's thread, in slices.
    state.parsedIn = 'page';
    const pause = slicer(token);
    const { buffer } = await window.PixelPeekReader.readForAnalysis(file, { isCancelled: () => token !== state.token, pause, onProgress });
    return MD.analyze(buffer, { onStep, pause });
  }

  /** One file opens straight into its results; several go to the list. */
  function handleFiles(files, { pasted = false } = {}) {
    const list = Array.from(files || []);
    if (!list.length) return;
    if (list.length === 1) {
      batch.reset({ quiet: true });
      els.backBtn.hidden = true;
      handleFile(list[0], { pasted });
      return;
    }
    leaveResults();
    clearError();
    els.uploadSection.hidden = true;
    els.intro.hidden = true;
    batch.start(list);
  }

  async function handleFile(file, { pasted = false, fromBatch = false } = {}) {
    clearError();
    if (fromBatch) {
      batch.hide();
      els.backBtn.hidden = false;
    }
    const problem = validateFile(file);
    if (problem) {
      showError(problem);
      return;
    }

    const token = ++state.token;
    startProgress(file);
    const onStep = (step) => token === state.token && showStep(step);

    let result;
    try {
      result = await parse(file, token, onStep);
    } catch (err) {
      if (token !== state.token) return;
      stopProgress();
      const message = err.name === 'UnsupportedFormatError' ? err.message : `Couldn't read "${file.name}": ${err && err.message ? err.message : 'unknown error'}.`;
      showError(message);
      return;
    }
    if (token !== state.token) return;

    // The metadata shows at once; the preview and the pixel checks follow.
    releasePreview();
    state.objectUrl = URL.createObjectURL(file);
    els.previewFrame.hidden = false;
    els.previewFallback.hidden = true;
    els.previewImg.alt = `Preview of ${file.name}`;
    els.results.setAttribute('aria-busy', 'true');
    state.file = file;
    showResults(file, result, { ok: false }, undefined, pasted);
    startPrivacy(file, result);

    els.uploadSection.hidden = true;
    els.intro.hidden = true;
    els.results.hidden = false;
    els.results.dataset.parsedIn = state.parsedIn;
    stopProgress();
    els.resultsTitle.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: scrollBehavior() });
    announce(`Metadata loaded for ${file.name}. ${hasExif(result) ? `${plural(result.exif.tagCount, 'EXIF tag')} found.` : 'No EXIF metadata found.'}`);

    // Both run off the page's thread: the browser decodes the preview, the worker checks pixels.
    const previewing = loadPreview(state.objectUrl);
    let workerPixels;
    try {
      workerPixels = await analyzer.pixels(file);
    } catch (err) {
      return; // a newer file replaced this one
    }
    const preview = await previewing;
    if (token !== state.token) return;
    if (!preview.ok) {
      els.previewFrame.hidden = true;
      els.previewFallback.hidden = false;
      els.previewProblem.textContent = previewProblem(result);
    }
    const pixels = workerPixels ? workerPixels.pixels : preview.ok ? analyzePixels(els.previewImg) : null;
    showResults(file, result, preview, pixels, pasted);

    // Hidden data needs the whole file, so it comes last.
    let checks;
    try {
      checks = await checkHidden(file, result);
    } catch (err) {
      if (token !== state.token) return;
      checks = { hidden: null, thumbnails: null };
    }
    if (token !== state.token) return;
    state.checks = checks;
    Render.renderPrivacy(Privacy.privacyReport(result, checks));
    Render.renderHidden(result, checks, state.thumbUrls);
    els.results.setAttribute('aria-busy', 'false');
    // An open dialog can now preview unknown segments and data after the end, and clean.
    if (dialog.isOpen && state.dialogFile === file) dialog.update(fileRequestText());
  }

  /* ------------------------------------------------------------------ *
   * Privacy: hidden data and removing metadata
   * ------------------------------------------------------------------ */
  /** Hidden data and thumbnail comparisons: in the worker, or on the page's thread. */
  async function checkHidden(file, result) {
    const inWorker = await analyzer.hidden(file, result.thumbnails);
    const hidden = inWorker ? inWorker.hidden : await window.PixelPeekHidden.scanHidden(file);
    let thumbnails = inWorker ? inWorker.thumbnails : null;
    // A worker without a canvas (Safari before 16.4) can't compare them, so the page does.
    const scope = !thumbnails && result.thumbnails.length ? pageScope() : null;
    if (scope) thumbnails = await Pixels.compareThumbnails(scope, file, result.thumbnails);
    return { hidden, thumbnails };
  }

  /**
   * What the page decodes and samples images with: its OffscreenCanvas, or a
   * canvas element in browsers without one (Safari before 16.4). Null if neither works.
   */
  function pageScope() {
    if (Pixels.canSampleBlob(window)) return window;
    if (typeof window.createImageBitmap !== 'function') return null;
    function PageCanvas(width, height) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.convertToBlob = ({ type } = {}) => new Promise((resolve) => canvas.toBlob(resolve, type));
      return canvas;
    }
    return { Blob: window.Blob, createImageBitmap: (...args) => window.createImageBitmap(...args), OffscreenCanvas: PageCanvas };
  }

  function releaseThumbnails() {
    state.thumbUrls.forEach((u) => URL.revokeObjectURL(u));
    state.thumbUrls = [];
  }

  /** The first report, while the hidden-data checks run. */
  function startPrivacy(file, result) {
    state.result = result;
    state.checks = {};
    state.cleaned = null;
    releaseThumbnails();
    state.thumbUrls = result.thumbnails.map((t) => URL.createObjectURL(new Blob([t.bytes], { type: t.mime || 'image/jpeg' })));
    Render.renderPrivacy(Privacy.privacyReport(result));
    els.hiddenData.replaceChildren();
  }

  /** The parts of the dialog's request that change while the file's checks run. */
  function fileRequestText() {
    const result = state.result;
    const why = Clean.notCleanable(result.kind, result.format);
    const checking = state.checks.hidden === undefined;
    return {
      note: why ? `${why}.` : null,
      blocked: why ? `${why}.` : checking ? 'Checking the file for hidden data first…' : null,
      describe: (options) => Clean.previewRemoval(result, options, state.checks).text,
    };
  }

  /** Open the Remove metadata dialog for the file shown, with `preset` chosen if given. */
  function openCleanDialog(opener, preset = null) {
    const file = state.file;
    if (!file || !state.result) return;
    state.dialogFile = file;
    dialog.open({ opener, mode: 'file', preset, ...fileRequestText(), run: (options, ui) => cleanCurrent(file, options, ui) });
  }

  /** Clean the file, download the copy, and show what was removed in the dialog. */
  async function cleanCurrent(file, options, ui) {
    const token = state.token;
    ui.status('Removing metadata…');
    let cleaned;
    try {
      cleaned = await analyzer.clean(file, options);
      if (!cleaned) cleaned = await Clean.cleanFile(new Uint8Array(await file.arrayBuffer()), options);
    } catch (err) {
      if (token !== state.token) return;
      ui.status(err.name === 'CleanRefused' ? err.message : `The file couldn't be cleaned (${err.message}).`);
      return;
    }
    if (token !== state.token) return;
    const blob = new Blob([cleaned.bytes], { type: state.result.mime });
    const name = Clean.cleanName(file.name);
    state.cleaned = { blob, name };
    downloadBlob(blob, name);
    ui.status(`Downloaded ${name}.`);
    const fromBatch = !els.backBtn.hidden;
    ui.result({
      removed: cleaned.removed,
      saved: cleaned.saved,
      onDownload: () => downloadBlob(blob, name),
      // The cleaned file, read again from scratch, so its report shows what really is in it.
      onViewReport: () => handleFile(new File([blob], name, { type: blob.type, lastModified: Date.now() }), { fromBatch }),
    });
  }

  /** The offline map for this file's GPS data: built once per file, kept across re-renders. */
  function gpsMap(gps) {
    if (!window.PixelPeekMap) return null;
    if (!state.map || state.map.gps !== gps) state.map = { gps, element: window.PixelPeekMap.createMap(gps) };
    return state.map.element;
  }

  /** The GPS notice's button: the dialog, with Remove location only chosen. */
  function goRemoveLocation(e) {
    openCleanDialog(e && e.currentTarget, 'location');
  }

  /** Render the results; `pixels` is undefined while they are still being checked. */
  function showResults(file, result, preview, pixels, pasted) {
    const model = buildModel(file, result, preview, pixels, { pasted });
    state.exportData = buildExport(file, result, model, pixels);
    els.resultsTitle.textContent = file.name;
    els.resultsMeta.textContent = `${result.format} image · processed locally`;
    renderPreviewBadges(result, model, file);
    renderSummary(file, result, model);
    renderWarnings(result, file);
    renderCards(file, result, model, pixels);
  }

  /** Clear the results of the file shown, without showing the start page. */
  function leaveResults() {
    state.token++;
    state.file = null;
    state.exportData = null;
    state.map = null;
    releasePreview();
    els.cards.replaceChildren();
    els.summaryBody.replaceChildren();
    els.warnings.replaceChildren();
    els.results.hidden = true;
    els.results.setAttribute('aria-busy', 'false');
    releaseThumbnails();
    state.result = null;
    state.cleaned = null;
    if (state.busy) {
      analyzer.cancel();
      stopProgress();
    }
  }

  /** From a file's results back to the list of files. */
  function backToList() {
    leaveResults();
    els.backBtn.hidden = true;
    batch.show();
    announce('Back to the list of files.');
  }

  function reset(message = 'Image removed. You can upload another image.') {
    batch.reset({ quiet: true });
    els.backBtn.hidden = true;
    leaveResults();
    els.uploadSection.hidden = false;
    els.intro.hidden = false;
    clearError();
    els.browseBtn.focus();
    announce(message);
  }

  function openPicker() {
    if (!state.busy && !batch.busy) els.fileInput.click();
  }

  /* ------------------------------------------------------------------ *
   * Several files: the work batch-ui.js needs done
   * ------------------------------------------------------------------ */
  /** Analyze a file of a batch: in the worker, or on the page's thread in slices. */
  async function readForBatch(file, isCancelled) {
    try {
      const result = await analyzer.analyze(file);
      if (result) return result;
    } catch (err) {
      if (err.name !== 'WorkerFailed') throw err;
    }
    let since = performance.now();
    const pause = () => {
      if (isCancelled()) throw new MD.AnalysisCancelled();
      if (performance.now() - since < SLICE_MS) return undefined;
      return yieldToPage().then(() => {
        since = performance.now();
      });
    };
    const { buffer } = await window.PixelPeekReader.readForAnalysis(file, { isCancelled, pause });
    return MD.analyze(buffer, { pause });
  }

  const dialog = window.PixelPeekCleanDialog.create();

  const batch = window.PixelPeekBatchUi.create({
    dialog,
    read: readForBatch,
    hidden: async (file) => {
      const inWorker = await analyzer.hidden(file, []);
      return inWorker ? inWorker.hidden : window.PixelPeekHidden.scanHidden(file);
    },
    thumbnail: (file) => analyzer.thumbnail(file),
    clean: async (file, options) => (await analyzer.clean(file, options)) || Clean.cleanFile(new Uint8Array(await file.arrayBuffer()), options),
    cancelWork: () => analyzer.cancel(),
    open: (file) => handleFile(file, { fromBatch: true }),
    download: downloadBlob,
    pickFiles: openPicker,
    reset: () => reset('Files removed. You can upload other images.'),
  });

  /* ------------------------------------------------------------------ *
   * Layout: which cards are open, remembered (names only, see settings.js)
   * ------------------------------------------------------------------ */
  let openCards = new Set(Settings.loadCards(store));
  Render.setLayout({
    isOpen: (key) => openCards.has(key),
    toggled(key, open) {
      if (open) openCards.add(key);
      else openCards.delete(key);
      Settings.saveCards(store, [...openCards]);
    },
  });

  function setAllCards(open) {
    openCards = new Set(open ? Settings.CARDS : []);
    Settings.saveCards(store, [...openCards]);
    Render.setAllCards(open);
    announce(open ? 'All cards expanded.' : 'All cards collapsed.');
  }

  /** Back to the default cards and columns. */
  function resetLayout() {
    Settings.resetLayout(store);
    openCards = new Set(Settings.loadCards(store));
    Render.setAllCards((key) => openCards.has(key));
    batch.resetColumns();
    announce('Layout reset: the privacy report, summary, basic information and GPS are open, and every column is shown.');
  }

  /* ------------------------------------------------------------------ *
   * Event wiring
   * ------------------------------------------------------------------ */
  function hasFiles(e) {
    return e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  }

  function init() {
    els.browseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openPicker();
    });
    els.dropzone.addEventListener('click', (e) => {
      if (e.target === els.fileInput || e.target.closest('button, a')) return;
      openPicker();
    });
    els.fileInput.addEventListener('change', () => {
      const files = Array.from(els.fileInput.files || []);
      // Browsers report a choice only when it changes: without clearing, the same file couldn't be picked again.
      els.fileInput.value = '';
      handleFiles(files);
    });
    els.backBtn.addEventListener('click', backToList);
    els.replaceBtn.addEventListener('click', openPicker);
    els.removeBtn.addEventListener('click', () => reset());
    els.errorDismiss.addEventListener('click', clearError);
    Render.setHandlers({ removeLocation: goRemoveLocation, gpsMap });
    els.openCleanBtn.addEventListener('click', () => openCleanDialog(els.openCleanBtn));
    Render.collapsible($('#privacy-card'), 'privacy');
    Render.collapsible($('#card-summary'), 'summary');
    els.expandAllBtn.addEventListener('click', () => setAllCards(true));
    els.collapseAllBtn.addEventListener('click', () => setAllCards(false));
    els.resetLayoutBtn.addEventListener('click', resetLayout);
    els.cancelBtn.addEventListener('click', cancel);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.busy) {
        e.preventDefault();
        cancel();
      } else if (e.key === 'Escape' && batch.busy) {
        e.preventDefault();
        batch.cancel();
      }
    });
    els.brand.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; // a new tab or window
      e.preventDefault();
      reset(state.file ? undefined : 'Ready for an image.');
    });

    els.copyJsonBtn.addEventListener('click', async () => {
      if (!state.exportData) return;
      const ok = await copyText(JSON.stringify(state.exportData, null, 2));
      if (ok) {
        flashCopied(els.copyJsonBtn.querySelector('.btn-icon') ? els.copyJsonBtn.querySelector('.btn-icon') : els.copyJsonBtn);
        toast('All metadata copied as JSON');
        announce('All metadata copied to clipboard as JSON');
      } else {
        toast('Copy failed – your browser blocked clipboard access', 'error');
      }
    });

    els.downloadJsonBtn.addEventListener('click', () => {
      if (!state.exportData || !state.file) return;
      downloadJson(state.exportData, exportFileName(state.file.name));
      toast('Metadata JSON downloaded');
    });

    const themeInputs = [...document.querySelectorAll('#theme-switch input')];
    for (const input of themeInputs) {
      input.checked = input.value === window.PixelPeekTheme.get();
      input.addEventListener('change', () => window.PixelPeekTheme.set(input.value));
    }

    // Window-wide drag & drop (works on the landing page and the results view).
    let dragDepth = 0;
    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      els.dragOverlay.hidden = false;
      els.dropzone.classList.add('is-dragover');
    });
    window.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    window.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        els.dragOverlay.hidden = true;
        els.dropzone.classList.remove('is-dragover');
      }
    });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      els.dragOverlay.hidden = true;
      els.dropzone.classList.remove('is-dragover');
      handleFiles(e.dataTransfer.files);
    });

    // Paste an image from the clipboard (Ctrl/Cmd + V).
    document.addEventListener('paste', (e) => {
      const items = e.clipboardData ? Array.from(e.clipboardData.files || []) : [];
      const images = items.filter((f) => f.type.startsWith('image/'));
      if (images.length) {
        e.preventDefault();
        handleFiles(images, { pasted: true });
      }
    });
  }

  /** The "Inspect several files" shortcut: the start page, ready for several files. */
  function prepareBatch() {
    if (!els.uploadSection.hidden) clearError();
    else reset('Ready for several images.');
    els.dropzoneBatch.hidden = false;
    els.browseBtn.focus();
  }

  if (!MD) {
    showError('The metadata module failed to load. Make sure assets/js/metadata.js is present next to assets/js/app.js.');
    return;
  }
  init();
  window.PixelPeekPwaView.init({
    // Files opened with the installed app go through the same checks as an upload.
    openFiles: (files) => handleFiles(files),
    prepareBatch,
    hasOpenFiles: () => !!state.file || batch.active,
    announce,
  });
})();
