'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const B = require('../../assets/js/bytes.js');

describe('bytes.js', () => {
  it('reads ASCII safely past the end', () => {
    assert.equal(B.ascii(Uint8Array.from([0x41, 0x42, 0x43]), 1, 10), 'BC');
    assert.equal(B.ascii(new Uint8Array(0), 0, 4), '');
  });

  it('cleans control characters and trailing NULs', () => {
    assert.equal(B.cleanText('  a\u0000b\u0007c\u001f\u007f \u0000\u0000'), 'abc');
    assert.equal(B.cleanText('line\nnext\tTab'), 'line\nnext\tTab');
  });

  it('truncates to MAX_TEXT_LENGTH by default', () => {
    assert.equal(B.MAX_TEXT_LENGTH, 20000);
    const long = 'x'.repeat(20001);
    assert.equal(B.truncate(long), 'x'.repeat(20000) + '… [truncated]');
    assert.equal(B.truncate('abcdef', 3), 'abc… [truncated]');
    assert.equal(B.truncate('abc', 3), 'abc');
  });

  it('formats and picks numbers', () => {
    assert.equal(B.round(1.23456, 2), 1.23);
    assert.equal(B.fmtNum(NaN), 'Undefined');
    assert.equal(B.fmtNum(3), '3');
    assert.equal(B.fmtNum(1 / 3), '0.333333');
    assert.equal(B.num([5, 6]), 5);
    assert.equal(B.num(Uint8Array.of(9)), 9);
    assert.equal(B.num(NaN), null);
    assert.equal(B.num('5'), null);
    assert.equal(B.str('  hi '), 'hi');
    assert.equal(B.str('   '), null);
    assert.equal(B.pad2(7), '07');
  });

  it('finds bytes within bounds and checks printability', () => {
    const b = Uint8Array.from([1, 0, 2, 0]);
    assert.equal(B.indexOfByte(b, 0, 2, 4), 3);
    assert.equal(B.indexOfByte(b, 9, 0, 4), -1);
    assert.equal(B.isPrintable(Uint8Array.from([0x41, 0x7e, 0])), true);
    assert.equal(B.isPrintable(Uint8Array.from([0x41, 0, 0x42])), false);
  });

  it('inflates zlib data', async () => {
    const out = await B.inflate(zlib.deflateSync(Buffer.from('hello')));
    assert.equal(Buffer.from(out).toString(), 'hello');
  });

  it('returns null for corrupt data and past MAX_INFLATED_BYTES', async () => {
    assert.equal(B.MAX_INFLATED_BYTES, 8 * 1024 * 1024);
    assert.equal(await B.inflate(Uint8Array.from([1, 2, 3, 4])), null);
    assert.equal(await B.inflate(zlib.deflateSync(Buffer.alloc(B.MAX_INFLATED_BYTES + 1))), null);
    const exact = await B.inflate(zlib.deflateSync(Buffer.alloc(B.MAX_INFLATED_BYTES)));
    assert.equal(exact.length, B.MAX_INFLATED_BYTES);
  });
});
