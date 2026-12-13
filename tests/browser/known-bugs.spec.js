// @ts-check
'use strict';
/*
 * Known bugs that need a real page, recorded but not fixed yet. Each test
 * describes the correct behavior and is marked test.fail(): it runs, must
 * fail, and turns the suite red once the bug is fixed, so the mark gets
 * removed.
 */
const { test, expect, samplePng, payload } = require('./fixtures.js');

test.beforeEach(async ({ page, appUrl }, info) => {
  test.skip(info.project.name !== 'chromium-file', 'one browser is enough for known bugs');
  await page.goto(appUrl);
});

const open = async (page, name, data) => {
  await page.setInputFiles('#file-input', payload(name, data));
  await expect(page.locator('#results')).toBeVisible();
};

// Fixed in Step 3.
test.fail('P2: reading a file can be cancelled', async ({ page }) => {
  await page.evaluate(() => {
    /** @type {any} */ (window).PixelPeekMetadata.analyze = () => new Promise(() => {});
  });
  await page.setInputFiles('#file-input', payload('slow.png', samplePng()));
  await expect(page.locator('#loading')).toBeVisible();
  await expect(page.getByRole('button', { name: /cancel/i })).toBeVisible({ timeout: 500 });
});

// Fixed in Step 4.
test.fail('P3: the GPS notice comes with a way to remove the location', async ({ page }) => {
  await open(page, 'gps.png', samplePng());
  await expect(page.locator('#card-gps .notice-warn')).toContainText('Consider removing location data');
  await expect(page.locator('#results').getByRole('button', { name: /(remove|without).*(location|gps|metadata)/i })).toBeVisible({ timeout: 500 });
});
