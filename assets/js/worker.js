/*!
 * PixelPeek – worker.js
 *
 * Reads, parses and checks the pixels of a file in a Web Worker, so the
 * page never freezes, however large or hostile the file.
 *
 * How the worker starts: a page opened from file:// may not load a worker
 * script file, and the page's Content-Security-Policy blocks fetching one.
 * So the worker is built from a Blob holding the source of the parser
 * scripts the page has already loaded (their `moduleSource`), followed by
 * workerMain below, and started from that Blob's URL. This works from disk
 * and over http in Chrome, Edge and Firefox. The policy sets no worker-src,
 * script-src or default-src, and a Blob URL opens no network connection,
 * so it stays exactly as strict. If a worker can't start anyway, the
 * analyzer says so and the page parses on its own thread in small slices.
 *
 * Global: PixelPeekWorker (also module.exports in Node; no DOM).
 */
(function pixelPeekWorker(global) {
  'use strict';

  // The scripts the worker needs, in load order.
  const MODULES = [
    'PixelPeekBytes', 'PixelPeekTiff', 'PixelPeekExif', 'PixelPeekIcc', 'PixelPeekXmp', 'PixelPeekIptc',
    'PixelPeekIsobmff', 'PixelPeekJpeg', 'PixelPeekPng', 'PixelPeekGif', 'PixelPeekWebp', 'PixelPeekTiffFile',
    'PixelPeekHeif', 'PixelPeekMetadata', 'PixelPeekReader', 'PixelPeekPixels', 'PixelPeekHidden', 'PixelPeekCleanExif',
    'PixelPeekCleanXmp', 'PixelPeekCleanIptc', 'PixelPeekCleanJpeg', 'PixelPeekCleanPng', 'PixelPeekCleanWebp',
    'PixelPeekCleanGif', 'PixelPeekClean',
  ];
  const START_TIMEOUT = 5000;

  /**
   * The worker's side. Messages in: { id, type: 'analyze', file },
   * { id, type: 'pixels', file }, { id, type: 'thumbnail', file }, { id, type: 'hidden', file, thumbnails }
   * and { id, type: 'clean', file, options }. A File crosses to a worker as a reference,
   * so its bytes are never copied: the worker reads the slices it needs itself.
   * Messages out, with the same id: { type: 'progress', done, total } and
   * { type: 'step', step }, then { type: 'result', result } or
   * { type: 'error', error: { name, message } }; or { type: 'pixels', supported, pixels };
   * { type: 'thumbnail', blob } (a small PNG, or null); { type: 'hidden', hidden, thumbnails }; { type: 'cleaned', bytes, removed, saved }, whose
   * bytes are moved back without a copy.
   * It first posts { type: 'ready' }.
   */
  function workerMain(scope) {
    scope.addEventListener('message', async (event) => {
      const { type, id } = event.data || {};
      const reply = (message, transfer) => scope.postMessage({ id, ...message }, transfer || []);
      const fail = (err) => reply({ type: 'error', error: { name: err && err.name, message: err && err.message } });
      if (type === 'analyze') {
        try {
          const onProgress = (done, total) => reply({ type: 'progress', done, total });
          const { buffer } = await scope.PixelPeekReader.readForAnalysis(event.data.file, { onProgress });
          const result = await scope.PixelPeekMetadata.analyze(buffer, { onStep: (step) => reply({ type: 'step', step }) });
          reply({ type: 'result', result });
        } catch (err) {
          fail(err);
        }
      } else if (type === 'pixels') {
        const X = scope.PixelPeekPixels;
        if (!X.canSampleBlob(scope)) reply({ type: 'pixels', supported: false, pixels: null });
        else reply({ type: 'pixels', supported: true, pixels: await X.sampleBlob(scope, event.data.file) });
      } else if (type === 'thumbnail') {
        const X = scope.PixelPeekPixels;
        reply({ type: 'thumbnail', blob: X.canSampleBlob(scope) ? await X.thumbnailBlob(scope, event.data.file) : null });
      } else if (type === 'hidden') {
        try {
          const hidden = await scope.PixelPeekHidden.scanHidden(event.data.file);
          const X = scope.PixelPeekPixels;
          const thumbnails = event.data.thumbnails.length && X.canSampleBlob(scope) ? await X.compareThumbnails(scope, event.data.file, event.data.thumbnails) : null;
          reply({ type: 'hidden', hidden, thumbnails });
        } catch (err) {
          fail(err);
        }
      } else if (type === 'clean') {
        try {
          const bytes = new Uint8Array(await event.data.file.arrayBuffer());
          const cleaned = await scope.PixelPeekClean.cleanFile(bytes, event.data.options);
          const out = cleaned.bytes.buffer.byteLength === cleaned.bytes.length ? cleaned.bytes : cleaned.bytes.slice();
          reply({ type: 'cleaned', bytes: out, removed: cleaned.removed, saved: cleaned.saved }, [out.buffer]);
        } catch (err) {
          fail(err);
        }
      }
    });
    scope.postMessage({ type: 'ready' });
  }

  /** The worker's whole program: the parser modules, then workerMain. */
  function workerSource(scope) {
    const parts = MODULES.map((name) => `${scope[name].moduleSource}(self);`);
    parts.push(`(${workerMain})(self);`);
    return parts.join('\n');
  }

  class JobCancelled extends Error {
    constructor() {
      super('The job was cancelled or replaced by a newer one.');
      this.name = 'JobCancelled';
    }
  }

  /**
   * Starts the worker and runs jobs in it. Each job gets a new, higher id,
   * and only the newest counts: starting a job stops one still running (the
   * worker is replaced, which is immediate), and replies for any other id
   * are ignored.
   *
   * analyze() and pixels() resolve with null when no worker can run them,
   * so the caller does the work itself.
   */
  function createAnalyzer({ scope = global, timeout = START_TIMEOUT } = {}) {
    let url = null;
    let worker = null;
    let ready = null;
    let lastId = 0;
    let job = null;

    function onMessage(msg) {
      if (!job || !msg || msg.id !== job.id) return; // from a job that no longer counts
      if (msg.type === 'step' || msg.type === 'progress') {
        if (job.onUpdate) job.onUpdate(msg);
        return;
      }
      const finished = job;
      job = null;
      if (msg.type === 'error') finished.reject(Object.assign(new Error(msg.error.message), { name: msg.error.name }));
      else finished.resolve(msg);
    }

    function stop() {
      if (worker) worker.terminate();
      worker = null;
      ready = null;
      if (job) {
        job.reject(new JobCancelled());
        job = null;
      }
    }

    function start() {
      ready = new Promise((resolve) => {
        let timer = null;
        const done = (ok) => {
          clearTimeout(timer);
          resolve(ok);
        };
        try {
          url = url || scope.URL.createObjectURL(new scope.Blob([workerSource(scope)], { type: 'text/javascript' }));
          worker = new scope.Worker(url);
        } catch (err) {
          worker = null;
          resolve(false);
          return;
        }
        const own = worker;
        timer = setTimeout(() => done(false), timeout);
        own.addEventListener('message', (e) => {
          if (own !== worker) return;
          if (e.data && e.data.type === 'ready') done(true);
          else onMessage(e.data);
        });
        own.addEventListener('error', (e) => {
          if (e && e.preventDefault) e.preventDefault();
          if (own !== worker) return;
          done(false);
          // A worker that fails mid-job (out of memory, for example) is replaced.
          const failed = job;
          job = null;
          worker.terminate();
          worker = null;
          ready = null;
          if (failed) failed.reject(Object.assign(new Error('The background worker stopped.'), { name: 'WorkerFailed' }));
        });
      });
      return ready;
    }

    async function run(message, onUpdate) {
      if (job) stop();
      const id = ++lastId;
      const ok = await (ready || start());
      if (id !== lastId) throw new JobCancelled(); // a newer job started while this one waited
      if (!ok || !worker) return null;
      return new Promise((resolve, reject) => {
        job = { id, resolve, reject, onUpdate };
        worker.postMessage({ ...message, id });
      });
    }

    return {
      /** Resolves true once a worker runs, false if none can start. */
      ready: () => ready || start(),
      /**
       * The analyze() result for a File or Blob, read and parsed in the worker.
       * onStep(step) and onProgress(bytesRead, size) report how far it is.
       */
      analyze: (file, { onStep = null, onProgress = null } = {}) =>
        run({ type: 'analyze', file }, (msg) => {
          if (msg.type === 'step' && onStep) onStep(msg.step);
          if (msg.type === 'progress' && onProgress) onProgress(msg.done, msg.total);
        }).then((reply) => reply && reply.result),
      /** { pixels } (null if the image can't be decoded), or null if the worker can't check pixels. */
      pixels: (file) => run({ type: 'pixels', file }).then((reply) => (reply && reply.supported ? { pixels: reply.pixels } : null)),
      /**
       * { hidden, thumbnails }: the hidden-data scan, and the thumbnail comparisons
       * (null where the worker can't decode images). Null if no worker can run it.
       */
      hidden: (file, thumbnails) =>
        run({ type: 'hidden', file, thumbnails: thumbnails.map((t) => ({ source: t.source, bytes: t.bytes, mime: t.mime })) }).then((reply) => reply && { hidden: reply.hidden, thumbnails: reply.thumbnails }),
      /** A small PNG of the image for the file list, or null (can't be decoded, or no worker). */
      thumbnail: (file) => run({ type: 'thumbnail', file }).then((reply) => (reply ? reply.blob : null)),
      /** { bytes, removed, saved } for the cleaned file, or null if no worker can run it. Refusals reject as CleanRefused. */
      clean: (file, options) => run({ type: 'clean', file, options }).then((reply) => reply && { bytes: reply.bytes, removed: reply.removed, saved: reply.saved }),
      /** Stop the running job, if any, and have a fresh worker ready. */
      cancel() {
        lastId++;
        if (job) stop();
      },
      get lastId() {
        return lastId;
      },
    };
  }

  const api = {
    MODULES, START_TIMEOUT, JobCancelled, workerMain, workerSource, createAnalyzer,
  };

  // A worker can't load script files from file://, so it is built from this source (see above).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekWorker})` });

  global.PixelPeekWorker = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
