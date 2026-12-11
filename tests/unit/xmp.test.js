'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const { parseXmp, decodeEntities } = require('../../assets/js/xmp.js');

const value = (r, key) => (r.fields.find((f) => f.key === key) || {}).value;

describe('xmp.js', () => {
  it('reads attributes, single elements and rdf lists', () => {
    const xml = I.xmp({ rights: 'CC0', title: 'Sunset &amp; &lt;sea&gt; <b>bold</b>' });
    const r = parseXmp(xml);
    assert.equal(r.size, xml.length);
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
});
