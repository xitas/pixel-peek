'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const X = require('../../assets/js/pixels.js');

/** RGBA data of `n` pixels, all `pixel` except `odd` at index 0. */
const data = (n, pixel, odd = pixel) => Uint8ClampedArray.from({ length: n * 4 }, (_, i) => (i < 4 ? odd : pixel)[i % 4]);

describe('pixels.js', () => {
  it('scales samples to at most 256 pixels a side', () => {
    assert.deepEqual(X.sampleSize(100, 50), { width: 100, height: 50, wholeImage: true });
    assert.deepEqual(X.sampleSize(256, 256), { width: 256, height: 256, wholeImage: true });
    assert.deepEqual(X.sampleSize(257, 10), { width: 256, height: 10, wholeImage: false });
    assert.deepEqual(X.sampleSize(6000, 4000), { width: 256, height: 171, wholeImage: false });
    assert.deepEqual(X.sampleSize(10000, 1), { width: 256, height: 1, wholeImage: false });
  });

  it('finds transparency, color and the average', () => {
    assert.deepEqual(X.summarize(data(4, [10, 10, 10, 255]), 2, 2, true), { sampleSize: '2 × 2 px', wholeImage: true, transparent: false, grayscale: true, average: '#0a0a0a' });
    assert.equal(X.summarize(data(4, [10, 10, 10, 255], [10, 10, 10, 254]), 2, 2, true).transparent, true);
    assert.equal(X.summarize(data(4, [10, 10, 10, 255], [10, 14, 10, 255]), 2, 2, true).grayscale, false);
    assert.equal(X.summarize(data(4, [10, 10, 10, 255], [10, 13, 10, 255]), 2, 2, true).grayscale, true, 'within the tolerance');
    assert.equal(X.summarize(data(2, [255, 0, 0, 255], [0, 0, 255, 0]), 2, 1, false).average, '#ff0000', 'see-through pixels do not count');
    assert.equal(X.summarize(data(1, [0, 0, 0, 0]), 1, 1, true).average, null);
    assert.equal(X.toHex(255, 128.4, 0), '#ff8000');
  });

  it('samples a blob only where createImageBitmap and OffscreenCanvas exist', async () => {
    assert.equal(X.canSampleBlob({}), false);
    const scope = {
      createImageBitmap: async (blob, options) => ({ width: 512, height: 256, close() { scope.closed = true; }, options }),
      OffscreenCanvas: class {
        constructor(w, h) { Object.assign(this, { w, h }); }
        getContext() {
          return { drawImage: (bitmap, x, y, w, h) => { scope.drawn = [bitmap.options, w, h]; }, getImageData: (x, y, w, h) => ({ data: data(w * h, [50, 60, 70, 255]) }) };
        }
      },
    };
    assert.equal(X.canSampleBlob(scope), true);
    const r = await X.sampleBlob(scope, new Blob(['x']));
    assert.deepEqual(r, { sampleSize: '256 × 128 px', wholeImage: false, transparent: false, grayscale: false, average: '#323c46' });
    assert.deepEqual(scope.drawn, [{ imageOrientation: 'from-image' }, 256, 128]);
    assert.equal(scope.closed, true);
    assert.equal(await X.sampleBlob({ createImageBitmap: async () => { throw new Error('bad'); } }, new Blob(['x'])), null);
  });
});
