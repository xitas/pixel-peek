'use strict';
/*
 * Fuzzes analyze() with deterministically damaged corpus files, and runs
 * files crafted to hang it or use up memory. Each input runs in a worker
 * with a time limit and a memory cap, so a crash, hang or unbounded
 * allocation fails the test instead of stalling it.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const { corpus } = require('../helpers/corpus.js');
const { limitedWorker } = require('../helpers/limited-worker.js');
const HF = require('../helpers/heif.js');
const R = require('../helpers/real.js');

const { T, J, P, W } = I;
const MUTATIONS_PER_SEED = 400;
const MB = 1024 * 1024;

describe('fuzz: damaged files', () => {
  it(`survives ${MUTATIONS_PER_SEED} mutations of every corpus file`, { timeout: 240000 }, async () => {
    const worker = limitedWorker({ timeoutMs: 3000 });
    const failures = [];
    let total = 0;
    // A real AVIF too: its boxes are as an encoder writes them.
    const avif = { name: 'avif-sharp.avif', data: R.u8(await R.encode.avif(24, 16, { alpha: true, exif: { IFD0: { Make: 'SharpCam' } }, xmp: I.xmp() })) };
    for (const seed of [...corpus().filter((f) => f.data.length), avif]) {
      for (let s = 1; s <= MUTATIONS_PER_SEED && failures.length <= 10; s++) {
        let data = I.mutate(seed.data, s * 104729 + seed.data.length);
        if (s % 5 === 0) data = I.mutate(data, s);
        const result = await worker.run(data);
        total++;
        if (!result.ok) failures.push(`${seed.name} #${s}: ${result.error}`);
      }
    }
    await worker.stop();
    assert.deepEqual(failures, [], `${failures.length} of ${total} inputs failed`);
  });
});

/** `count` copies of `part`, built in one block. */
function repeat(part, count) {
  return Uint8Array.from(Buffer.alloc(part.length * count, part));
}

const xmpFile = (xml) => W.riff([W.vp8(4, 4), W.chunk('XMP ', xml)]);
const pngWith = (chunks) => {
  const png = I.png();
  return I.concat(png.subarray(0, 33), chunks, png.subarray(33));
};

/** [name, builder, most MB the process may gain while reading the file] */
const CRAFTED = [
  ['XMP of unclosed tags', () => xmpFile('<dc:title>'.repeat(800000)), 200],
  ['XMP of "<" characters', () => xmpFile(`<dc:title>${'<'.repeat(8 * MB)}</dc:title>`), 200],
  ['XMP of unclosed list items', () => xmpFile(`<dc:subject>${'<rdf:li>'.repeat(MB)}</dc:subject>`), 200],
  ['text of NULs', () => pngWith([I.pngChunk('tEXt', I.concat('k', 0, new Uint8Array(8 * MB), 'x'))]), 200],
  ['EXIF text of spaces', () => I.tiff({ ifd0: [{ tag: 0x010e, type: T.ASCII, count: 4 * MB, offset: 8 }], imageData: new Uint8Array(4 * MB).fill(32) }), 200],
  ['TIFF tags sharing 8 MB', () => I.tiff({ ifd0: Array.from({ length: 1024 }, (_, i) => ({ tag: 0xc000 + i, type: T.UNDEFINED, count: 8 * MB, offset: 8 })), imageData: new Uint8Array(8 * MB) }), 200],
  ['TIFF text tags sharing 8 MB', () => I.tiff({ ifd0: Array.from({ length: 1024 }, (_, i) => ({ tag: 0xc000 + i, type: T.ASCII, count: 8 * MB, offset: 8 })), imageData: new Uint8Array(8 * MB).fill(65) }), 300],
  ['1,000 zip bombs', () => pngWith([repeat(P.ztxt('k', 'a'.repeat(8 * MB)), 1000)]), 300],
  ['a million tiny compressed texts', () => pngWith([repeat(I.pngChunk('zTXt', I.concat('k', 0, 0, 1)), 1000000)]), 300],
  ['2 million tiny comments', () => I.concat([0xff, 0xd8], repeat(J.com('x'), 2000000), J.sof(), [0xff, 0xd9]), 200],
  ['3 million alternating chunks', () => pngWith([repeat(I.concat(I.pngChunk('aaAa'), I.pngChunk('bbBb')), 1500000)]), 200],
  ['a 4 MB PNG keyword', () => pngWith([P.text('k'.repeat(4 * MB), 'v')]), 200],
  ['a 4 MB ICC description', () => W.riff([W.chunk('ICCP', I.icc({ description: 'd'.repeat(4 * MB), v4: false })), W.vp8(4, 4)]), 200],
  ['a million IPTC keywords', () => I.tiff({ ifd0: [{ tag: 0x83bb, type: T.UNDEFINED, value: repeat(I.iim([[2, 25, 'k']]), 1000000) }] }), 200],
  ['5,000 Photoshop resources', () => I.jpeg([I.jpegSeg(0xed, I.concat('Photoshop 3.0\0', repeat(I.psResource(0x0404, []), 5000)))]), 200],
  ['IPTC with a 32 MB extended field', () => I.tiff({ ifd0: [{ tag: 0x83bb, type: T.UNDEFINED, value: I.concat([0x1c, 2, 120, 0x80, 4], I.be32(32 * MB), new Uint8Array(8 * MB).fill(65)) }] }), 300],
  ['HEIF of a million boxes', () => I.concat(HF.box('ftyp', 'heic', I.be32(0), 'mif1'), repeat(I.concat(I.be32(8), 'free'), 1000000)), 200],
  ['HEIF with 4,096 items of 256 pieces', () => HF.heif({
    ilocVersion: 2, infeVersion: 3,
    items: Array.from({ length: 4096 }, (_, i) => ({ id: i + 1, type: i ? 'Exif' : 'hvc1', data: new Uint8Array(256), pieces: 256 })),
  }), 300],
  ['HEIF with 4,096 images that all refer to each other', () => HF.heif({
    items: Array.from({ length: 4096 }, (_, i) => ({ id: i + 1, type: 'hvc1', data: new Uint8Array(1), props: [HF.prop.ispe(1, 1)] })),
    refs: Array.from({ length: 3 }, (_, i) => ({ type: ['thmb', 'auxl', 'dimg'][i], from: i + 2, to: Array.from({ length: 4000 }, (_, j) => j + 1) }))
      .concat(Array.from({ length: 4000 }, (_, i) => ({ type: 'cdsc', from: i + 1, to: [1] }))),
  }), 200],
  ['HEIF items made of 256 pieces of 256 pieces', () => HF.heif({
    items: [
      { id: 1, type: 'hvc1', data: new Uint8Array(4) },
      { id: 2, type: 'Exif', method: 2, extents: Array.from({ length: 256 }, () => ({ index: 1, offset: 0, length: 0 })) },
      { id: 3, type: 'mime', method: 2, extents: Array.from({ length: 256 }, () => ({ index: 1, offset: 0, length: 0 })) },
      { id: 4, type: 'mime', data: new Uint8Array(4096), pieces: 256 },
    ],
    refs: [{ type: 'iloc', from: 2, to: [3] }, { type: 'iloc', from: 3, to: [4] }],
  }), 200],
];

describe('crafted files', () => {
  for (const [name, make, limitMb] of CRAFTED) {
    it(`${name}: finishes within 3 s and ${limitMb} MB`, { timeout: 60000 }, async (t) => {
      const worker = limitedWorker({ timeoutMs: 3000 });
      await worker.run(I.png()); // warm up
      const result = await worker.run(make());
      await worker.stop();
      t.diagnostic(`${Math.round(result.ms)} ms, ${result.gainedMb} MB`);
      assert.ok(result.ok, result.error);
      assert.ok(result.gainedMb < limitMb, `gained ${result.gainedMb} MB`);
    });
  }
});

describe('reader on damaged files', () => {
  it('reading only the needed parts gives the result of the whole file', { timeout: 240000 }, async () => {
    const MD = require('../helpers/load.js').metadata();
    const R = require('../../assets/js/reader.js');
    const outcome = (buffer) => MD.analyze(buffer).catch((err) => ({ thrown: err.name, message: err.message }));
    let total = 0;
    for (const seed of corpus().filter((f) => f.data.length)) {
      for (let s = 1; s <= 120; s++) {
        const data = I.mutate(seed.data, s * 15485863 + seed.data.length);
        const read = await R.readForAnalysis(new Blob([data]));
        assert.deepEqual(await outcome(read.buffer), await outcome(Uint8Array.from(data).buffer), `${seed.name} #${s}`);
        total++;
      }
    }
    assert.ok(total > 4000);
  });
});
