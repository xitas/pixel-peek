'use strict';
/*
 * A stand-in for the browser's Worker in Node. It runs the real Blob URL
 * source in its own VM context, and copies messages with structuredClone,
 * moving the transfer list exactly as the browser does.
 */
const vm = require('node:vm');
const { resolveObjectURL } = require('node:buffer');

const tick = () => new Promise((resolve) => setImmediate(resolve));

class FakeWorker {
  constructor(url) {
    FakeWorker.started.push(this);
    this.listeners = { message: [], error: [] };
    this.inside = [];
    this.terminated = false;
    this.received = [];
    const context = { TextDecoder, TextEncoder, DecompressionStream, Blob, console, setTimeout, clearTimeout, atob };
    context.self = context;
    context.addEventListener = (type, fn) => type === 'message' && this.inside.push(fn);
    context.postMessage = (data) => this.deliver(structuredClone(data));
    if (FakeWorker.withPixels) Object.assign(context, FakeWorker.withPixels);
    vm.createContext(context);
    this.ready = resolveObjectURL(url).text().then(async (source) => {
      await tick();
      if (FakeWorker.failToStart) throw new Error('blocked');
      vm.runInContext(source, context, { filename: 'worker' });
    }).catch((err) => this.emit('error', { message: err.message, preventDefault() {} }));
  }

  async deliver(data) {
    await tick();
    if (!this.terminated) this.emit('message', { data });
  }

  emit(type, event) {
    for (const fn of this.listeners[type]) fn(event);
  }

  addEventListener(type, fn) {
    this.listeners[type].push(fn);
  }

  postMessage(data, transfer = []) {
    this.received.push(data);
    const copy = structuredClone(data, { transfer });
    this.ready.then(async () => {
      await tick();
      if (!this.terminated) for (const fn of this.inside) fn({ data: copy });
    });
  }

  terminate() {
    this.terminated = true;
  }
}
FakeWorker.started = [];

module.exports = { FakeWorker, tick };
