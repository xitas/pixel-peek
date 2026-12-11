'use strict';
/* Loads the browser scripts into Node. Each pure file sets its global and exports it. */
const path = require('node:path');

const JS = path.join(__dirname, '..', '..', 'assets', 'js');

function load(file) {
  require(path.join(JS, file));
}

function metadata() {
  load('metadata.js');
  return globalThis.PixelPeekMetadata;
}

module.exports = { JS, load, metadata };
