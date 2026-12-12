'use strict';
/*
 * Compares key fields with exiftool. Skipped when exiftool isn't available.
 * Set EXIFTOOL to the exiftool script (run with perl) if it isn't on PATH.
 * In CI a missing exiftool is a failure, so a skip can't pass unnoticed.
 *
 * Values both tools report must match, except for DIFFERENT below, and
 * values only PixelPeek reports must be in ONLY_OURS, each with its reason.
 * CI also publishes the result as a notice, readable without a login.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const I = require('../helpers/images.js');
const { corpus } = require('../helpers/corpus.js');
const MD = require('../helpers/load.js').metadata();

const ONLY_OURS = {
  'png-text.png: xmp': 'exiftool reports no XMP from the compressed iTXt chunk of this file',
  'png-raw-profile.png: icc': 'PixelPeek names the sRGB chunk as the color profile; exiftool lists it as a rendering intent',
};
const DIFFERENT = {
  'iso-above-65535.jpg: iso': { ours: '102400', theirs: '65535', why: 'PixelPeek follows the newer sensitivity tag; exiftool shows each tag as stored' },
};
const EXTRA_FILES = [
  {
    name: 'iso-above-65535.jpg',
    data: I.jpeg([
      I.J.exif(I.tiff({ ifd0: [], exif: [{ tag: 0x8827, type: I.T.SHORT, value: 65535 }, { tag: 0x8830, type: I.T.SHORT, value: 2 }, { tag: 0x8832, type: I.T.LONG, value: 102400 }] })),
      I.J.sof(),
    ]),
  },
];

function exiftoolCommand() {
  const candidates = process.env.EXIFTOOL ? [['perl', [process.env.EXIFTOOL]]] : [['exiftool', []]];
  for (const [cmd, pre] of candidates) {
    const r = spawnSync(cmd, [...pre, '-ver'], { encoding: 'utf8' });
    if (r.status === 0) return [cmd, pre];
  }
  return null;
}

const tool = exiftoolCommand();

describe('exiftool comparison', { skip: tool || process.env.CI ? false : 'exiftool not found (set EXIFTOOL or install it)' }, () => {
  it('agrees on size, camera, dates, GPS, orientation, ICC and XMP', async (t) => {
    assert.ok(tool, 'exiftool must be installed in CI');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-peek-exiftool-'));
    try {
      const files = [...corpus(), ...EXTRA_FILES].filter((f) => !f.name.startsWith('bad-') && /\.(jpe?g|png|gif|webp|tif)$/.test(f.name) && f.data.length > 12);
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
        '-EXIF:DateTimeOriginal', '-EXIF:ISO', '-EXIF:Software', '-EXIF:Artist', '-EXIF:Copyright', '-EXIF:ImageDescription', '-EXIF:LensMake', '-EXIF:LensModel', '-EXIF:SerialNumber', '-Composite:GPSLatitude', '-Composite:GPSLongitude', '-ICC_Profile:ProfileDescription', '-XMP:CreatorTool', dir], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      const theirs = JSON.parse(out.stdout);
      let compared = 0;
      const onlyOurs = [];
      const differing = [];
      let expectedDifferences = 0;
      for (const their of theirs) {
        const name = path.basename(their.SourceFile);
        const r = ours[name];
        if (!r) continue;
        const get = (suffix) => {
          const key = Object.keys(their).find((k) => k.endsWith(`:${suffix}`));
          return key ? their[key] : undefined;
        };
        const check = (label, a, b) => {
          if (b === undefined) {
            if (a !== undefined && a !== null) onlyOurs.push(`${name}: ${label}`);
            return;
          }
          compared++;
          const known = DIFFERENT[`${name}: ${label}`];
          if (known && a === known.ours && b === known.theirs) expectedDifferences++;
          else if (a !== b) differing.push(`${name}: ${label} is ${JSON.stringify(a)}, exiftool says ${JSON.stringify(b)}`);
        };
        if (r.width) check('width', r.width, get('ImageWidth'));
        if (r.height) check('height', r.height, get('ImageHeight'));
        const f = r.exif ? r.exif.fields : {};
        check('make', f.make, their['EXIF:Make']);
        check('model', f.model, their['EXIF:Model']);
        check('orientation', r.exif && r.exif.orientation, their['EXIF:Orientation']);
        check('iso', f.iso, their['EXIF:ISO'] === undefined ? undefined : String(their['EXIF:ISO']));
        for (const [label, tag] of [['software', 'Software'], ['artist', 'Artist'], ['copyright', 'Copyright'], ['description', 'ImageDescription'],
          ['lensMake', 'LensMake'], ['lensModel', 'LensModel'], ['bodySerialNumber', 'SerialNumber']]) check(label, f[label], their[`EXIF:${tag}`]);
        check('date', f.dateTaken && f.dateTaken.slice(0, 19), their['EXIF:DateTimeOriginal'] && their['EXIF:DateTimeOriginal'].replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3').slice(0, 19));
        check('latitude', r.gps && r.gps.latitude, their['Composite:GPSLatitude'] === undefined ? undefined : Math.round(their['Composite:GPSLatitude'] * 1e6) / 1e6);
        check('longitude', r.gps && r.gps.longitude, their['Composite:GPSLongitude'] === undefined ? undefined : Math.round(their['Composite:GPSLongitude'] * 1e6) / 1e6);
        check('icc', r.icc && r.icc.description, their['ICC_Profile:ProfileDescription']);
        const tool = r.xmp && r.xmp.fields.find((x) => x.key === 'xmp:CreatorTool');
        check('xmp', tool && tool.value, their['XMP:CreatorTool']);
      }
      const report = `${compared - differing.length - expectedDifferences} of ${compared} values match exiftool, ${expectedDifferences} differ as documented; new differences: ${[...differing, ...onlyOurs.filter((k) => !ONLY_OURS[k]).map((k) => `${k} only in PixelPeek`)].join(', ') || 'none'}`;
      t.diagnostic(report);
      if (process.env.CI) console.log(`::notice title=exiftool comparison::${report}`);
      assert.deepEqual(differing, []);
      assert.deepEqual(onlyOurs.sort(), Object.keys(ONLY_OURS).sort());
      assert.ok(compared > 40, `compared ${compared} values`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
