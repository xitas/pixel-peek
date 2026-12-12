'use strict';
/*
 * Runs analyze() in a worker with a time limit and a heap cap, and records
 * how much memory the process gained. The worker's own limits don't cover
 * file buffers, so that gain is what catches copied or inflated data.
 */
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const ENTRY = path.join(__dirname, '..', 'slow', 'fuzz-worker.js');

function limitedWorker({ timeoutMs }) {
  let worker = null;
  let id = 0;
  const start = () => {
    worker = new Worker(ENTRY, { resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 } });
  };
  start();

  /** @returns {Promise<{ ok: boolean, error?: string, ms: number, gainedMb: number }>} */
  async function run(data) {
    const my = ++id;
    const copy = Uint8Array.from(data);
    const base = process.memoryUsage.rss();
    let peak = base;
    const sampler = setInterval(() => { peak = Math.max(peak, process.memoryUsage.rss()); }, 5);
    const began = performance.now();
    const result = await new Promise((resolve) => {
      const done = (r) => {
        clearTimeout(timer);
        worker.off('message', onMessage);
        worker.off('error', onError);
        resolve(r);
      };
      const onMessage = (msg) => msg.id === my && done(msg);
      const onError = (err) => done({ ok: false, error: `worker error: ${err.message}`, dead: true });
      const timer = setTimeout(() => done({ ok: false, error: `no result within ${timeoutMs} ms (hang?)`, dead: true }), timeoutMs);
      worker.on('message', onMessage);
      worker.on('error', onError);
      worker.postMessage({ id: my, data: copy.buffer }, [copy.buffer]);
    });
    clearInterval(sampler);
    if (result.dead) {
      await worker.terminate();
      start();
    }
    return { ...result, ms: performance.now() - began, gainedMb: Math.round((peak - base) / 1048576) };
  }

  return { run, stop: () => worker.terminate() };
}

module.exports = { limitedWorker };
