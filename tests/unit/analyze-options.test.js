'use strict';
/* analyze() options: progress steps and pauses for work on the page's own thread. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const { corpus } = require('../helpers/corpus.js');
const MD = require('../helpers/load.js').metadata();

const { J, P, W } = I;
const run = (u8, options) => MD.analyze(Uint8Array.from(u8).buffer, options).catch((err) => ({ thrown: err.message }));

describe('analyze: steps', () => {
  it('tells each step once, in the order it is reached', async () => {
    const steps = (u8) => {
      const seen = [];
      return run(u8, { onStep: (s) => seen.push(s) }).then(() => seen);
    };
    assert.deepEqual(await steps(I.jpeg([J.exif(I.cameraExif()), ...J.icc(I.icc(), 2), J.com('a'), J.com('b'), J.xmp(I.xmp()), J.sof()])), ['structure', 'icc', 'text', 'exif', 'xmp']);
    assert.deepEqual(await steps(I.png({ before: [P.iccp('n', I.icc()), P.text('a', 'b'), P.exif(I.cameraExif())] })), ['structure', 'icc', 'text', 'exif']);
    assert.deepEqual(await steps(I.gif({ comment: 'x', xmpPacket: I.xmp() })), ['structure', 'text', 'xmp']);
    assert.deepEqual(await steps(W.riff([W.chunk('ICCP', I.icc()), W.vp8(2, 2)])), ['structure', 'icc']);
    assert.deepEqual(await steps(I.tiff({ ifd0: [{ tag: 0x8773, type: I.T.UNDEFINED, value: I.icc() }] })), ['structure', 'icc', 'exif']);
    assert.deepEqual(await steps(new Uint8Array(20)), [], 'unsupported files have no steps');
  });

  it('leaves no option behind in the result', async () => {
    const r = await run(I.png(), { onStep() {}, pause() {} });
    assert.ok(!('step' in r) && !('pause' in r));
  });
});

describe('analyze: pauses', () => {
  it('pauses in long loops of every chunked format', async () => {
    const many = (part, n) => new Array(n).fill(part);
    const files = {
      jpeg: I.jpeg([...many(J.com(''), 3000), J.sof()]),
      png: I.png({ before: many(I.pngChunk('aaAa'), 3000) }),
      gif: I.gif({ frames: many({}, 3000), width: 1, height: 1 }),
      webp: W.riff([W.vp8(2, 2), ...many(W.chunk('ZZZZ', ''), 3000)]),
    };
    for (const [name, file] of Object.entries(files)) {
      let pauses = 0;
      await run(file, { pause: () => { pauses++; } });
      assert.ok(pauses >= 2, `${name}: ${pauses}`);
    }
  });

  it('gives the same result with or without pauses, and a pause can stop the work', async () => {
    for (const f of corpus()) {
      const pause = () => new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(await run(f.data, { pause }), await run(f.data), f.name);
    }
    const stop = () => { throw new MD.AnalysisCancelled(); };
    await assert.rejects(MD.analyze(I.png({ before: new Array(2000).fill(I.pngChunk('aaAa')) }).buffer, { pause: stop }), { name: 'AnalysisCancelled' });
  });
});
