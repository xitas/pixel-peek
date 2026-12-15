'use strict';
/*
 * Cleaning, the heavy way: damaged files must be cleaned correctly or
 * refused, never crash or come out broken; and exiftool, where installed,
 * must agree that the chosen fields are gone.
 */
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const I = require('../helpers/images.js');
const R = require('../helpers/real.js');
const { FILES } = require('../helpers/rich.js');
require('../helpers/load.js').metadata();
const C = require('../../assets/js/clean/clean.js');

const files = {};
before(async () => {
  files.jpeg = await FILES.jpeg();
  files.progressive = await FILES.jpeg(true);
  files.png = await FILES.png();
  files.webp = await FILES.webp();
  files.animatedWebp = await FILES.webp(true);
  files.gif = await FILES.gif();
});

const decodes = async (bytes) => {
  try {
    return await R.decode(bytes);
  } catch (err) {
    return null;
  }
};

describe('cleaning damaged files', () => {
  it('cleans correctly or refuses, and never crashes or breaks the image', { timeout: 120000 }, async (t) => {
    const MUTATIONS = 400;
    let cleaned = 0;
    let refused = 0;
    for (const [name, file] of Object.entries(files)) {
      for (let s = 1; s <= MUTATIONS; s++) {
        const damaged = I.mutate(file, s * 7919 + file.length);
        const started = performance.now();
        let result;
        try {
          result = await C.cleanFile(damaged, C.optionsFor());
        } catch (err) {
          assert.equal(err.name, 'CleanRefused', `${name} #${s}: ${err.stack}`);
          refused++;
          continue;
        }
        assert.ok(performance.now() - started < 3000, `${name} #${s}: too slow`);
        // If a decoder can show the damaged file, it must show the cleaned one the same way.
        const before = await decodes(damaged);
        if (before) {
          const after = await decodes(result.bytes);
          assert.ok(after, `${name} #${s}: the cleaned file no longer decodes`);
          assert.ok(after.data.equals(before.data), `${name} #${s}: the pixels changed`);
        }
        cleaned++;
      }
    }
    t.diagnostic(`${cleaned} cleaned, ${refused} refused`);
    assert.ok(cleaned > 200 && refused > 200, 'both outcomes happen');
  });
});

/* ---------------- exiftool ---------------- */
function exiftoolCommand() {
  const candidates = process.env.EXIFTOOL ? [['perl', [process.env.EXIFTOOL]]] : [['exiftool', []]];
  for (const [cmd, pre] of candidates) if (spawnSync(cmd, [...pre, '-ver']).status === 0) return [cmd, pre];
  return null;
}
const tool = exiftoolCommand();

// The tags exiftool reports for each option (by tag name, any group except the derived Composite ones).
// IPTC tags are removed field by field, so they are listed here too.
const TAGS = {
  location: /GPS|^(City|Province-State|Country-PrimaryLocationName|Country-PrimaryLocationCode|Sub-location)$/,
  camera: /^(Make|Model|SerialNumber|LensMake|LensModel|LensSerialNumber|LensInfo|ExposureTime|FNumber|ISO|MakerNote.*)$/,
  dates: /^(DateTimeOriginal|CreateDate|ModifyDate|DateCreated|TimeCreated|MetadataDate|CreationTime|OffsetTime.*|SubSecTime.*)$/,
  owner: /^(Artist|Copyright|OwnerName|Creator|Rights|Author|XPAuthor|Credit|By-line|CopyrightNotice|Source|Contact)$/,
  software: /^(Software|CreatorTool|HistoryAction|HistoryWhen|HistorySoftwareAgent|DocumentID|InstanceID|OriginalDocumentID|OriginatingProgram|ProgramVersion)$/,
  thumbnails: /^(ThumbnailImage|ThumbnailLength|ThumbnailOffset|PhotoshopThumbnail|MPImage\d*|NumberOfImages)$/,
  text: /^(Comment|ImageDescription|UserComment|Title|Description|XPKeywords|Subject|ObjectName|Caption-Abstract|Keywords|SpecialInstructions|Headline|Urgency)$/,
  colorProfile: /^(ProfileDescription|ProfileClass|ProfileVersion)$/,
};

describe('exiftool on cleaned files', { skip: tool || process.env.CI ? false : 'exiftool not found (set EXIFTOOL or install it)' }, () => {
  it('agrees that each option removes its fields, and that the orientation stays', async (t) => {
    assert.ok(tool, 'exiftool must be installed in CI');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-peek-clean-'));
    const read = (file) => {
      const out = spawnSync(tool[0], [...tool[1], '-j', '-a', '-G', '-n', file], { encoding: 'utf8', maxBuffer: 1 << 26 });
      return Object.keys(JSON.parse(out.stdout)[0]).filter((k) => k.includes(':') && !k.startsWith('Composite:') && !k.startsWith('File:') && !k.startsWith('ExifTool:'));
    };
    let checked = 0;
    try {
      for (const [name, file] of Object.entries(files)) {
        const original = path.join(dir, `${name}.bin`);
        fs.writeFileSync(original, file);
        const before = read(original);
        for (const [option, pattern] of Object.entries(TAGS)) {
          const present = before.filter((k) => pattern.test(k.split(':')[1]));
          if (!present.length) continue;
          const options = Object.fromEntries(C.ALL.map((k) => [k, k === option]));
          const cleanedPath = path.join(dir, `${name}-${option}.bin`);
          fs.writeFileSync(cleanedPath, (await C.cleanFile(file, options)).bytes);
          const after = read(cleanedPath);
          assert.deepEqual(present.filter((k) => after.includes(k)), [], `${name}: ${option}`);
          if (option !== 'orientation') {
            const orientation = before.filter((k) => k.endsWith(':Orientation'));
            assert.deepEqual(orientation.filter((k) => !after.includes(k)), [], `${name}: the orientation stays after ${option}`);
          }
          checked++;
        }
      }
      t.diagnostic(`${checked} format and option pairs checked`);
      if (process.env.CI) console.log(`::notice title=exiftool cleaning check::${checked} format and option pairs checked`);
      assert.ok(checked > 20);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
