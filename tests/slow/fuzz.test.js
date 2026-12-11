'use strict';
/*
 * Fuzzes analyze() with deterministically damaged corpus files. Each input
 * runs in a memory-capped worker with a time limit, so a crash, hang or
 * unbounded allocation fails the test instead of stalling it.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const I = require('../helpers/images.js');
const { corpus } = require('../helpers/corpus.js');

const MUTATIONS_PER_SEED = 400;
const PER_FILE_TIMEOUT_MS = 3000;

function startWorker() {
  return new Worker(path.join(__dirname, 'fuzz-worker.js'), {
    resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 },
  });
}

describe('fuzz: damaged files', () => {
  it(`survives ${MUTATIONS_PER_SEED} mutations of every corpus file`, { timeout: 240000 }, async () => {
    let worker = startWorker();
    const failures = [];
    let id = 0;
    const run = (data) =>
      new Promise((resolve) => {
        const my = ++id;
        const done = (result) => {
          clearTimeout(timer);
          worker.off('message', onMessage);
          worker.off('error', onError);
          resolve(result);
        };
        const onMessage = (msg) => msg.id === my && done(msg);
        const onError = (err) => done({ ok: false, error: `worker error: ${err.message}`, dead: true });
        const timer = setTimeout(() => done({ ok: false, error: `no result within ${PER_FILE_TIMEOUT_MS} ms (hang?)`, dead: true }), PER_FILE_TIMEOUT_MS);
        worker.on('message', onMessage);
        worker.on('error', onError);
        const copy = Uint8Array.from(data);
        worker.postMessage({ id: my, data: copy.buffer }, [copy.buffer]);
      });

    let total = 0;
    for (const seed of corpus().filter((f) => f.data.length)) {
      for (let s = 1; s <= MUTATIONS_PER_SEED; s++) {
        let data = I.mutate(seed.data, s * 104729 + seed.data.length);
        if (s % 5 === 0) data = I.mutate(data, s);
        const result = await run(data);
        total++;
        if (!result.ok) {
          failures.push(`${seed.name} #${s}: ${result.error}`);
          if (result.dead) {
            await worker.terminate();
            worker = startWorker();
          }
          if (failures.length > 10) break;
        }
      }
    }
    await worker.terminate();
    assert.deepEqual(failures, [], `${failures.length} of ${total} inputs failed`);
  });
});
