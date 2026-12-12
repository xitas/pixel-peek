'use strict';
/* Every safety limit, exactly at the limit and one over it. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const I = require('../helpers/images.js');
const MD = require('../helpers/load.js').metadata();
const B = require('../../assets/js/bytes.js');
const TIFF = require('../../assets/js/tiff.js');
const E = require('../../assets/js/exif.js');
const V = require('../../assets/js/view.js');
const { parseIcc } = require('../../assets/js/icc.js');
const { parseXmp } = require('../../assets/js/xmp.js');

const { T, J, P } = I;
const ascii = (tag, value) => ({ tag, type: T.ASCII, value });
const short = (tag, value) => ({ tag, type: T.SHORT, value });
const enc = (r) => Object.fromEntries(r.encoding);
const exif = (opts) => E.interpretExif(parse({ ifd0: [], ...opts }));
const CUT = '… [truncated]';
const analyze = (u8) => MD.analyze(Uint8Array.from(u8).buffer);
const parse = (opts) => {
  const u8 = I.tiff(opts);
  return TIFF.parseTiff(u8.buffer, 0, u8.length);
};
const one = { tag: 1, type: T.SHORT, value: 1 };

describe('limits: at and just over', () => {
  it('directory entries (1,024)', () => {
    const read = (n) => parse({ ifd0: Array.from({ length: n }, (_, i) => ({ ...one, tag: 0x1000 + i })) }).ifd0.tags;
    assert.equal(read(1024).size, 1024);
    assert.equal(read(1025).size, 1024);
    assert.equal(read(1025).has(0x1000 + 1024), false);
  });

  it('array values (4,096)', () => {
    const read = (n) => TIFF.getTag(parse({ ifd0: [{ tag: 1, type: T.SHORT, value: new Array(n).fill(7) }] }).ifd0, 1);
    assert.equal(read(4096).length, 4096);
    assert.deepEqual(read(4097), { omitted: true, count: 4097 });
  });

  it('directories (512)', () => {
    // `pages` counts the directories after the first one.
    assert.equal(parse({ ifd0: [one], pages: 510 }).directoryCount, 511);
    assert.equal(parse({ ifd0: [one], pages: 511 }).directoryCount, 512);
    assert.equal(parse({ ifd0: [one], pages: 512 }).directoryCount, 512);
  });

  it('inflated bytes (8 MB), for helpers, zTXt and iCCP', async () => {
    const size = B.MAX_INFLATED_BYTES;
    assert.equal((await B.inflate(zlib.deflateSync(Buffer.alloc(size)))).length, size);
    assert.equal(await B.inflate(zlib.deflateSync(Buffer.alloc(size + 1))), null);
    const ztxt = async (n) => (await analyze(I.png({ before: [P.ztxt('k', 'a'.repeat(n))] }))).text[0].value;
    assert.ok((await ztxt(size)).startsWith('aaa'));
    assert.equal(await ztxt(size + 1), '(compressed text could not be decoded in this browser)');
    const big = new Uint8Array(size + 1);
    big.set(I.icc());
    assert.deepEqual((await analyze(I.png({ before: [P.iccp('Name', big)] }))).icc, { description: 'Name' });
    assert.equal((await analyze(I.png({ before: [P.iccp('Name', big.subarray(0, size))] }))).icc.description, 'PixelPeek Test RGB');
  });

  it('text length (20,000) in PNG text and JPEG and GIF comments', async () => {
    const read = [
      (s) => I.png({ before: [P.text('k', s)] }),
      (s) => I.jpeg([I.J.com(s), I.J.sof()]),
      (s) => I.gif({ comment: s }),
    ];
    for (const make of read) {
      assert.equal((await analyze(make('x'.repeat(20000)))).text[0].value, 'x'.repeat(20000));
      assert.equal((await analyze(make('x'.repeat(20001)))).text[0].value, 'x'.repeat(20000) + CUT);
    }
  });

  it('raw tag text (2,000) and XMP fields (1,000)', () => {
    const raw = (n) => E.listTags(parse({ ifd0: [{ tag: 0x010e, type: T.ASCII, value: 'd'.repeat(n) }] }).ifd0, E.IFD0_TAGS, true)[0].value;
    assert.equal(raw(2000), 'd'.repeat(2000));
    assert.equal(raw(2001), 'd'.repeat(2000) + CUT);
    const xmp = (n) => parseXmp(`<x xmp:CreatorTool="${'a'.repeat(n)}"/>`).fields[0].value;
    assert.equal(xmp(1000), 'a'.repeat(1000));
    assert.equal(xmp(1001), 'a'.repeat(1000) + CUT);
  });

  it('ICC tags (256)', () => {
    const profile = (index) => {
      const p = new Uint8Array(132 + 300 * 12 + 40);
      p.set(I.bytes('acsp'), 36);
      p.set(I.be32(300), 128);
      const at = 132 + 300 * 12;
      p.set(I.concat('desc', I.be32(at), I.be32(17)), 132 + index * 12);
      p.set(I.concat('desc', I.be32(0), I.be32(5), 'Deep', 0), at);
      return parseIcc(p).description;
    };
    assert.equal(profile(255), 'Deep', 'tag number 256 is read');
    assert.equal(profile(256), null, 'tag number 257 is not');
  });

  it('file size (100 MB)', () => {
    const check = (size) => V.validateFile({ name: 'a.png', size, type: '' });
    assert.equal(check(V.MAX_FILE_SIZE), null);
    assert.match(check(V.MAX_FILE_SIZE + 1), /too large \(just over 100 MB\)\. The limit is 100 MB\./);
    assert.equal(V.LARGE_FILE_SIZE, 25 * 1024 * 1024);
  });
});

describe('limits: text, layout and total inflated data', () => {
  it('text entries (2,000) with a warning', async () => {
    const run = (n) => analyze(I.jpeg([...new Array(n).fill(J.com('x')), J.sof()]));
    const at = await run(2000);
    assert.deepEqual([at.text.length, at.warnings], [2000, []]);
    const over = await run(2001);
    assert.deepEqual([over.text.length, over.warnings], [2000, ['Only the first 2,000 text entries are shown.']]);
  });

  it('chunk layout entries (500) and PNG keywords (200)', async () => {
    const layout = async (n) => enc(await analyze(I.png({ before: Array.from({ length: n - 3 }, (_, i) => I.pngChunk(i % 2 ? 'aaAa' : 'bbBb')) })))['Chunk layout'];
    assert.ok((await layout(500)).endsWith('IDAT, IEND'));
    assert.ok((await layout(501)).endsWith('IDAT, … (more chunks)'));
    const key = async (n) => (await analyze(I.png({ before: [P.text('k'.repeat(n), 'v')] }))).text[0].key;
    assert.equal(await key(200), 'k'.repeat(200));
    assert.equal(await key(201), 'k'.repeat(200) + CUT);
  });

  it('EXIF fields (20,000) and ICC descriptions (1,000)', () => {
    const field = (n) => exif({ ifd0: [ascii(0x010e, 'd'.repeat(n))] }).fields.description;
    assert.equal(field(20000), 'd'.repeat(20000));
    assert.equal(field(20001), 'd'.repeat(20000) + CUT);
    const icc = (n) => parseIcc(I.icc({ description: 'd'.repeat(n) })).description;
    assert.equal(icc(1000), 'd'.repeat(1000));
    assert.equal(icc(1001), 'd'.repeat(1000) + CUT);
  });

  it('inflated data per file (32 MB), counting tiny blocks too', async () => {
    const block = P.ztxt('k', 'a'.repeat(B.MAX_INFLATED_BYTES));
    const run = async (n) => {
      const r = await analyze(I.png({ before: new Array(n).fill(block) }));
      return [r.text.filter((t) => t.value.startsWith('aaa')).length, r.warnings.length];
    };
    assert.deepEqual(await run(4), [4, 0]);
    assert.deepEqual(await run(5), [4, 1]);
    const budget = B.inflateBudget();
    for (let i = 0; i < 2048; i++) await B.inflate(Uint8Array.of(1), budget);
    assert.equal(budget.left, 0);
  });

  it('TIFF values (twice the file plus 64 KB)', () => {
    const imageData = new Uint8Array(1000);
    const read = (n) => parse({ imageData, ifd0: Array.from({ length: n }, (_, i) => ({ tag: 0xc000 + i, type: T.UNDEFINED, count: 1000, offset: 8 })) });
    const size = 8 + 1000 + 2 + 4; // header, data, entry count, next pointer; plus 12 per entry
    const fits = Math.floor((2 * (size + 12 * 100 + 24) + 64 * 1024 - 8) / 1000);
    assert.deepEqual([read(60).warnings, fits > 60], [[], true]);
    assert.equal(read(fits + 40).warnings.length, 1);
  });
});

describe('limits: hostile files', () => {
  it('TIFF entries sharing the same bytes do not multiply memory use', () => {
    const imageData = new Uint8Array(64 * 1024);
    const ifd0 = Array.from({ length: 1000 }, (_, i) => ({ tag: 0xc000 + i, type: T.UNDEFINED, count: 65000, offset: 8 }));
    const result = parse({ ifd0, imageData });
    assert.deepEqual(result.warnings, ['Some tags were skipped because many of them point at the same data.']);
    const { tags } = result.ifd0;
    const buffers = new Set([...tags.values()].map((e) => e.value.buffer).filter(Boolean));
    const held = [...buffers].reduce((n, b) => n + b.byteLength, 0);
    assert.ok(held < 1024 * 1024, `a 78 KB file makes the parser hold ${Math.round(held / 1048576)} MB`);
  });

  it('skipping directory entries over the limit adds a warning', async () => {
    const ifd0 = Array.from({ length: 1025 }, (_, i) => short(0x1000 + i, 1));
    const r = await analyze(I.tiff({ ifd0: [short(0x0100, 1), short(0x0101, 1), ...ifd0] }));
    assert.deepEqual(r.warnings, ['Only the first 1,024 of 1,027 tags in a directory were read.']);
    assert.deepEqual((await analyze(I.tiff({ ifd0: ifd0.slice(0, 1024) }))).warnings, []);
  });

  it('a page count cut off at the limit is not shown as exact', async () => {
    const pages = async (n) => enc(await analyze(I.tiff({ ifd0: [short(0x0100, 1), short(0x0101, 1)], pages: n - 1 })))['Image directories (pages)'];
    assert.deepEqual([await pages(511), await pages(512), await pages(513)], ['511', '512', '512 or more pages']);
  });

  it('inflated data is capped per file, not only per chunk', async () => {
    const chunk = P.ztxt('k', 'a'.repeat(B.MAX_INFLATED_BYTES));
    const r = await analyze(I.png({ before: new Array(12).fill(chunk) }));
    const decoded = r.text.filter((t) => t.value.startsWith('aaa')).length;
    assert.ok(decoded < 12, '12 chunks of 8 KB inflate to 96 MB');
  });

  it('the number of embedded text entries is capped', async () => {
    const r = await analyze(I.jpeg(new Array(20000).fill(J.com('x'))));
    assert.ok(r.text.length < 20000, '20,000 comments become 20,000 rows');
  });

  it('the chunk layout text is capped', async () => {
    const chunks = Array.from({ length: 10000 }, (_, i) => I.pngChunk(i % 2 ? 'aaAa' : 'bbBb'));
    assert.ok(enc(await analyze(I.png({ before: chunks })))['Chunk layout'].length <= B.MAX_TEXT_LENGTH);
  });

  it('EXIF fields are capped like other text', () => {
    assert.ok(exif({ ifd0: [ascii(0x010e, 'd'.repeat(50000))] }).fields.description.length < 25000);
  });

  it('ICC descriptions are capped like other text', async () => {
    assert.ok((await analyze(I.png({ before: [P.iccp('n', I.icc({ description: 'd'.repeat(50000) }))] }))).icc.description.length < 25000);
  });

  it('PNG text keywords are capped (the format allows 79 characters)', async () => {
    assert.ok((await analyze(I.png({ before: [P.text('k'.repeat(50000), 'v')] }))).text[0].key.length < 25000);
  });

  // @@fixed
});
