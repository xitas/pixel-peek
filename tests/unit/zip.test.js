'use strict';
/* The ZIP writer, checked with an independent reader (adm-zip, plus zlib's CRC-32): names, CRCs, sizes and contents. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Z = require('../../assets/js/zip.js');
const { unzip } = require('../helpers/unzip.js');

const blobBytes = async (blob) => Buffer.from(await blob.arrayBuffer());

describe('zip: writing archives', () => {
  it('stores files uncompressed with UTF-8 names and correct CRCs', async () => {
    const zip = Z.createZip();
    const files = [
      ['photo.jpg', crypto.randomBytes(5000)],
      ['Zoë – café 東京 😀.png', crypto.randomBytes(1234)],
      ['empty.txt', new Uint8Array(0)],
      ['skipped.txt', Buffer.from('a.tif: Cleaning TIFF files isn’t supported yet\r\n')],
    ];
    const when = new Date(2024, 4, 6, 7, 8, 10);
    for (const [name, data] of files) assert.equal(zip.add(name, Uint8Array.from(data), when), name);
    const bytes = await blobBytes(await zip.finish());
    assert.equal(zip.count, 4);
    const out = unzip(bytes);
    assert.equal(out.bad, null, 'every CRC checks out');
    assert.deepEqual(out.entries.map((e) => e.name), files.map(([n]) => n));
    for (const [i, e] of out.entries.entries()) {
      assert.ok(e.data.equals(Buffer.from(files[i][1])), e.name);
      assert.deepEqual([e.method, e.size, e.compressed, e.utf8], [0, files[i][1].length, files[i][1].length, true]);
      assert.deepEqual(e.date, [2024, 5, 6, 7, 8, 10]);
    }
  });

  it('writes each file to a sink as it is added, keeping only the directory', async () => {
    const written = [];
    const sink = { write: async (part) => written.push(Buffer.from(part)) };
    const zip = Z.createZip({ sink });
    const files = [['one.jpg', crypto.randomBytes(3000)], ['två.png', crypto.randomBytes(10)]];
    zip.add(files[0][0], Uint8Array.from(files[0][1]));
    await zip.flush();
    assert.equal(written.length, 2, 'the first file is out before the second is added');
    assert.ok(written[1].equals(files[0][1]));
    zip.add(files[1][0], Uint8Array.from(files[1][1]));
    assert.equal(await zip.finish(), null);
    const out = unzip(Buffer.concat(written));
    assert.equal(out.bad, null);
    assert.deepEqual(out.entries.map((e) => [e.name, e.utf8, e.data.equals(files.find(([n]) => n === e.name)[1])]), [['one.jpg', true, true], ['två.png', true, true]]);
    // The same files give the same archive either way.
    const plain = Z.createZip();
    for (const [n, d] of files) plain.add(n, Uint8Array.from(d), new Date(2024, 0, 1));
    const streamed = [];
    const again = Z.createZip({ sink: { write: async (p) => streamed.push(Buffer.from(p)) } });
    for (const [n, d] of files) again.add(n, Uint8Array.from(d), new Date(2024, 0, 1));
    await again.finish();
    assert.ok(Buffer.concat(streamed).equals(await blobBytes(await plain.finish())));
  });

  it('has a reader that notices a damaged file', async () => {
    const zip = Z.createZip();
    zip.add('a.bin', Uint8Array.from(crypto.randomBytes(100)));
    const bytes = await blobBytes(await zip.finish());
    bytes[40] ^= 0xff; // a byte of the file's data: its CRC no longer matches
    assert.equal(unzip(bytes).bad, 'a.bin');
  });

  it('makes names safe and unique', async () => {
    const zip = Z.createZip();
    const names = ['a.jpg', 'A.jpg', 'a.jpg', '../../etc/passwd', 'dir\\x.png', '.hidden', '', 'c:te\u0001st?.gif'].map((n) => zip.add(n, Uint8Array.of(1)));
    assert.deepEqual(names, ['a.jpg', 'A (2).jpg', 'a (3).jpg', '_.._etc_passwd', 'dir_x.png', 'hidden', 'file', 'c_test_.gif']);
    assert.deepEqual(unzip(await blobBytes(await zip.finish())).entries.map((e) => e.name), names);
  });

  it('writes an empty archive, and dates outside the DOS range', async () => {
    assert.deepEqual(unzip(await blobBytes(await Z.createZip().finish())).entries, []);
    assert.deepEqual(Z.dosDateTime(new Date(1970, 0, 1)), { time: 0, date: (1 << 5) | 1 }, 'before 1980: 1980');
    assert.equal(Z.dosDateTime(new Date(2200, 0, 1)).date >> 9, 127, 'after 2107: 2107');
    assert.deepEqual(Z.dosDateTime(new Date('invalid')), { time: 0, date: (0 << 9) | (1 << 5) | 1 });
  });

  it('refuses archives past the ZIP limits instead of writing a broken one', () => {
    const zip = Z.createZip();
    assert.throws(() => zip.add('x'.repeat(70000), Uint8Array.of(1)), /name is too long/);
    const full = Z.createZip();
    for (let i = 0; i < Z.MAX_ENTRIES; i++) full.add(`f${i}`, new Uint8Array(0));
    assert.throws(() => full.add('one more', new Uint8Array(0)), /too many files/);
  });
});
