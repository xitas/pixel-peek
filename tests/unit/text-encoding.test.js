'use strict';
/* Text in the encodings files really use, whatever they claim. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const MD = require('../helpers/load.js').metadata();
const B = require('../../assets/js/bytes.js');
const TIFF = require('../../assets/js/tiff.js');
const E = require('../../assets/js/exif.js');

const { T, J, P } = I;
const analyze = (u8) => MD.analyze(Uint8Array.from(u8).buffer);
const parse = (opts) => {
  const u8 = I.tiff({ ifd0: [], ...opts });
  return TIFF.parseTiff(u8.buffer, 0, u8.length);
};
const exif = (opts) => E.interpretExif(parse(opts));
const gps = (...tags) => {
  const t = parse({ gps: tags });
  return E.interpretGps(t.gps, t.littleEndian);
};
const ascii = (tag, value) => ({ tag, type: T.ASCII, value });
const raw = (x, id) => x.groups.flatMap((g) => g.tags).find((t) => t.id === id).value;

describe('text encodings', () => {
  it('decodes UTF-8, Latin-1 and UTF-16 with a byte order mark', () => {
    assert.equal(B.decodeText(I.utf8('Zoë 日本 😀')), 'Zoë 日本 😀');
    assert.equal(B.decodeText(I.bytes('Zo\xeb \x80')), 'Zoë €', 'Latin-1 as browsers read it (Windows-1252)');
    assert.equal(B.decodeText(I.concat([0xff, 0xfe], Buffer.from('é日', 'utf16le'))), 'é日');
    assert.equal(B.decodeText(I.concat([0xfe, 0xff], Buffer.from('é日', 'utf16le').swap16())), 'é日');
    assert.equal(B.decodeText(new Uint8Array(0)), '');
  });

  it('counts UTF-8 bytes', () => {
    for (const s of ['', 'abc', 'é', '日本', '😀a', 'a\ud800b']) assert.equal(B.utf8Length(s), I.utf8(s).length, JSON.stringify(s));
  });

  it('never cuts a character in half', () => {
    const family = '👩‍👩‍👧‍👦'; // one character of 11 units
    for (let max = 1; max < 12; max++) assert.equal(B.truncate(`a${family}b`, max), 'a… [truncated]');
    assert.equal(B.truncate(`a${family}b`, 12), `a${family}… [truncated]`);
    assert.equal(B.truncate('é'.repeat(100), 101), `${'é'.repeat(50)}… [truncated]`);
    assert.ok(B.truncate('😀'.repeat(20000)).isWellFormed());
    assert.equal(B.truncate(family, 4).length, 3 + '… [truncated]'.length, 'one longer than the limit is cut between code points');
  });

  it('reads Unicode comments in either byte order, whatever the file says', () => {
    const comment = (text, le) => I.concat('UNICODE\0', le ? Buffer.from(text, 'utf16le') : Buffer.from(text, 'utf16le').swap16());
    for (const le of [true, false]) {
      for (const fileOrder of [true, false, undefined]) assert.equal(E.decodeUserComment(comment('Zoë', le), fileOrder), 'Zoë');
      assert.equal(E.decodeUserComment(comment('日本', le), le), '日本', 'no zeros to go by: the file order decides');
    }
  });

  it('reads JIS comments and reports unreadable ones', () => {
    const jis = (...body) => ({ exif: [{ tag: 0x9286, type: T.UNDEFINED, value: I.concat('JIS\0\0\0\0\0', body) }] });
    assert.equal(exif(jis(0x1b, 0x24, 0x42, 0x46, 0x7c, 0x4b, 0x5c, 0x1b, 0x28, 0x42)).fields.userComment, '日本');
    assert.equal(raw(exif(jis(0xff, 0xff, 0xff)), '0x9286'), '3 bytes of text that could not be decoded');
    assert.equal(raw(exif(jis(0, 0x20, 0)), '0x9286'), '(empty)');
  });

  it('reads PNG text as UTF-8 when it is, and a GIF character split between blocks', async () => {
    const r = await analyze(I.png({ before: [P.text('a', I.utf8('Zoë')), I.pngChunk('zTXt', I.concat('b', 0, 0, I.deflate(I.utf8('日本')))), P.text('c', 'Zo\xeb')] }));
    assert.deepEqual(r.text.map((t) => t.value), ['Zoë', '日本', 'Zoë']);
    const gif = await analyze(I.gif({ comment: I.utf8(`${'a'.repeat(254)}é`) }));
    assert.equal(gif.text[0].value, `${'a'.repeat(254)}é`);
  });

  it('words every copyright combination', () => {
    const c = (v) => exif({ ifd0: [ascii(0x8298, v)] });
    assert.equal(c('Ann').fields.copyright, 'Ann');
    assert.equal(c('Ann\0Ed').fields.copyright, 'Ann (editor: Ed)');
    assert.equal(c(' \0Ed').fields.copyright, 'Ed (editor)');
    assert.equal(c('Ann\0').fields.copyright, 'Ann');
    assert.equal(raw(c('Ann\0Ed'), '0x8298'), 'Ann (editor: Ed)');
    assert.equal(exif({ ifd0: [ascii(0x010f, 'Cam\0junk')] }).fields.make, 'Cam', 'other tags hold one text');
  });

  it('Latin-1 bytes in EXIF text are readable', () => {
    assert.equal(exif({ ifd0: [{ tag: 0x8298, type: T.ASCII, value: I.bytes('\xa9 Zo\xeb') }] }).fields.copyright, '© Zoë');
  });

  it('Latin-1 bytes in JPEG comments are readable', async () => {
    assert.equal((await analyze(I.jpeg([I.jpegSeg(0xfe, 'Zo\xeb'), J.sof()]))).text[0].value, 'Zoë');
  });

  it('UTF-8 in a user comment marked ASCII is readable', () => {
    assert.equal(E.decodeUserComment(I.concat('ASCII\0\0\0', I.utf8('Zoë'))), 'Zoë');
  });

  it('UTF-8 GIF comments are readable', async () => {
    assert.equal((await analyze(I.gif({ comment: I.utf8('Zoë') }))).text[0].value, 'Zoë');
  });

  it('XMP in GIF files is decoded as UTF-8', async () => {
    const r = await analyze(I.gif({ xmpPacket: I.xmp({ creator: 'Zoë' }) }));
    assert.equal(r.xmp.fields.find((f) => f.key === 'dc:creator').value, 'Zoë');
  });

  it('a JIS user comment is not reported as empty', () => {
    const x = exif({ exif: [{ tag: 0x9286, type: T.UNDEFINED, value: I.concat('JIS\0\0\0\0\0', [0x1b, 0x24, 0x42, 0x46, 0x7c]) }] });
    assert.notEqual(raw(x, '0x9286'), '(empty)');
  });

  it('a little-endian Unicode GPS processing method is readable', () => {
    assert.equal(gps({ tag: 0x1b, type: T.UNDEFINED, value: I.concat('UNICODE\0', Buffer.from('GPS', 'utf16le')) }).processingMethod, 'GPS');
  });

  it('truncating text does not cut an emoji in half', () => {
    assert.ok(B.truncate('a😀', 2).isWellFormed());
  });

  it('the editor in a two-part EXIF copyright is kept', () => {
    assert.match(exif({ ifd0: [ascii(0x8298, 'Ann\0Ed')] }).fields.copyright, /Ann.*Ed/);
  });

  it('XMP in an ImageMagick APP1 profile is read without a false EXIF warning', async () => {
    const r = await analyze(I.png({ before: [P.rawProfile('APP1', I.concat('http://ns.adobe.com/xap/1.0/\0', I.xmp()))] }));
    assert.deepEqual(r.warnings, []);
    assert.ok(r.xmp);
  });
});
