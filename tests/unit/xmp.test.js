'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const MD = require('../helpers/load.js').metadata();
const { parseXmp, decodeEntities } = require('../../assets/js/xmp.js');

const { J } = I;
const analyze = (u8) => MD.analyze(Uint8Array.from(u8).buffer);
const value = (r, key) => (r.fields.find((f) => f.key === key) || {}).value;

describe('xmp.js', () => {
  it('reads attributes, single elements and rdf lists', () => {
    const xml = I.xmp({ rights: 'CC0', title: 'Sunset &amp; &lt;sea&gt; <b>bold</b>' });
    const r = parseXmp(xml);
    assert.equal(r.size, I.utf8(xml).length);
    assert.equal(value(r, 'xmp:CreatorTool'), 'PixelPeek Builder 1.0');
    assert.equal(value(r, 'xmp:CreateDate'), '2024-05-06T07:08:09+02:00');
    assert.equal(value(r, 'dc:title'), 'Sunset & <sea> bold', 'markup is stripped, then entities decoded');
    assert.equal(value(r, 'dc:subject'), 'beach, evening');
    assert.equal(value(r, 'dc:rights'), 'CC0');
    assert.equal(value(r, 'xmpMM:DocumentID'), 'xmp.did:1234');
  });

  it('keeps fields in a fixed order with readable labels', () => {
    const r = parseXmp(I.xmp());
    assert.deepEqual(r.fields.map((f) => f.label), ['Creator tool', 'Create date', 'Title', 'Creator', 'Keywords', 'Document ID']);
  });

  it('decodes entities once, with &amp; last', () => {
    assert.equal(decodeEntities('&lt;b&gt; &quot;x&quot; &apos;y&apos; &#233; &#xE9; &amp;lt;'), '<b> "x" \'y\' é é &lt;');
  });

  it('caps values at 1,000 characters and strips control characters', () => {
    const r = parseXmp(`<x xmp:CreatorTool="${'a'.repeat(1500)}"/><dc:creator>\u0007Bob</dc:creator>`);
    assert.equal(value(r, 'xmp:CreatorTool').length, 1000 + '… [truncated]'.length);
    assert.equal(value(r, 'dc:creator'), 'Bob');
  });

  it('returns no fields for unrelated or broken markup', () => {
    assert.deepEqual(parseXmp('<<<not xml').fields, []);
    assert.deepEqual(parseXmp('').fields, []);
  });

  it('shows XMP translations with their language', () => {
    const alt = (...items) => parseXmp(`<dc:title><rdf:Alt>${items.map(([lang, t]) => `<rdf:li xml:lang="${lang}">${t}</rdf:li>`).join('')}</rdf:Alt></dc:title>`).fields[0].value;
    assert.equal(alt(['x-default', 'Sea']), 'Sea');
    assert.equal(alt(['x-default', 'Sea'], ['en', 'Sea'], ['fr', 'Mer']), 'Sea (en) · Mer (fr)');
    assert.equal(alt(['x-default', 'Sea'], ['fr', 'Mer']), 'Sea (default) · Mer (fr)');
    assert.equal(alt(['x-default', 'Sea'], ['en', 'Sea']), 'Sea');
  });

  it('drops only an impossible character reference', () => {
    const r = parseXmp(I.xmp({ title: 'a&#x110000;b&#xD800;c&#99999999999;d' }));
    assert.equal(r.fields.find((f) => f.key === 'dc:title').value, 'abcd');
    assert.equal(r.fields.length, 6);
  });

  it('one invalid character reference does not drop all XMP fields', async () => {
    assert.ok((await analyze(I.jpeg([J.xmp(I.xmp({ title: 'x &#x110000;' }))]))).xmp.fields.length > 0);
  });

  it('the XMP packet size is counted in bytes', async () => {
    const xml = I.xmp({ creator: '日本' });
    assert.equal((await analyze(I.jpeg([J.xmp(xml)]))).xmp.size, I.utf8(xml).length);
  });

  it('translations of an XMP title are not joined into one title', () => {
    const r = parseXmp('<dc:title><rdf:Alt><rdf:li xml:lang="x-default">Sea</rdf:li><rdf:li xml:lang="fr">Mer</rdf:li></rdf:Alt></dc:title>');
    assert.notEqual(r.fields[0].value, 'Sea, Mer');
  });
});
