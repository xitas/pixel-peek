'use strict';
/* The worker's messages, its job ids and its fallback, with the real worker source run in a VM. */
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const { FakeWorker, tick } = require('../helpers/fake-worker.js');
const MD = require('../helpers/load.js').metadata();
require('../../assets/js/pixels.js');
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
  it('analyzes in the worker with steps, moving the buffer without a copy', async () => {
    const a = analyzer();
    assert.equal(await a.ready(), true);
    const buffer = Uint8Array.from(png()).buffer;
    const steps = [];
    const result = await a.analyze(buffer, (s) => steps.push(s));
    assert.equal(buffer.byteLength, 0, 'the buffer was transferred');
    assert.deepEqual(result, await MD.analyze(Uint8Array.from(png()).buffer));
    assert.deepEqual(steps, ['structure', 'icc', 'text', 'exif']);
    assert.deepEqual(Object.keys(FakeWorker.started[0].received[0]).sort(), ['buffer', 'id', 'type']);
  });

  it('passes errors on by name', async () => {
    const a = analyzer();
    await assert.rejects(a.analyze(new Uint8Array(20).buffer), { name: 'UnsupportedFormatError', message: /doesn't look like a supported image/ });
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
    const first = a.analyze(Uint8Array.from(png()).buffer);
    const firstId = a.lastId;
    await tick(); // the first job is now running in the worker
    const second = a.analyze(Uint8Array.from(I.gif()).buffer);
    assert.equal(a.lastId, firstId + 1);
    await assert.rejects(first, { name: 'JobCancelled' });
    assert.equal((await second).format, 'GIF');
    assert.equal(FakeWorker.started.length, 2, 'the busy worker was replaced');
    assert.equal(FakeWorker.started[0].terminated, true);
  });

  it('does not replace an idle worker for a job that replaces one still waiting', async () => {
    const a = analyzer();
    await a.ready();
    const first = a.analyze(Uint8Array.from(png()).buffer);
    const second = a.analyze(Uint8Array.from(I.gif()).buffer);
    await assert.rejects(first, { name: 'JobCancelled' });
    assert.equal((await second).format, 'GIF');
    assert.equal(FakeWorker.started.length, 1);
  });

  it('ignores replies for other ids', async () => {
    const a = analyzer();
    await a.ready();
    const job = a.analyze(Uint8Array.from(png()).buffer);
    const w = FakeWorker.started[0];
    w.emit('message', { data: { id: a.lastId - 1, type: 'result', result: 'old' } });
    w.emit('message', { data: { id: a.lastId + 1, type: 'result', result: 'future' } });
    assert.equal((await job).format, 'PNG');
  });

  it('cancel stops the job and has a fresh worker ready', async () => {
    const a = analyzer();
    await a.ready();
    const job = a.analyze(Uint8Array.from(png()).buffer);
    a.cancel();
    await assert.rejects(job, { name: 'JobCancelled' });
    assert.equal((await a.analyze(Uint8Array.from(I.gif()).buffer)).format, 'GIF');
    a.cancel();
    a.cancel(); // with nothing running, nothing happens
  });

  it('cancels a job that is still waiting for the worker to start', async () => {
    const a = analyzer();
    const job = a.analyze(Uint8Array.from(png()).buffer);
    a.cancel();
    await assert.rejects(job, { name: 'JobCancelled' });
  });
});

describe('worker: fallback', () => {
  it('resolves null when no worker can start, so the page parses itself', async () => {
    assert.equal(await WK.createAnalyzer({ scope: { ...scope, Worker: undefined } }).analyze(new ArrayBuffer(8)), null);
    FakeWorker.failToStart = true;
    const a = analyzer();
    const buffer = Uint8Array.from(png()).buffer;
    assert.equal(await a.analyze(buffer), null);
    assert.equal(buffer.byteLength > 0, true, 'the buffer is still there');
    const silent = class extends FakeWorker { emit() {} };
    assert.equal(await WK.createAnalyzer({ scope: { ...scope, Worker: silent }, timeout: 50 }).ready(), false, 'no answer in time');
  });

  it('rejects the job when the worker fails while running it', async () => {
    const a = analyzer();
    await a.ready();
    const job = a.analyze(Uint8Array.from(png()).buffer);
    await tick();
    FakeWorker.started[0].emit('error', { message: 'out of memory' });
    await assert.rejects(job, { name: 'WorkerFailed' });
    await tick();
    assert.equal((await a.analyze(Uint8Array.from(I.gif()).buffer)).format, 'GIF', 'a new worker takes over');
  });
});
