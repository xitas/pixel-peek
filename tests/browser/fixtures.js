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

/**
 * Run `action` (adding a file, or a button that opens one), then wait until
 * the results of the file named `name` are really there, with every check done.
 *
 * aria-busy="false" alone isn't enough: #results starts with it, and the page
 * sets "true" only once the file is parsed. So the preview's address is noted
 * first: every file gets a new blob: URL, set in the same step that sets
 * aria-busy="true". The wait ends only when #results is visible, its title is
 * `name`, the preview has a new address, and aria-busy is "false". This also
 * holds when an earlier file, even the same one, is still shown.
 */
async function openResults(page, name, action, { timeout } = {}) {
  const before = await page.locator('#preview-img').getAttribute('src');
  await action();
  await base.expect.poll(() => page.evaluate(([n, earlier]) => {
    const results = document.querySelector('#results');
    const src = document.querySelector('#preview-img').getAttribute('src');
    return !!results && !results.hidden && results.getAttribute('aria-busy') === 'false'
      && document.querySelector('#results-title').textContent === n && !!src && src !== earlier;
  }, [name, before]), { message: `the results of ${name}`, timeout, intervals: [50, 100, 200] }).toBe(true);
}

/**
 * Whether this project can check that a setting is still there after a reload
 * or a new visit. Not in chromium-file: there Chromium sometimes gives a
 * file:// page with this Content-Security-Policy an empty localStorage right
 * after a reload (13 of 80 reloads under load; never over http, and never
 * without the policy, which must stay as it is). That part is left out there
 * only; the other three projects check remembering in both browsers.
 */
const checksSettingsAfterReload = () => test.info().project.name !== 'chromium-file';

module.exports = { test, expect: base.expect, samplePng, payload, openResults, checksSettingsAfterReload };
