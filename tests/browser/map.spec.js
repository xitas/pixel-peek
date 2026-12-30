// @ts-check
'use strict';
/* The offline GPS map: drawn from the bundled data, zoomed by keyboard and mouse, and never online. */
const { test, expect, payload } = require('./fixtures.js');
const { FILES } = require('../helpers/rich.js');

test('draws the map offline, zooms by keyboard and mouse, and never contacts a server', async ({ page, appUrl, context }) => {
  const origin = new URL(appUrl).origin;
  const outside = [];
  page.on('request', (r) => {
    const url = r.url();
    if (!/^(file|blob|data):/.test(url) && new URL(url).origin !== origin) outside.push(url);
  });
  const popups = [];
  context.on('page', (p) => popups.push(p.url()));

  await page.goto(appUrl);
  // No GPS, no map data.
  await page.setInputFiles('#file-input', payload('plain.png', require('../helpers/images.js').png()));
  await expect(page.locator('#results-title')).toHaveText('plain.png');
  expect(await page.evaluate(() => 'PixelPeekWorld' in window)).toBe(false);

  // A location only in XMP, in the open Atlantic: on the map, and High in the report.
  const I = require('../helpers/images.js');
  const xmpOnly = I.png({ before: [I.P.itxt('XML:com.adobe.xmp', I.xmp({ extra: '<exif:GPSLatitude>47,30.5N</exif:GPSLatitude><exif:GPSLongitude>35,15.25W</exif:GPSLongitude>' }))] });
  await page.setInputFiles('#file-input', payload('at-sea.png', xmpOnly));
  await expect(page.locator('#card-gps .gps-map')).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('#card-gps')).toContainText('47.508333, -35.254167');
  await expect(page.locator('#privacy-list .finding').filter({ hasText: 'GPS location' }).locator('.level')).toHaveText('High');

  await page.setInputFiles('#file-input', payload('beach.jpg', await FILES.jpeg(), 'image/jpeg'));
  const map = page.locator('#card-gps .gps-map');
  await expect(map).toHaveAttribute('data-state', 'ready');
  await expect(map.locator('.map-place')).toHaveText('In France, by the offline map.');
  await expect(map.locator('.map-land path')).toHaveCount(242);
  await expect(map.locator('.map-arrow')).toHaveAttribute('transform', 'rotate(180.5)');

  // Keyboard: + and − on the focused map, 0 for the whole world.
  const svg = map.locator('.map-svg');
  await svg.focus();
  await page.keyboard.press('+');
  await expect(svg).toHaveAttribute('data-zoom', 'region');
  await expect(map.getByRole('button', { name: 'Region' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('+');
  await expect(svg).toHaveAttribute('viewBox', '178.2945 39.1417 8 4');
  await page.keyboard.press('-');
  await expect(svg).toHaveAttribute('data-zoom', 'region');
  await page.keyboard.press('0');
  await expect(svg).toHaveAttribute('viewBox', '0 0 360 180');
  // Mouse: the buttons, and a double-click on the map.
  await map.getByRole('button', { name: 'Close' }).click();
  await expect(svg).toHaveAttribute('data-zoom', 'close');
  await map.getByRole('button', { name: 'World' }).click();
  await svg.dblclick();
  await expect(svg).toHaveAttribute('data-zoom', 'region');

  // OpenStreetMap: only a link, opened by the user, with a note beside it.
  const osm = map.getByRole('link', { name: 'Open in OpenStreetMap' });
  await expect(osm).toHaveAttribute('href', 'https://www.openstreetmap.org/?mlat=48.8583&mlon=2.2945#map=15/48.8583/2.2945');
  await expect(osm).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(osm).toHaveAttribute('target', '_blank');
  await expect(map.locator('.map-osm-note')).toHaveText('This opens OpenStreetMap and sends it these coordinates.');

  // Copying: three formats.
  await expect(map.getByRole('button', { name: /^Copy/ })).toHaveText(['Copy decimal', 'Copy degrees, minutes, seconds', 'Copy geo: link']);

  await expect(page.locator('#results')).toHaveAttribute('aria-busy', 'false', { timeout: 15000 });
  expect(popups).toEqual([]);
  expect(outside).toEqual([]);
  // The Content-Security-Policy is unchanged.
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', "connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'");
});
