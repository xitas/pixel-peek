'use strict';
/* Large and pathological-but-valid files must finish quickly with sane results. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const MD = require('../helpers/load.js').metadata();

const { T, J, W } = I;
const MB = 1024 * 1024;
const buf = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);

async function timed(data, limitMs) {
  const start = performance.now();
  const r = await MD.analyze(buf(data));
  const ms = performance.now() - start;
  assert.ok(ms < limitMs, `took ${Math.round(ms)} ms (limit ${limitMs})`);
  return r;
}

describe('large files', () => {
  it('JPEG with 1,500 maximum-size APP segments (~95 MB)', async () => {
    const app = I.jpegSeg(0xe3, new Uint8Array(65533));
    const segs = new Array(1500).fill(app);
    const r = await timed(I.jpeg([...segs, J.exif(I.cameraExif()), J.sof(0xc0, 9000, 6000)]), 5000);
    assert.equal(r.width, 9000);
    assert.equal(r.exif.fields.make, 'TestCam');
  });

  it('PNG with 20,000 IDAT chunks and 2,000 text chunks', async () => {
    const idat = I.pngChunk('IDAT', new Uint8Array(1024));
    const texts = Array.from({ length: 2000 }, (_, i) => I.P.text(`k${i}`, 'v'.repeat(30000)));
    const png = I.png({ before: texts, after: new Array(20000).fill(idat) });
    const r = await timed(png, 5000);
    assert.equal(r.text.length, 2000);
    assert.ok(r.text.every((t) => t.value.length <= 20000 + 20), 'text is truncated to MAX_TEXT_LENGTH');
    assert.match(Object.fromEntries(r.encoding)['Chunk layout'], /IDAT ×20001/);
  });

  it('GIF with 50,000 frames', async () => {
    const frames = Array.from({ length: 50000 }, () => ({ delay: 1 }));
    const r = await timed(I.gif({ width: 2, height: 2, frames, loop: 0 }), 5000);
    assert.equal(r.animation.frames, 50000);
  });

  it('WebP with 20,000 animation frames', async () => {
    const frame = W.anmf(4, 4, 10, W.vp8(4, 4));
    const r = await timed(W.riff([W.vp8x({ width: 4, height: 4, anim: true }), W.anim(0), new Array(20000).fill(frame)]), 5000);
    assert.equal(r.animation.frames, 20000);
  });

  it('100 MB TIFF whose directory sits at the end, with a 512+ page chain', async () => {
    const pixels = new Uint8Array(100 * MB);
    const r = await timed(I.tiff({
      ifd0: [{ tag: 0x0100, type: T.LONG, value: 10000 }, { tag: 0x0101, type: T.LONG, value: 3495 }, { tag: 0x0102, type: T.SHORT, value: [8, 8, 8] }, { tag: 0x0115, type: T.SHORT, value: 3 }],
      imageData: pixels,
      pages: 600,
    }), 5000);
    assert.equal(r.width, 10000);
    assert.equal(Object.fromEntries(r.encoding)['Image directories (pages)'], '512 or more pages', 'MAX_DIRECTORIES caps the page walk');
  });

  it('EXIF with 65,535 declared entries and huge arrays stays capped', async () => {
    // Must fit one 64 KB APP1 segment: 1,200 inline entries plus a 10,000-value array.
    const entries = Array.from({ length: 1200 }, (_, i) => ({ tag: 0xd000 + i, type: T.SHORT, value: i }));
    entries.push({ tag: 0x0140, type: T.SHORT, value: new Array(10000).fill(3) });
    const tiff = I.tiff({ ifd0: entries });
    const ifd0 = tiff[4] | (tiff[5] << 8);
    tiff.set([0xff, 0xff], ifd0); // declare 65,535 entries
    const r = await timed(I.jpeg([J.exif(tiff), J.sof()]), 3000);
    assert.equal(r.exif.groups[0].tags.length, 1024, 'MAX_IFD_ENTRIES');
    const arr = r.exif.groups[0].tags.find((t) => t.id === '0x0140');
    assert.equal(arr.value, '10,000 values (omitted)', 'MAX_ARRAY_VALUES');
  });
});
