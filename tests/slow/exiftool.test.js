'use strict';
/*
 * Compares key fields with exiftool. Skipped when exiftool isn't available.
 * Set EXIFTOOL to the exiftool script (run with perl) if it isn't on PATH.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { corpus } = require('../helpers/corpus.js');
const MD = require('../helpers/load.js').metadata();

function exiftoolCommand() {
  const candidates = process.env.EXIFTOOL ? [['perl', [process.env.EXIFTOOL]]] : [['exiftool', []]];
  for (const [cmd, pre] of candidates) {
    const r = spawnSync(cmd, [...pre, '-ver'], { encoding: 'utf8' });
    if (r.status === 0) return [cmd, pre];
  }
  return null;
}

const tool = exiftoolCommand();

describe('exiftool comparison', { skip: tool ? false : 'exiftool not found (set EXIFTOOL or install it)' }, () => {
  it('agrees on size, camera, dates, GPS, orientation, ICC and XMP', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-peek-exiftool-'));
    try {
      const files = corpus().filter((f) => !f.name.startsWith('bad-') && /\.(jpe?g|png|gif|webp|tif)$/.test(f.name) && f.data.length > 12);
      const ours = {};
      for (const f of files) {
        fs.writeFileSync(path.join(dir, f.name), f.data);
        try {
          ours[f.name] = await MD.analyze(f.data.buffer.slice(f.data.byteOffset, f.data.byteOffset + f.data.byteLength));
        } catch (err) {
          /* unsupported: nothing to compare */
        }
      }
      const [cmd, pre] = tool;
      const out = spawnSync(cmd, [...pre, '-j', '-n', '-G', '-charset', 'utf8', '-ImageWidth', '-ImageHeight', '-EXIF:Make', '-EXIF:Model', '-EXIF:Orientation',
        '-EXIF:DateTimeOriginal', '-EXIF:ISO', '-Composite:GPSLatitude', '-Composite:GPSLongitude', '-ICC_Profile:ProfileDescription', '-XMP:CreatorTool', dir], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      const theirs = JSON.parse(out.stdout);
      let compared = 0;
      for (const t of theirs) {
        const name = path.basename(t.SourceFile);
        const r = ours[name];
        if (!r) continue;
        const get = (suffix) => {
          const key = Object.keys(t).find((k) => k.endsWith(`:${suffix}`));
          return key ? t[key] : undefined;
        };
        const check = (label, a, b) => {
          if (b === undefined) return;
          compared++;
          assert.deepEqual(a, b, `${name}: ${label}`);
        };
        if (r.width) check('width', r.width, get('ImageWidth'));
        if (r.height) check('height', r.height, get('ImageHeight'));
        const f = r.exif ? r.exif.fields : {};
        check('make', f.make, t['EXIF:Make']);
        check('model', f.model, t['EXIF:Model']);
        check('orientation', r.exif && r.exif.orientation, t['EXIF:Orientation']);
        check('iso', f.iso, t['EXIF:ISO'] === undefined ? undefined : String(t['EXIF:ISO']));
        check('date', f.dateTaken && f.dateTaken.slice(0, 19), t['EXIF:DateTimeOriginal'] && t['EXIF:DateTimeOriginal'].replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3').slice(0, 19));
        check('latitude', r.gps && r.gps.latitude, t['Composite:GPSLatitude'] === undefined ? undefined : Math.round(t['Composite:GPSLatitude'] * 1e6) / 1e6);
        check('longitude', r.gps && r.gps.longitude, t['Composite:GPSLongitude'] === undefined ? undefined : Math.round(t['Composite:GPSLongitude'] * 1e6) / 1e6);
        check('icc', r.icc && r.icc.description, t['ICC_Profile:ProfileDescription']);
        const tool = r.xmp && r.xmp.fields.find((x) => x.key === 'xmp:CreatorTool');
        check('xmp', tool && tool.value, t['XMP:CreatorTool']);
      }
      assert.ok(compared > 40, `compared ${compared} values`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
