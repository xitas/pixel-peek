'use strict';
/* The worker's messages, its job ids and its fallback, with the real worker source run in a VM. */
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const { FakeWorker, tick } = require('../helpers/fake-worker.js');
const MD = require('../helpers/load.js').metadata();
require('../../assets/js/reader.js');
require('../../assets/js/pixels.js');
require('../../assets/js/clean/clean.js'); // and, through it, the cleaners and hidden.js
const WK = require('../../assets/js/worker.js');

const scope = { ...globalThis, Worker: FakeWorker, Blob, URL, PixelPeekMetadata: MD };
for (const name of WK.MODULES) scope[name] = globalThis[name];
const analyzer = (options) => WK.createAnalyzer({ scope, ...options });
const png = () => I.png({ before: [I.P.iccp('n', I.icc()), I.P.text('a', 'b'), I.P.exif(I.cameraExif())] });

beforeEach(() => {
  FakeWorker.started = [];
  FakeWorker.failToStart = false;
  FakeWorker.withPixels = null;
});

describe('worker: source', () => {
  it('holds every module the parsers need, in load order', () => {
    const source = WK.workerSource(scope);
    let last = -1;
    for (const name of WK.MODULES) {
      const at = source.indexOf(`global.${name} = api;`);
      assert.ok(at > last, name);
      last = at;
    }
    assert.ok(source.trimEnd().endsWith('(self);'));
    assert.doesNotMatch(source, /require\(['"]\.\/view|document\.|importScripts|fetch\(/);
  });
});

describe('worker: messages', () => {
  it('reads and analyzes a file in the worker, with progress and steps', async () => {
    const a = analyzer();
    assert.equal(await a.ready(), true);
    const file = new Blob([png()]);
    const steps = [];
    const progress = [];
    const result = await a.analyze(file, { onStep: (s) => steps.push(s), onProgress: (done, total) => progress.push([done, total]) });
    assert.deepEqual(result, await MD.analyze(Uint8Array.from(png()).buffer));
    assert.deepEqual(steps, ['structure', 'icc', 'text', 'exif']);
    assert.deepEqual(progress, [[file.size, file.size]]);
    const sent = FakeWorker.started[0].received[0];
    assert.deepEqual(Object.keys(sent).sort(), ['file', 'id', 'type']);
    assert.equal(sent.file, file, 'the page passes the file itself, not its bytes; the worker reads them');
  });

  it('passes errors on by name', async () => {
    const a = analyzer();
    await assert.rejects(a.analyze(new Blob([new Uint8Array(20)])), { name: 'UnsupportedFormatError', message: /doesn't look like a supported image/ });
  });

  it('checks pixels where the worker can, and says when it can not', async () => {
    assert.equal(await analyzer().pixels(new Blob(['x'])), null);
    FakeWorker.withPixels = {
      createImageBitmap: async () => ({ width: 2, height: 1, close() {} }),
      OffscreenCanvas: class {
        getContext() {
          return { drawImage() {}, getImageData: () => ({ data: Uint8ClampedArray.of(9, 9, 9, 255, 9, 9, 9, 255) }) };
        }
      },
    };
    assert.deepEqual(await analyzer().pixels(new Blob(['x'])), { pixels: { sampleSize: '2 × 1 px', wholeImage: true, transparent: false, grayscale: true, average: '#090909' } });
  });
});

describe('worker: job ids', () => {
  it('gives every job a higher id, and a newer job replaces the running one', async () => {
    const a = analyzer();
    await a.ready();
    const first = a.analyze(new Blob([png()]));
    const firstId = a.lastId;
    await tick(); // the first job is now running in the worker
    const second = a.analyze(new Blob([I.gif()]));
    assert.equal(a.lastId, firstId + 1);
    await assert.rejects(first, { name: 'JobCancelled' });
    assert.equal((await second).format, 'GIF');
    assert.equal(FakeWorker.started.length, 2, 'the busy worker was replaced');
    assert.equal(FakeWorker.started[0].terminated, true);
  });

  it('does not replace an idle worker for a job that replaces one still waiting', async () => {
    const a = analyzer();
    await a.ready();
    const first = a.analyze(new Blob([png()]));
    const second = a.analyze(new Blob([I.gif()]));
    await assert.rejects(first, { name: 'JobCancelled' });
    assert.equal((await second).format, 'GIF');
    assert.equal(FakeWorker.started.length, 1);
  });

  it('ignores replies for other ids', async () => {
    const a = analyzer();
    await a.ready();
    const job = a.analyze(new Blob([png()]));
    const w = FakeWorker.started[0];
    w.emit('message', { data: { id: a.lastId - 1, type: 'result', result: 'old' } });
    w.emit('message', { data: { id: a.lastId + 1, type: 'result', result: 'future' } });
    assert.equal((await job).format, 'PNG');
  });

  it('cancel stops the job and has a fresh worker ready', async () => {
    const a = analyzer();
    await a.ready();
    const job = a.analyze(new Blob([png()]));
    a.cancel();
    await assert.rejects(job, { name: 'JobCancelled' });
    assert.equal((await a.analyze(new Blob([I.gif()]))).format, 'GIF');
    a.cancel();
    a.cancel(); // with nothing running, nothing happens
  });

  it('cancels a job that is still waiting for the worker to start', async () => {
    const a = analyzer();
    const job = a.analyze(new Blob([png()]));
    a.cancel();
    await assert.rejects(job, { name: 'JobCancelled' });
  });
});

describe('worker: fallback', () => {
  it('resolves null when no worker can start, so the page parses itself', async () => {
    assert.equal(await WK.createAnalyzer({ scope: { ...scope, Worker: undefined } }).analyze(new Blob([png()])), null);
    FakeWorker.failToStart = true;
    assert.equal(await analyzer().analyze(new Blob([png()])), null);
    const silent = class extends FakeWorker { emit() {} };
    assert.equal(await WK.createAnalyzer({ scope: { ...scope, Worker: silent }, timeout: 50 }).ready(), false, 'no answer in time');
  });

  it('rejects the job when the worker fails while running it', async () => {
    const a = analyzer();
    await a.ready();
    const job = a.analyze(new Blob([png()]));
    await tick();
    FakeWorker.started[0].emit('error', { message: 'out of memory' });
    await assert.rejects(job, { name: 'WorkerFailed' });
    await tick();
    assert.equal((await a.analyze(new Blob([I.gif()]))).format, 'GIF', 'a new worker takes over');
  });
});

describe('worker: hidden data and cleaning', () => {
  it('scans for hidden data in the worker', async () => {
    const a = analyzer();
    const file = new Blob([png(), 'trailing text']);
    const { hidden, thumbnails } = await a.hidden(file, []);
    assert.deepEqual(hidden.trailing, { offset: png().length, size: 13, type: 'text' });
    assert.equal(thumbnails, null, 'nothing to compare');
  });

  it('sends each thumbnail with its type, and makes list thumbnails only where images decode', async () => {
    const a = analyzer();
    await a.hidden(new Blob([png()]), [{ source: 'AVIF', bytes: Uint8Array.of(1, 2), mime: 'image/avif' }]);
    const sent = FakeWorker.started[0].received.find((m) => m.type === 'hidden');
    assert.deepEqual(sent.thumbnails, [{ source: 'AVIF', bytes: Uint8Array.of(1, 2), mime: 'image/avif' }]);
    assert.equal(await a.thumbnail(new Blob([png()])), null, 'this worker has no image decoder');
  });

  it('cleans in the worker and moves the bytes back without a copy', async () => {
    const a = analyzer();
    const file = new Blob([I.jpeg([I.J.exif(I.cameraExif({ thumbnail: Uint8Array.of(0xff, 0xd8, 0xff, 0xd9) })), I.J.com('note'), I.J.sof()])]);
    const options = Object.fromEntries(globalThis.PixelPeekClean.ALL.map((k) => [k, k === 'text']));
    const cleaned = await a.clean(file, options);
    assert.ok(cleaned.bytes instanceof Uint8Array);
    assert.deepEqual(cleaned.removed, ['EXIF: ImageDescription', 'EXIF: XPKeywords', 'EXIF: UserComment', 'JPEG comment (8 bytes)']);
    assert.equal(cleaned.saved, file.size - cleaned.bytes.length);
    assert.ok(cleaned.saved >= 8);
  });

  it('passes a refusal on by name', async () => {
    const a = analyzer();
    const tiff = new Blob([I.tiff({ ifd0: [{ tag: 0x0100, type: I.T.SHORT, value: 1 }] })]);
    await assert.rejects(a.clean(tiff, globalThis.PixelPeekClean.optionsFor()), { name: 'CleanRefused', message: /TIFF/ });
  });
});

