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
    loadingStep: $('#loading-step'),
    loadingProgress: $('#loading-progress'),
    cancelBtn: $('#cancel-btn'),
    dragOverlay: $('#drag-overlay'),
  };

  const state = {
    token: 0,
    file: null,
    objectUrl: null,
    parsedIn: null,
    progressTimer: null,
    returnFocus: null,
    exportData: null,
    busy: false,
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
    if (step !== 'read') els.loadingProgress.removeAttribute('value'); // parsing has no measurable share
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
  const yieldToPage = () =>
    window.scheduler && typeof window.scheduler.yield === 'function' ? window.scheduler.yield() : new Promise((resolve) => setTimeout(resolve, 0));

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
    // Only the parts of the file the parsers need (see reader.js).
    const read = () =>
      window.PixelPeekReader.readForAnalysis(file, {
        isCancelled: () => token !== state.token,
        onProgress: (done, total) => token === state.token && showBytes(done, total),
      });
    let { buffer } = await read();
    if (token !== state.token) return null;
    try {
      const result = await analyzer.analyze(buffer, onStep); // the buffer moves to the worker
      if (result) {
        state.parsedIn = 'worker';
        return result;
      }
    } catch (err) {
      if (err.name !== 'WorkerFailed') throw err;
      ({ buffer } = await read()); // the buffer went to the worker that stopped
    }
    state.parsedIn = 'page';
    return MD.analyze(buffer, { onStep, pause: slicer(token) });
  }

  async function handleFile(file, { pasted = false } = {}) {
    clearError();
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
    els.results.setAttribute('aria-busy', 'false');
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

  function reset(message = 'Image removed. You can upload another image.') {
    state.token++;
    state.file = null;
    state.exportData = null;
    releasePreview();
    els.cards.replaceChildren();
    els.summaryBody.replaceChildren();
    els.warnings.replaceChildren();
    els.results.hidden = true;
    els.results.setAttribute('aria-busy', 'false');
    els.uploadSection.hidden = false;
    els.intro.hidden = false;
    clearError();
    if (state.busy) {
      analyzer.cancel();
      stopProgress();
    }
    els.browseBtn.focus();
    announce(message);
  }

  function openPicker() {
    if (!state.busy) els.fileInput.click();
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
      const file = els.fileInput.files && els.fileInput.files[0];
      // Browsers report a choice only when it changes: without clearing, the same file couldn't be picked again.
      els.fileInput.value = '';
      if (file) handleFile(file);
    });
    els.replaceBtn.addEventListener('click', openPicker);
    els.removeBtn.addEventListener('click', () => reset());
    els.errorDismiss.addEventListener('click', clearError);
    els.cancelBtn.addEventListener('click', cancel);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.busy) {
        e.preventDefault();
        cancel();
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
      const files = e.dataTransfer.files;
      if (files.length > 1) toast('Multiple files dropped – inspecting the first one');
      if (files.length) handleFile(files[0]);
    });

    // Paste an image from the clipboard (Ctrl/Cmd + V).
    document.addEventListener('paste', (e) => {
      const items = e.clipboardData ? Array.from(e.clipboardData.files || []) : [];
      const img = items.find((f) => f.type.startsWith('image/'));
      if (img) {
        e.preventDefault();
        handleFile(img, { pasted: true });
      }
    });
  }

  if (!MD) {
    showError('The metadata module failed to load. Make sure assets/js/metadata.js is present next to assets/js/app.js.');
    return;
  }
  init();
})();
