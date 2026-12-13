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
  const {
    toHex, validateFile, buildModel, buildExport, hasExif, plural, exportFileName
  } = window.PixelPeekView;
  const {
    h, toast, announce, copyText, flashCopied, renderSummary, renderCards, renderPreviewBadges, renderWarnings
  } = window.PixelPeekRender;

  const PREVIEW_TIMEOUT = 15000;
  const ANALYSIS_MAX_SIDE = 256;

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
    summaryBody: $('#summary-body'),
    warnings: $('#warnings'),
    cards: $('#cards'),
    copyJsonBtn: $('#copy-json-btn'),
    downloadJsonBtn: $('#download-json-btn'),
    loading: $('#loading'),
    loadingText: $('#loading-text'),
    dragOverlay: $('#drag-overlay'),
  };

  const state = {
    token: 0,
    file: null,
    objectUrl: null,
    exportData: null,
    busy: false,
  };

  /* ------------------------------------------------------------------ *
   * Feedback: loading and errors
   * ------------------------------------------------------------------ */
  function setLoading(on, text) {
    state.busy = on;
    els.loading.hidden = !on;
    document.body.setAttribute('aria-busy', on ? 'true' : 'false');
    if (text) els.loadingText.textContent = text;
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
  function loadPreview(url) {
    return new Promise((resolve) => {
      const img = els.previewImg;
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        img.onload = img.onerror = null;
        resolve({ ok, width: ok ? img.naturalWidth : null, height: ok ? img.naturalHeight : null });
      };
      const timer = setTimeout(() => finish(false), PREVIEW_TIMEOUT);
      img.onload = () => finish(img.naturalWidth > 0);
      img.onerror = () => finish(false);
      img.src = url;
    });
  }

  function analyzePixels(img) {
    try {
      const w = img.naturalWidth;
      const hgt = img.naturalHeight;
      if (!w || !hgt) return null;
      const scale = Math.min(1, ANALYSIS_MAX_SIDE / Math.max(w, hgt));
      const cw = Math.max(1, Math.round(w * scale));
      const ch = Math.max(1, Math.round(hgt * scale));
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, cw, ch);
      const data = ctx.getImageData(0, 0, cw, ch).data;
      let r = 0, g = 0, b = 0, a = 0;
      let transparent = false;
      let grayscale = true;
      for (let i = 0; i < data.length; i += 4) {
        const alpha = data[i + 3];
        if (alpha < 255) transparent = true;
        if (alpha > 0) {
          const wgt = alpha / 255;
          r += data[i] * wgt;
          g += data[i + 1] * wgt;
          b += data[i + 2] * wgt;
          a += wgt;
          if (grayscale && (Math.abs(data[i] - data[i + 1]) > 3 || Math.abs(data[i + 1] - data[i + 2]) > 3)) grayscale = false;
        }
      }
      canvas.width = canvas.height = 0; // release memory
      return {
        sampleSize: `${cw} × ${ch} px`,
        wholeImage: cw === w && ch === hgt,
        transparent,
        grayscale,
        average: a > 0 ? toHex(r / a, g / a, b / a) : null,
      };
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

  async function handleFile(file, { pasted = false } = {}) {
    clearError();
    const problem = validateFile(file);
    if (problem) {
      showError(problem);
      return;
    }

    const token = ++state.token;
    setLoading(true, `Reading metadata from ${file.name}…`);
    // Let the loading indicator paint before heavy work starts.
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

    let result;
    try {
      // Only the parts of the file the parsers need (see reader.js).
      const { buffer } = await window.PixelPeekReader.readForAnalysis(file);
      if (token !== state.token) return;
      result = await MD.analyze(buffer);
    } catch (err) {
      if (token !== state.token) return;
      setLoading(false);
      const message = err instanceof MD.UnsupportedFormatError ? err.message : `Couldn't read "${file.name}": ${err && err.message ? err.message : 'unknown error'}.`;
      showError(message);
      return;
    }
    if (token !== state.token) return;

    releasePreview();
    state.objectUrl = URL.createObjectURL(file);
    els.previewFrame.hidden = false;
    els.previewFallback.hidden = true;
    const preview = await loadPreview(state.objectUrl);
    if (token !== state.token) return;

    const pixels = preview.ok ? analyzePixels(els.previewImg) : null;
    if (!preview.ok) {
      els.previewFrame.hidden = true;
      els.previewFallback.hidden = false;
    }
    els.previewImg.alt = `Preview of ${file.name}`;

    const model = buildModel(file, result, preview, pixels, { pasted });
    state.file = file;
    state.exportData = buildExport(file, result, model, pixels);

    els.resultsTitle.textContent = file.name;
    els.resultsMeta.textContent = `${result.format} image · processed locally`;
    renderPreviewBadges(result, model, file);
    renderSummary(file, result, model);
    renderWarnings(result, file);
    renderCards(file, result, model, pixels);

    els.uploadSection.hidden = true;
    els.intro.hidden = true;
    els.results.hidden = false;
    setLoading(false);
    els.resultsTitle.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: scrollBehavior() });
    announce(`Metadata loaded for ${file.name}. ${hasExif(result) ? `${plural(result.exif.tagCount, 'EXIF tag')} found.` : 'No EXIF metadata found.'}`);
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
    els.uploadSection.hidden = false;
    els.intro.hidden = false;
    clearError();
    setLoading(false);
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
