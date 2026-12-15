'use strict';
/*
 * HEIC, HEIF and AVIF: every box PixelPeek reads, every iloc construction
 * method, grids, thumbnails, auxiliary images, rotation and mirroring,
 * damaged and cut-off files, and the limits. HEIC files are synthetic (real
 * box structure, placeholder image data); AVIF files are also made by sharp.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const H = require('../helpers/heif.js');
const R = require('../helpers/real.js');
const MD = require('../helpers/load.js').metadata();
const B = require('../../assets/js/isobmff.js');
const F = require('../../assets/js/formats/heif.js');

const { prop, heif } = H;
const analyze = (u8) => MD.analyze(Uint8Array.from(u8).buffer);
const enc = (r) => Object.fromEntries(r.encoding);
const image = (id, more = {}) => ({ id, type: 'hvc1', data: H.placeholder(), props: [prop.hvcC(), prop.ispe(64, 48)], ...more });
const XMP = I.xmp({ title: 'From the XMP item' });

describe('HEIF: brands and detection', () => {
  it('tells HEIC, generic HEIF and AVIF from their brands', async () => {
    const kind = (major, compatible) => F.heifKind(H.box('ftyp', major, I.be32(0), compatible.map((b) => I.bytes(b)), new Uint8Array(4)));
    assert.equal(kind('heic', ['mif1', 'heic']), 'heic');
    assert.equal(kind('heix', []), 'heic');
    assert.equal(kind('avif', ['mif1', 'miaf']), 'avif');
    assert.equal(kind('avis', []), 'avif');
    assert.equal(kind('mif1', ['avif', 'miaf']), 'avif');
    assert.equal(kind('mif1', ['heic']), 'heic');
    assert.equal(kind('mif1', []), 'heic');
    assert.equal(kind('isom', ['mp41']), null);
    assert.equal(kind('crx ', ['mif1']), 'heic', 'any file that says it is a HEIF image');
    assert.equal(F.heifKind(I.bytes('not a box at all')), null);

    const generic = await analyze(heif({ brand: 'mif1', compatible: ['mif1', 'miaf'], items: [image(1)] }));
    assert.deepEqual([generic.kind, generic.format, generic.mime], ['heic', 'HEIF', 'image/heif']);
    const heic = await analyze(heif({ items: [image(1)] }));
    assert.deepEqual([heic.kind, heic.format, heic.mime, enc(heic).Brand], ['heic', 'HEIC', 'image/heic', 'heic (compatible: mif1, heic)']);
  });
});

describe('HEIF: items and their data', () => {
  it('reads infe versions 2 and 3, iloc versions 0, 1 and 2, and 4- or 8-byte fields', async () => {
    for (const ilocVersion of [0, 1, 2]) {
      for (const sizes of [4, 8]) {
        for (const infeVersion of [2, 3]) {
          const r = await analyze(heif({ ilocVersion, sizes, infeVersion, items: [image(1), { id: 2, type: 'Exif', data: H.exifItem(I.cameraExif()) }] }));
          assert.deepEqual([r.width, r.height, r.exif && r.exif.fields.make, r.warnings], [64, 48, 'TestCam', []], `iloc ${ilocVersion}, ${sizes}-byte fields, infe ${infeVersion}`);
        }
      }
    }
  });

  it('reads every construction method: file offsets (with a base), idat, and other items', async () => {
    const xmp = I.utf8(XMP);
    const cases = {
      'file, in pieces': { id: 2, type: 'mime', contentType: 'application/rdf+xml', data: xmp, pieces: 5 },
      'file, from a base offset': { id: 2, type: 'mime', contentType: 'application/rdf+xml', data: xmp, pieces: 3, base: true },
      idat: { id: 2, type: 'mime', contentType: 'application/rdf+xml', data: xmp, method: 1, pieces: 2 },
    };
    for (const [name, item] of Object.entries(cases)) {
      const r = await analyze(heif({ items: [image(1), item] }));
      assert.equal(r.xmp.fields.find((f) => f.key === 'dc:title').value, 'From the XMP item', name);
    }
    // Method 2: the XMP item is made of two pieces of another item's data, which is itself in pieces.
    const source = I.concat('xx', xmp.subarray(0, 100), 'yy', xmp.subarray(100));
    const r = await analyze(heif({
      items: [
        image(1),
        { id: 3, type: 'mime', contentType: 'application/octet-stream', data: source, pieces: 4 },
        { id: 2, type: 'mime', contentType: 'application/rdf+xml', method: 2, extents: [{ index: 1, offset: 2, length: 100 }, { index: 1, offset: 104, length: 0 }] },
      ],
      refs: [{ type: 'iloc', from: 2, to: [3] }],
    }));
    assert.equal(r.xmp.fields.find((f) => f.key === 'dc:title').value, 'From the XMP item');
  });

  it('reports item data it cannot find, without stopping', async () => {
    const exif = (more) => ({ id: 2, type: 'Exif', data: H.exifItem(I.cameraExif()), ...more });
    const warnings = async (opts) => (await analyze(heif(opts))).warnings;
    assert.deepEqual(await warnings({ items: [image(1), exif({ method: 2, extents: [{ index: 1, offset: 0, length: 10 }] })] }), ['The Exif item could not be read (a missing source item).']);
    assert.deepEqual(await warnings({ items: [image(1), exif({ method: 2, extents: [{ index: 1, offset: 0, length: 10 }] })], refs: [{ type: 'iloc', from: 2, to: [2] }] }), ['The Exif item could not be read (a missing source item).'], 'an item made of itself');
    // A chain of items made of items, longer than allowed.
    const chain = Array.from({ length: B.MAX_ITEM_HOPS + 2 }, (_, i) => ({ id: 10 + i, type: 'mime', method: 2, extents: [{ index: 1, offset: 0, length: 0 }] }));
    chain[chain.length - 1] = { id: 10 + chain.length - 1, type: 'mime', data: H.exifItem(I.cameraExif()) };
    const refs = chain.slice(0, -1).map((c) => ({ type: 'iloc', from: c.id, to: [c.id + 1] }));
    assert.deepEqual(await warnings({ items: [image(1), { ...chain[0], type: 'Exif' }, ...chain.slice(1)], refs }), ['The Exif item could not be read (items made of items too many times over).']);
    assert.deepEqual(await warnings({ items: [image(1), exif({ method: 1 })] }), [], 'in idat');
    // Without its idat box (renamed here), an item stored there can't be found.
    const noIdat = heif({ items: [image(1), exif({ method: 1 })] });
    noIdat.set(I.bytes('free'), Buffer.from(noIdat).indexOf('idat'));
    assert.deepEqual(await analyze(noIdat).then((r) => r.warnings), ['The Exif item could not be read (no idat box).']);
  });
});

describe('HEIF: properties', () => {
  it('reads size, bit depth, color, rotation and mirroring', async () => {
    for (const [rotation, text] of [[1, '90° counter-clockwise'], [2, '180°'], [3, '90° clockwise']]) {
      for (const [mirror, mtext] of [[0, 'Left and right swapped (vertical axis)'], [1, 'Top and bottom swapped (horizontal axis)']]) {
        const r = await analyze(heif({ items: [image(1, { props: [prop.hvcC(), prop.ispe(64, 48), prop.irot(rotation), prop.imir(mirror)] })] }));
        assert.deepEqual([enc(r)['Rotation (irot)'], enc(r)['Mirroring (imir)']], [text, mtext]);
      }
    }
    const plain = await analyze(heif({ items: [image(1)] }));
    assert.deepEqual([enc(plain)['Rotation (irot)'], enc(plain)['Mirroring (imir)'], enc(plain)['Image layout']], [undefined, undefined, 'Single image']);

    const icc = I.icc({ description: 'Display P3 test' });
    const r = await analyze(heif({ items: [image(1, { props: [prop.hvcC({ chroma: 3, bits: 10 }), prop.ispe(64, 48), prop.pixi([10, 10, 10]), prop.nclx(9, 16, 9, false), prop.icc(icc)] })] }));
    assert.deepEqual([r.colorDepth, r.bitsPerPixel, r.colorModel, enc(r)['Chroma subsampling']], ['30-bit (10 bits × 3 channels)', 30, 'YCbCr', '4:4:4']);
    assert.equal(enc(r)['Color (nclx)'], 'Primaries 9, transfer 16, matrix 9, limited range');
    assert.equal(r.icc.description, 'Display P3 test');
    const rgb = await analyze(heif({ items: [image(1, { props: [prop.hvcC(), prop.ispe(8, 8), prop.nclx(1, 13, 0)] })] }));
    assert.equal(rgb.colorModel, 'RGB');
    const mixed = await analyze(heif({ items: [image(1, { props: [prop.hvcC(), prop.ispe(8, 8), prop.pixi([8, 8, 8, 4])] })] }));
    assert.equal(mixed.colorDepth, '28-bit (8 + 8 + 8 + 4 bits)');
  });

  it('reads HEVC and AV1 codec settings, without pixi too', async () => {
    const run = async (type, config) => analyze(heif({ brand: type === 'av01' ? 'avif' : 'heic', items: [{ id: 1, type, data: H.placeholder(), props: [config, prop.ispe(8, 8)] }] }));
    let r = await run('hvc1', prop.hvcC({ chroma: 0, bits: 12 }));
    assert.deepEqual([enc(r).Compression, r.colorModel, r.colorDepth, enc(r)['Chroma subsampling']], ['HEVC (H.265)', 'Grayscale', '12-bit grayscale', '4:0:0 (monochrome)']);
    r = await run('hvc1', prop.hvcC({ chroma: 2 }));
    assert.deepEqual([r.colorDepth, enc(r)['Chroma subsampling']], ['24-bit (8 bits × 3 channels)', '4:2:2']);
    for (const [config, bits, chroma] of [[{}, 8, '4:2:0'], [{ bits: 10, x: 1, y: 0 }, 10, '4:2:2'], [{ bits: 12, x: 0, y: 0 }, 12, '4:4:4']]) {
      r = await run('av01', prop.av1C(config));
      assert.deepEqual([r.kind, enc(r).Compression, r.colorDepth, enc(r)['Chroma subsampling']], ['avif', 'AV1', `${bits * 3}-bit (${bits} bits × 3 channels)`, chroma]);
    }
    r = await run('av01', prop.av1C({ monochrome: true }));
    assert.deepEqual([r.colorModel, r.colorDepth], ['Grayscale', '8-bit grayscale']);
    r = await run('xyz1', prop.ispe(8, 8));
    assert.deepEqual([enc(r).Compression, r.width, r.colorDepth], ['Unknown ("xyz1")', 8, null]);
  });

  it('reads 16-bit property indexes and 32-bit item ids', async () => {
    const r = await analyze(heif({ wideIds: true, wideIndexes: true, infeVersion: 3, ilocVersion: 2, items: [image(70000)], primary: 70000 }));
    assert.deepEqual([r.width, r.height, r.warnings], [64, 48, []]);
  });
});

describe('HEIF: grids, thumbnails and auxiliary images', () => {
  it('reads a camera HEIC: grid, thumbnail, depth map, Exif and XMP', async () => {
    const r = await analyze(H.cameraHeic({ rotation: 3 }));
    assert.deepEqual([r.width, r.height, r.format], [512, 512, 'HEIC']);
    const e = enc(r);
    assert.equal(e['Image layout'], 'Grid of 2 × 2 tiles, each 256 × 256');
    assert.equal(e.Compression, 'HEVC (H.265)');
    assert.equal(e.Items, '9 (1 grid, 6 hvc1, 1 Exif, 1 mime)');
    assert.equal(e.Thumbnails, '1 (160 × 160)');
    assert.deepEqual(r.multiPicture.map((m) => m.type), ['Primary image', 'Depth map, 128 × 128']);
    assert.equal(r.multiPicture[0].size, 8 + 4 * 32, 'the primary image counts its tiles');
    assert.equal(r.exif.fields.make, 'TestCam');
    assert.ok(r.gps.coordinates);
    assert.equal(r.xmp.fields.find((f) => f.key === 'xmp:CreatorTool').value, 'PixelPeek Builder 1.0');
    assert.deepEqual(r.warnings, []);
  });

  it('builds a thumbnail file of its own, which reads as one image with its properties', async () => {
    const r = await analyze(H.cameraHeic());
    const thumb = r.thumbnails.find((t) => t.source === 'HEIC');
    assert.equal(thumb.mime, 'image/heic');
    const alone = await analyze(thumb.bytes);
    assert.deepEqual([alone.format, alone.width, alone.height, enc(alone).Items, alone.warnings], ['HEIC', 160, 160, '1 (1 hvc1)', []]);
  });

  it('reads wide grid fields, and warns about a grid with missing tiles', async () => {
    const tiles = [2, 3].map((id) => image(id, { hidden: true }));
    const wide = await analyze(heif({ items: [{ id: 1, type: 'grid', data: [0, 1, 0, 1, ...I.be32(100000), ...I.be32(50)], props: [prop.ispe(1, 1)] }, ...tiles], refs: [{ type: 'dimg', from: 1, to: [2, 3] }] }));
    assert.deepEqual([wide.width, wide.height, enc(wide)['Image layout'], wide.warnings], [100000, 50, 'Grid of 2 × 1 tiles, each 64 × 48', []]);
    const missing = await analyze(heif({ items: [{ id: 1, type: 'grid', data: [0, 0, 1, 1, 0, 128, 0, 96], props: [prop.ispe(128, 96)] }, ...tiles], refs: [{ type: 'dimg', from: 1, to: [2, 3] }] }));
    assert.deepEqual(missing.warnings, ['The grid should have 4 tiles but refers to 2.']);
    const broken = await analyze(heif({ items: [{ id: 1, type: 'grid', data: [0, 0], props: [prop.ispe(128, 96)] }, ...tiles], refs: [{ type: 'dimg', from: 1, to: [2, 3] }] }));
    assert.deepEqual([broken.width, broken.warnings], [128, ['The grid of tiles could not be read.']]);
    const iden = await analyze(heif({ items: [{ id: 1, type: 'iden', props: [prop.ispe(64, 48), prop.irot(1)] }, image(2, { hidden: true })], refs: [{ type: 'dimg', from: 1, to: [2] }] }));
    assert.deepEqual([enc(iden)['Image layout'], enc(iden).Compression], ['Identity (rotated or cropped)', 'HEVC (H.265)']);
  });

  it('tells alpha, depth, gain maps, mattes and other images apart', async () => {
    const aux = (id, type) => image(id, { hidden: true, props: [prop.hvcC({ chroma: 0 }), prop.ispe(32, 24), prop.auxC(type)] });
    const r = await analyze(heif({
      items: [
        image(1), aux(2, H.ALPHA), aux(3, H.DEPTH), aux(4, H.GAIN_MAP), aux(5, 'urn:com:apple:photo:2018:aux:portraiteffectsmatte'), aux(6, 'urn:example:something'),
        image(7), { id: 8, type: 'tmap', props: [prop.ispe(64, 48)] }, image(9, { hidden: true }),
      ],
      refs: [{ type: 'auxl', from: 2, to: [1] }, { type: 'auxl', from: 3, to: [1] }, { type: 'auxl', from: 4, to: [1] }, { type: 'auxl', from: 5, to: [1] }, { type: 'auxl', from: 6, to: [1] }, { type: 'dimg', from: 8, to: [1, 9] }],
    }));
    assert.deepEqual([r.alpha, r.alphaDetail], [true, 'Yes (alpha image)']);
    assert.deepEqual(r.multiPicture.slice(1).map((m) => m.type), [
      'Depth map, 32 × 24', 'HDR gain map, 32 × 24', 'Portrait or segmentation matte, 32 × 24', 'Auxiliary image (urn:example:something), 32 × 24',
      'Other image (HEVC (H.265)), 64 × 48', 'HDR gain map, 64 × 48',
    ]);
    assert.ok(r.multiPicture.slice(1).every((m) => m.size === 32 && m.offset > 0));
    assert.equal(enc(r)['Extra images'], '6 images');
    const noAlpha = await analyze(heif({ items: [image(1)] }));
    assert.deepEqual([noAlpha.alpha, noAlpha.multiPicture], [false, null]);
  });

  it('prefers the Exif and XMP items that describe the primary image', async () => {
    const exif = (id, make) => ({ id, type: 'Exif', data: H.exifItem(I.tiff({ ifd0: [{ tag: 0x010f, type: I.T.ASCII, value: make }] })) });
    const r = await analyze(heif({ items: [image(1), image(2), exif(3, 'Other'), exif(4, 'Mine')], refs: [{ type: 'cdsc', from: 3, to: [2] }, { type: 'cdsc', from: 4, to: [1] }] }));
    assert.equal(r.exif.fields.make, 'Mine');
    // Without the 'Exif\0\0' prefix, the offset is 0.
    const plain = await analyze(heif({ items: [image(1), { id: 2, type: 'Exif', data: H.exifItem(I.cameraExif(), { prefix: false }) }] }));
    assert.equal(plain.exif.fields.make, 'TestCam');
    const past = await analyze(heif({ items: [image(1), { id: 2, type: 'Exif', data: I.concat(I.be32(9999), I.cameraExif()) }] }));
    assert.deepEqual([past.exif, past.warnings], [null, ['The Exif item points past its own end.']]);
    const short = await analyze(heif({ items: [image(1), { id: 2, type: 'Exif', data: [0, 0] }] }));
    assert.deepEqual(short.warnings, ['The Exif item is too short to read.']);
    const bad = await analyze(heif({ items: [image(1), { id: 2, type: 'Exif', data: H.exifItem(I.bytes('not tiff at all')) }] }));
    assert.match(bad.warnings[0], /^The Exif item is present but could not be read/);
  });
});

describe('HEIF: AVIF made by sharp', () => {
  it('reads EXIF, XMP, ICC and alpha from a real AVIF', async () => {
    const xmp = I.xmp({ title: 'Real AVIF' });
    const file = R.u8(await R.encode.avif(48, 32, { alpha: true, exif: { IFD0: { Make: 'SharpCam', Artist: 'Ann' } }, xmp, icc: 'p3' }));
    const r = await analyze(file);
    assert.deepEqual([r.kind, r.format, r.mime, r.width, r.height, r.alpha], ['avif', 'AVIF', 'image/avif', 48, 32, true]);
    assert.deepEqual([r.exif.fields.make, r.exif.fields.artist], ['SharpCam', 'Ann']);
    assert.equal(r.xmp.fields.find((f) => f.key === 'dc:title').value, 'Real AVIF');
    assert.equal(r.icc.colorSpace, 'RGB');
    assert.equal(enc(r).Compression, 'AV1');
    assert.deepEqual(r.warnings, []);
  });
});

describe('HEIF: damaged, cut-off and hostile files', () => {
  it('never throws on any cut-off length, and says what is wrong', async () => {
    const file = H.cameraHeic();
    for (let n = 16; n < file.length; n += 7) {
      const r = await analyze(file.subarray(0, n));
      assert.ok(Array.isArray(r.warnings), `cut at ${n}`);
    }
    const r = await analyze(file.subarray(0, file.length - 10));
    assert.equal(r.warnings[0], 'The HEIC file appears truncated inside the "mdat" box.');
    assert.ok(r.warnings.includes('The XMP item could not be read (data outside the file).'));
  });

  it('reports a missing meta box, primary item or picture handler', async () => {
    let r = await analyze(H.box('ftyp', 'heic', I.be32(0), 'mif1heic'));
    assert.deepEqual(r.warnings, ['Part of the HEIC structure could not be read (no meta box).']);
    r = await analyze(heif({ primary: 9, items: [image(1)] }));
    assert.deepEqual(r.warnings, ['The primary image item is missing.']);
    r = await analyze(heif({ items: [image(1)], handler: 'vide' }));
    assert.deepEqual(r.warnings, ['The meta box is for "vide" data, not pictures.']);
  });

  it('reads 64-bit box sizes, uuid boxes and boxes that run to the end', async () => {
    const r = await analyze(heif({ items: [image(1), { id: 2, type: 'Exif', data: H.exifItem(I.cameraExif()) }], largeMdat: true, before: [H.box('uuid', new Uint8Array(16), 'x')] }));
    assert.deepEqual([r.exif.fields.make, r.warnings], ['TestCam', []]);
    const toEnd = heif({ items: [image(1)] });
    const mdat = Buffer.from(toEnd).lastIndexOf('mdat') - 4;
    toEnd.set([0, 0, 0, 0], mdat);
    assert.deepEqual((await analyze(toEnd)).warnings, []);
  });

  it('reports boxes smaller than their header, and damaged boxes inside meta', async () => {
    const tiny = I.concat(H.box('ftyp', 'heic', I.be32(0), 'mif1heic'), I.be32(4), 'meta');
    assert.deepEqual((await analyze(tiny)).warnings, ['Part of the HEIC file could not be read (a "meta" box smaller than its header).', 'Part of the HEIC structure could not be read (no meta box).']);
    // An iloc box that says it holds more items than it does.
    const file = heif({ items: [image(1)] });
    const at = Buffer.from(file).indexOf('iloc') + 4 + 4 + 2;
    file.set([0, 50], at);
    assert.match((await analyze(file)).warnings.join(' '), /The "iloc" box could not be read \(a box shorter than its contents\)/);
  });

  it('keeps to its limits: boxes, items, extents, references, depth and pieces', async () => {
    const many = I.concat(H.box('ftyp', 'heic', I.be32(0), 'mif1heic'), Array.from({ length: B.MAX_BOXES + 5 }, () => I.concat(I.be32(8), 'free')));
    assert.match((await analyze(many)).warnings[0], /too many boxes/);
    const items = Array.from({ length: B.MAX_ITEMS + 3 }, (_, i) => ({ id: i + 1, type: 'hvc1', data: [] }));
    const r = await analyze(heif({ items, ilocVersion: 2, infeVersion: 3 }));
    assert.ok(r.warnings.includes(`Only the first ${B.MAX_ITEMS} items were read.`));
    assert.ok(r.warnings.includes(`Only the first ${B.MAX_ITEMS} item locations were read.`));
    const pieces = await analyze(heif({ items: [image(1), { id: 2, type: 'Exif', data: H.exifItem(I.cameraExif()), pieces: B.MAX_EXTENTS + 1 }] }));
    assert.match(pieces.warnings.join(' '), /The "iloc" box could not be read \(an item in 257 pieces\)/);
    const refs = await analyze(heif({ items: [image(1)], refs: Array.from({ length: 5 }, () => ({ type: 'auxl', from: 1, to: new Array(5000).fill(1) })) }));
    assert.match(refs.warnings.join(' '), /too many item references/);
    assert.throws(() => B.children(I.bytes(''), { type: 'x', dataStart: 0, end: 0 }, B.boxBudget(), B.MAX_DEPTH + 1), /nested too deeply/);
    // Pieces of pieces: each hop multiplies them, up to the limit.
    const source = { id: 3, type: 'mime', data: new Uint8Array(B.MAX_EXTENTS), pieces: B.MAX_EXTENTS };
    const middle = { id: 4, type: 'mime', method: 2, extents: Array.from({ length: B.MAX_EXTENTS }, () => ({ index: 1, offset: 0, length: B.MAX_EXTENTS })) };
    const top = { id: 2, type: 'Exif', method: 2, extents: Array.from({ length: 2 }, () => ({ index: 1, offset: 0, length: 0 })) };
    const hops = await analyze(heif({ items: [image(1), top, middle, source], refs: [{ type: 'iloc', from: 2, to: [4] }, { type: 'iloc', from: 4, to: [3] }] }));
    assert.deepEqual(hops.warnings, ['The Exif item could not be read (data in too many pieces).']);
  });
});
