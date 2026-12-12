'use strict';
/* Format details: every label, variant and fallback the format parsers can produce. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const MD = require('../helpers/load.js').metadata();
const Jpeg = require('../../assets/js/formats/jpeg.js');
const Icc = require('../../assets/js/icc.js');
const Xmp = require('../../assets/js/xmp.js');

const { T, J, P, W } = I;
const analyze = (u8) => MD.analyze(Uint8Array.from(u8).buffer);
const enc = (r) => Object.fromEntries(r.encoding);
const BAD_TEXT = '(compressed text could not be decoded in this browser)';

describe('JPEG details', () => {
  it('names every frame type and marks the progressive ones', async () => {
    const names = {
      0xc0: 'Baseline DCT, Huffman coding', 0xc1: 'Extended sequential DCT, Huffman coding', 0xc2: 'Progressive DCT, Huffman coding',
      0xc3: 'Lossless, Huffman coding', 0xc5: 'Differential sequential DCT, Huffman', 0xc6: 'Differential progressive DCT, Huffman',
      0xc7: 'Differential lossless, Huffman', 0xc9: 'Extended sequential DCT, arithmetic coding', 0xca: 'Progressive DCT, arithmetic coding',
      0xcb: 'Lossless, arithmetic coding', 0xcd: 'Differential sequential DCT, arithmetic', 0xce: 'Differential progressive DCT, arithmetic',
      0xcf: 'Differential lossless, arithmetic',
    };
    assert.deepEqual(Object.keys(Jpeg.JPEG_SOF), Object.keys(names));
    for (const [marker, name] of Object.entries(names)) assert.equal(enc(await analyze(I.jpeg([J.sof(Number(marker))]))).Compression, name);
    assert.equal(enc(await analyze(I.jpeg([J.sof(0xc0)]))).Progressive, 'No');
    for (const marker of [0xc6, 0xca, 0xce]) assert.equal(enc(await analyze(I.jpeg([J.sof(marker)]))).Progressive, 'Yes');
  });

  it('names every chroma subsampling', () => {
    const sub = (h, v) => Jpeg.chromaSubsampling([{ h, v }, { h: 1, v: 1 }, { h: 1, v: 1 }]);
    assert.deepEqual([[1, 1], [2, 1], [2, 2], [1, 2], [4, 1], [4, 2]].map(([h, v]) => sub(h, v)),
      ['4:4:4 (no subsampling)', '4:2:2', '4:2:0', '4:4:0', '4:1:1', '4:1:0']);
    assert.equal(Jpeg.chromaSubsampling([{ h: 1, v: 1 }, { h: 0, v: 0 }, { h: 0, v: 0 }]), 'Non-standard');
  });

  it('estimates quality from 8-bit and 16-bit tables', async () => {
    const quality = async (...a) => enc(await analyze(I.jpeg([J.dqt(...a), J.sof()])))['Estimated quality'];
    for (const q of [1, 2, 5, 10, 25, 40, 50, 75, 90, 95, 98, 99, 100]) {
      for (const wide of [false, true]) assert.equal(await quality(q, wide), `≈ ${q} (from quantization tables)`);
    }
    assert.equal(enc(await analyze(I.jpeg([J.sof()])))['Estimated quality'], undefined);
  });

  it('reads JFIF density units and the Adobe, MPF and IPTC markers', async () => {
    const res = async (...a) => (await analyze(I.jpeg([J.jfif(...a), J.sof()]))).resolution;
    assert.equal(await res(1, 72, 96), '72 × 96 dpi');
    assert.equal(await res(2, 118, 118), '118 dots/cm');
    assert.equal(await res(0, 1, 1), null, 'unit 0 is an aspect ratio');
    for (const zero of [[1, 0, 0], [1, 72, 0], [2, 0, 72]]) assert.equal(await res(...zero), null, 'a zero density says nothing');
    for (const zero of [[0, 0], [2835, 0], [1, 1]]) assert.equal((await analyze(I.png({ before: [P.phys(...zero)] }))).resolution, null);
    const r = enc(await analyze(I.jpeg([J.adobe(9), J.mpf(), J.iptc(), J.sof()])));
    assert.equal(r['Adobe APP14 segment'], 'Transform 9');
    assert.equal(r['Multi-Picture Format'], 'Yes – file contains additional embedded images');
    assert.equal(r['IPTC / Photoshop IRB'], 'Present (not decoded)');
    assert.equal((await analyze(I.jpeg([J.sof(0xc0, 1, 1, [[1, 0x11], [2, 0x11]])]))).colorModel, '2 components');
    assert.deepEqual((await analyze(I.jpeg([J.icc(new Uint8Array(10)), J.sof()]))).icc, { description: null, size: 10 });
  });
});

describe('PNG details', () => {
  it('describes every color type', async () => {
    const depth = { 0: '8-bit grayscale', 2: '24-bit (8 bits × 3 channels)', 3: '8-bit indexed (2-color palette)', 4: '16-bit (8 bits × 2 channels)', 6: '32-bit (8 bits × 4 channels)' };
    const names = { 0: 'Grayscale', 2: 'Truecolor (RGB)', 3: 'Indexed color', 4: 'Grayscale + alpha', 6: 'Truecolor + alpha (RGBA)' };
    for (const type of [0, 2, 3, 4, 6]) {
      const r = await analyze(I.png({ colorType: type, palette: type === 3 ? [[0, 0, 0], [9, 9, 9]] : null }));
      assert.deepEqual([r.colorModel, r.colorDepth, r.alpha], [names[type], depth[type], type >= 4]);
    }
  });

  it('reads tEXt, zTXt and plain and compressed iTXt', async () => {
    const r = await analyze(I.png({ before: [
      P.text('A', 'caf\xe9'), P.ztxt('B', 'caf\xe9'), P.itxt('C', 'Zoë 日本 😀'), P.itxt('D', 'Zoë 日本 😀', { compressed: true, lang: 'ja', translated: '題' }), P.text('', 'no key'), P.text('E', ''),
    ] }));
    assert.deepEqual(r.text.map((t) => [t.key, t.value]), [['A', 'café'], ['B', 'café'], ['C', 'Zoë 日本 😀'], ['D', 'Zoë 日本 😀'], ['(no keyword)', 'no key']]);
  });

  it('explains corrupt compressed text and skips malformed chunks', async () => {
    const junk = [1, 2, 3, 4];
    const r = await analyze(I.png({ before: [
      I.pngChunk('zTXt', I.concat('Z', 0, 0, junk)), I.pngChunk('iTXt', I.concat('I', 0, 1, 0, 0, 0, junk)),
      I.pngChunk('tEXt', 'no separator'), I.pngChunk('zTXt', 'none'), I.pngChunk('iTXt', 'none'),
      I.pngChunk('iTXt', I.concat('x', 0, 0, 0, 'en')), I.pngChunk('iTXt', I.concat('x', 0, 0, 0, 'en', 0, 'tr')), I.pngChunk('iCCP', 'none'),
    ] }));
    assert.deepEqual(r.text, [{ key: 'Z', value: BAD_TEXT }, { key: 'I', value: BAD_TEXT }]);
    assert.equal(r.icc, null);
  });

  it('reads raw XMP profiles and labels other raw profiles', async () => {
    const r = await analyze(I.png({ before: [P.rawProfile('xmp', I.utf8(I.xmp())), P.rawProfile('iptc', new Uint8Array(20)), P.text('Raw profile type exif', 'short')] }));
    assert.equal(r.xmp.fields[0].value, 'PixelPeek Builder 1.0');
    assert.deepEqual(r.text, [{ key: 'Raw profile type iptc', value: '(hex-encoded profile, not decoded)' }]);
  });

  it('reads sRGB intents, pHYs units and color chunks', async () => {
    for (const [i, name] of ['Perceptual', 'Relative colorimetric', 'Saturation', 'Absolute colorimetric', 'Unknown (4)'].entries()) {
      assert.equal(enc(await analyze(I.png({ before: [P.srgb(i)] })))['sRGB rendering intent'], name);
    }
    const r = await analyze(I.png({ before: [P.phys(3, 2, 0), P.gama(), P.chrm(), P.cicp(), P.time()] }));
    assert.equal(r.resolution, null);
    assert.equal(enc(r)['Pixel aspect (pHYs)'], '3:2');
    assert.equal(enc(r)['Gamma (gAMA)'], '0.45455');
    assert.equal(enc(r)['Last modified (tIME)'], '2024-05-06 07:08:09 UTC');
    assert.equal((await analyze(I.png({ before: [P.phys(2835, 5669)] }))).resolution, '72 × 144 dpi');
  });
});

describe('GIF and WebP details', () => {
  it('words GIF loops, versions and color tables', async () => {
    const frames = [{ delay: 1 }, { localPalette: [[0, 0, 0], [1, 1, 1]], interlace: true }];
    const loop = async (n) => (await analyze(I.gif({ loop: n, frames }))).animation.loop;
    assert.deepEqual([await loop(null), await loop(0), await loop(1), await loop(5)], ['Plays once', 'Infinite', '1 repeat', '5 repeats']);
    const e = enc(await analyze(I.gif({ version: '87a', frames })));
    assert.deepEqual([e.Version, e['Global color table'], e['Local color tables'], e.Interlaced, e.Frames], ['GIF87a', '4 colors', '1 frame', 'No', '2']);
    const local = Uint8Array.from(I.gif());
    local[10] = 0;
    assert.equal((await analyze(local)).colorDepth, 'Indexed (local color tables only)');
  });

  it('words WebP loops, containers and alpha', async () => {
    const anim = async (...extra) => (await analyze(W.riff([W.vp8x({ width: 2, height: 2, anim: true }), ...extra, W.anmf(2, 2, 10, [W.alph(), W.vp8(2, 2)])])));
    assert.equal((await anim(W.anim(1))).animation.loop, '1 time');
    assert.equal((await anim(W.anim(3))).animation.loop, '3 times');
    const none = await anim();
    assert.equal(none.animation.loop, 'Unknown');
    assert.equal(enc(none).Compression, 'Lossy (VP8) with alpha (ALPH)');
    assert.equal(enc(await analyze(W.riff([W.vp8l(2, 2)]))).Container, 'Simple');
    assert.equal(enc(await analyze(W.riff([W.vp8x({ width: 2, height: 2 })]))).Compression, 'Unknown');
    assert.match((await analyze(W.riff([W.vp8x({ width: 2, height: 2 }), W.vp8(2, 2)]).subarray(0, 42))).warnings[0], /truncated inside the "VP8" chunk/);
  });
});

describe('TIFF file details', () => {
  it('describes layout, samples and unknown codes', async () => {
    const short = (tag, value) => ({ tag, type: T.SHORT, value });
    const size = [short(0x0100, 4), short(0x0101, 3)];
    const run = (...tags) => analyze(I.tiff({ ifd0: [...size, ...tags] }));
    let r = await run(short(0x0102, 8), short(0x0103, 9999), short(0x0106, 99), short(0x0115, 3), short(0x011c, 2), short(0x0153, 3), short(0x013d, 3), short(0x0142, 16), short(0x0143, 32), short(0x83bb, 1), short(0x0152, 0));
    const e = enc(r);
    assert.equal(r.colorDepth, '24-bit (8 bits × 3 channels)');
    assert.deepEqual([e.Compression, e['Photometric interpretation'], e['Planar configuration'], e['Sample format'], e.Predictor, e.Layout, e['IPTC-NAA']],
      ['Unknown (9999)', 'Photometric 99', 'Planar', 'Floating point', 'Floating point', 'Tiled (16 × 32)', 'Present (not decoded)']);
    assert.equal(r.alphaDetail, 'Extra samples (unspecified)');
    r = await run(short(0x0102, 4), short(0x0106, 3));
    assert.equal(r.colorDepth, '4-bit indexed');
    assert.equal(enc(r).Layout, 'Strips');
    assert.deepEqual((await run({ tag: 0x8773, type: T.UNDEFINED, value: new Uint8Array(9) })).icc, { description: null });
  });
});

describe('damaged and odd files', () => {
  it('warns once about every cut-off PNG, WebP and GIF', async () => {
    const files = [
      I.png({ before: [P.text('a', 'b'.repeat(50))] }),
      W.riff([W.vp8x({ width: 4, height: 4, exif: true }), W.vp8(4, 4), W.chunk('EXIF', I.cameraExif())]),
      I.gif({ comment: 'hello', frames: [{ delay: 1 }, { delay: 2 }] }),
    ];
    for (const whole of files) {
      assert.deepEqual((await analyze(whole)).warnings, []);
      // From after the main header to one byte short of the end.
      for (let cut = 40; cut < whole.length; cut++) {
        const { warnings } = await analyze(whole.subarray(0, cut));
        assert.equal(warnings.length, 1, `cut at ${cut} of ${whole.length}: ${warnings}`);
        assert.match(warnings[0], /truncated/);
      }
    }
  });

  it('describes unequal, many and unreadable TIFF depths', async () => {
    const depth = async (bits, spp) => {
      const r = await analyze(I.tiff({ ifd0: [[0x0100, 1], [0x0101, 1], [0x0102, bits], [0x0115, spp]].map(([tag, value]) => ({ tag, type: T.SHORT, value })) }));
      return [r.colorDepth, r.bitsPerPixel];
    };
    assert.deepEqual(await depth([5, 6, 5], 3), ['16-bit (5 + 6 + 5 bits)', 16]);
    assert.deepEqual(await depth([8, 8, 8], 3), ['24-bit (8 bits × 3 channels)', 24]);
    assert.deepEqual(await depth([1, 2, 1, 1, 1, 1, 1, 1, 1], 9), ['10-bit (1 + 2 + 1 + 1 + 1 + 1 + 1 + 1 + … bits)', 10]);
    assert.deepEqual(await depth(new Array(5000).fill(8), 3), [null, null]);
    assert.deepEqual(await depth(0, 1), [null, null]);
  });
});

describe('ICC and XMP details', () => {
  it('names every ICC device class and leaves unknown ones out', () => {
    for (const [code, name] of Object.entries({
      scnr: 'Input device', mntr: 'Display', prtr: 'Output device', link: 'Device link', spac: 'Color space', abst: 'Abstract', nmcl: 'Named color',
    })) {
      assert.equal(Icc.parseIcc(I.icc({ deviceClass: code })).deviceClass, name);
      assert.equal(Icc.ICC_CLASSES[code], name);
    }
    assert.equal(Icc.parseIcc(I.icc({ deviceClass: 'zzzz' })).deviceClass, null);
    assert.equal(Icc.parseIcc(I.icc({ colorSpace: '    ' })).colorSpace, null);
  });

  it('reads every XMP property as an attribute, quoted either way, and as an element', () => {
    assert.equal(Xmp.XMP_PROPS.length, 17);
    for (const [key, label] of Xmp.XMP_PROPS) {
      const expected = [{ label, key, value: 'A & <é>' }];
      const text = 'A &amp; &lt;&#xE9;&gt;';
      assert.deepEqual(Xmp.parseXmp(`<x ${key}="${text}"/>`).fields, expected, key);
      assert.deepEqual(Xmp.parseXmp(`<x ${key} = '${text}'/>`).fields, expected, key);
      assert.deepEqual(Xmp.parseXmp(`<${key} a="b">${text}</${key}>`).fields, expected, key);
      assert.deepEqual(Xmp.parseXmp(`<x ${key}=""/>`).fields, [], key);
    }
  });
});

describe('analyze(): failures inside EXIF', () => {
  it('turns an interpretation failure into a warning', async (t) => {
    // Force a failure: no known file reaches this safety net.
    t.mock.method(Map.prototype, 'has', () => { throw new Error('boom'); });
    const r = await analyze(I.jpeg([J.exif(I.cameraExif()), J.sof()]));
    t.mock.restoreAll();
    assert.deepEqual(r.warnings, ['EXIF data was found but could not be interpreted (boom).']);
    assert.equal(r.exif, null);
  });
});
