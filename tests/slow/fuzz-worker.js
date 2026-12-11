'use strict';
/* Runs analyze() in a worker so the fuzz test can catch hangs and memory blow-ups. */
const { parentPort } = require('node:worker_threads');
const MD = require('../helpers/load.js').metadata();

parentPort.on('message', async ({ id, data }) => {
  try {
    const r = await MD.analyze(data);
    parentPort.postMessage({ id, ok: Array.isArray(r.warnings) && Array.isArray(r.encoding) && Array.isArray(r.text) });
  } catch (err) {
    parentPort.postMessage({ id, ok: err instanceof MD.UnsupportedFormatError, error: String(err && err.stack) });
  }
});
