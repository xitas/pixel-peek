'use strict';
const base = require('@playwright/test');
const I = require('../helpers/images.js');

/** `appUrl` is set per project: the file:// page or the local server. */
const test = base.test.extend({
  appUrl: ['', { option: true }],
});

/** A decodable PNG with EXIF (incl. GPS) and text chunks. */
function samplePng() {
  return I.png({
    width: 12,
    height: 8,
    before: [I.P.exif(I.cameraExif()), I.P.text('Comment', '<img src=x onerror=alert(1)>'), I.P.itxt('XML:com.adobe.xmp', I.xmp())],
  });
}

const payload = (name, data, mimeType = 'image/png') => ({ name, mimeType, buffer: Buffer.from(data) });

module.exports = { test, expect: base.expect, samplePng, payload };
