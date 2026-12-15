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
    const bytes = await blobBytes(zip.finish());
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
    assert.deepEqual(unzip(await blobBytes(zip.finish())).entries.map((e) => e.name), names);
  });

  it('writes an empty archive, and dates outside the DOS range', async () => {
    assert.deepEqual(unzip(await blobBytes(Z.createZip().finish())).entries, []);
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
