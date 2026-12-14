'use strict';
/* Reading only the needed parts must give exactly the result of reading the whole file. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const { corpus } = require('../helpers/corpus.js');
const MD = require('../helpers/load.js').metadata();
const R = require('../../assets/js/reader.js');

const { T, J, P, W } = I;
const MB = 1024 * 1024;

async function outcome(buffer) {
  try {
    return await MD.analyze(buffer);
  } catch (err) {
    return { thrown: err.name, message: err.message };
  }
}

/** Analyze the whole file and the parts the reader picks; both must agree. */
async function same(data, name = '') {
  const whole = await outcome(Uint8Array.from(data).buffer);
  const read = await R.readForAnalysis(new Blob([data]));
  assert.deepEqual(await outcome(read.buffer), whole, name);
  return read;
}

describe('reader: same result as the whole file', () => {
  it('for every corpus file', async () => {
    for (const f of corpus()) await same(f.data, f.name);
  });

  it('for damaged corpus files', async () => {
    for (const f of corpus().filter((c) => c.data.length)) {
      for (let s = 1; s <= 15; s++) await same(I.mutate(f.data, s * 7919 + f.data.length), `${f.name} #${s}`);
    }
  });

  it('for files cut at every point', async () => {
    const files = [
      I.jpeg([J.exif(I.cameraExif()), J.com('hi'), J.sof()]),
      I.png({ before: [P.text('a', 'b'), I.pngChunk('zzZz', 'private')], apng: { frames: 2 } }),
      W.riff([W.vp8x({ width: 4, height: 4, exif: true }), W.vp8(4, 4), W.alph(), W.chunk('EXIF', I.cameraExif()), W.chunk('ODD!', 'abc')]),
    ];
    for (const whole of files) {
      for (let cut = 0; cut <= whole.length; cut++) await same(whole.subarray(0, cut), `cut at ${cut}`);
    }
  });

  it('for the crafted files the limits protect against', async () => {
    const block = P.ztxt('k', 'a'.repeat(8 * MB));
    await same(I.png({ before: new Array(5).fill(block) }), 'inflate total');
    await same(I.jpeg([...new Array(2001).fill(J.com('x')), J.sof()]), 'text entries');
    await same(I.png({ before: Array.from({ length: 600 }, (_, i) => I.pngChunk(i % 2 ? 'aaAa' : 'bbBb')) }), 'chunk layout');
    await same(I.png({ before: [P.text('k', 'v'.repeat(30000))] }), 'text length');
    const shared = Array.from({ length: 1100 }, (_, i) => ({ tag: 0xc000 + i, type: T.UNDEFINED, count: 1000, offset: 8 }));
    await same(I.tiff({ ifd0: shared, imageData: new Uint8Array(1000) }), 'TIFF budget and entries');
  });
});

describe('reader: reads less', () => {
  const noise = (n) => Uint8Array.from({ length: n }, (_, i) => (i * 2654435761) >>> 24);

  it('JPEG: only up to the image data', async () => {
    const head = I.jpeg([J.exif(I.cameraExif()), J.sof()]).subarray(0, -2);
    const file = I.concat(head, [0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0], noise(3 * MB), [0xff, 0xd9]);
    const read = await same(file);
    assert.equal(read.method, 'part');
    assert.equal(read.buffer.byteLength, head.length + 4);
    assert.equal(read.bytesRead, R.FIRST_READ, 'one first read covers it');
  });

  it('PNG: skips large image data but keeps text after it', async () => {
    const idat = I.pngChunk('IDAT', noise(6 * MB));
    const file = I.png({ before: [P.text('before', 'a')], after: [idat, P.text('after', 'b')] });
    const read = await same(file);
    assert.ok(read.bytesRead < 3 * R.WINDOW, `read ${read.bytesRead} of ${file.length}`);
    assert.deepEqual((await MD.analyze(read.buffer)).text.map((t) => t.key), ['before', 'after']);
  });

  it('PNG with small image chunks is read straight through', async () => {
    const chunks = Array.from({ length: 400 }, () => I.pngChunk('IDAT', noise(8192)));
    const file = I.png({ after: chunks });
    const read = await same(file);
    assert.equal(read.bytesRead, file.length, 'gaps under 1 MB are not worth a separate read');
    assert.ok(read.buffer.byteLength < 10000);
  });

  it('WebP: skips the image bitstream', async () => {
    const file = W.riff([W.vp8x({ width: 4, height: 4, exif: true }), W.chunk('VP8 ', I.concat([0x50, 1, 0, 0x9d, 1, 0x2a], I.le16(4), I.le16(4), noise(4 * MB))), W.chunk('EXIF', I.cameraExif())]);
    const read = await same(file);
    assert.ok(read.bytesRead < 2 * R.WINDOW, `read ${read.bytesRead} of ${file.length}`);
  });

  it('unsupported files: only the first 4 KB; TIFF, HEIC and GIF: everything', async () => {
    const pdf = I.concat('%PDF-1.7', noise(MB));
    const read = await same(pdf);
    assert.deepEqual([read.method, read.buffer.byteLength], ['head', R.HEAD_SIZE]);
    const tiff = I.tiff({ ifd0: [{ tag: 0x0100, type: T.SHORT, value: 1 }], imageData: noise(2 * MB) });
    assert.deepEqual([(await same(tiff)).method, (await same(I.gif())).method], ['whole', 'whole']);
    assert.equal((await same(require('../helpers/heif.js').cameraHeic())).method, 'whole');
  });
});

describe('reader: progress and cancelling', () => {
  it('offers to pause while walking many chunks, without changing the result', async () => {
    const many = I.png({ before: new Array(3000).fill(I.pngChunk('aaAa')) });
    const webp = W.riff([W.vp8(2, 2), ...new Array(3000).fill(W.chunk('ZZZZ', ''))]);
    for (const file of [many, webp]) {
      let pauses = 0;
      const read = await R.readForAnalysis(new Blob([file]), { pause: () => { pauses++; return new Promise((r) => setImmediate(r)); } });
      assert.ok(pauses >= 2);
      assert.deepEqual(new Uint8Array(read.buffer), new Uint8Array((await R.readForAnalysis(new Blob([file]))).buffer));
    }
  });

  it('reports progress and can be cancelled between reads', async () => {
    const file = new Blob([I.tiff({ ifd0: [], imageData: new Uint8Array(3 * MB) })]);
    const seen = [];
    await R.readForAnalysis(file, { onProgress: (done, total) => seen.push([done, total]) });
    assert.ok(seen.length >= 3);
    assert.deepEqual(seen.at(-1), [file.size, file.size]);
    let reads = 0;
    await assert.rejects(R.readForAnalysis(file, { isCancelled: () => ++reads > 2 }), { name: 'ReadCancelled' });
  });
});
