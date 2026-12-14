'use strict';
/*
 * Cleaning, for every format and every option: the file stays valid (sharp
 * decodes it), its pixels and frames are identical, the chosen details are
 * gone, and the orientation and color profile stay unless chosen.
 */
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const R = require('../helpers/real.js');
const { FILES } = require('../helpers/rich.js');
const MD = require('../helpers/load.js').metadata();
const H = require('../../assets/js/hidden.js');
const C = require('../../assets/js/clean/clean.js');

const analyze = (u8) => MD.analyze(Uint8Array.from(u8).buffer);
const only = (...keys) => Object.fromEntries(C.ALL.map((k) => [k, keys.includes(k)]));
const xmpHas = (r, pattern) => !!r.xmp && r.xmp.fields.some((f) => pattern.test(f.key));

/** For each option: what must be gone after cleaning (an empty list means all gone). */
const GONE = {
  location: (r) => [r.gps && 'GPS', r.xmp && /GPSLatitude/.test(JSON.stringify(r.xmp)) && 'XMP GPS'].filter(Boolean),
  camera: (r) => {
    const f = r.exif ? r.exif.fields : {};
    return [f.make && 'make', f.model && 'model', f.bodySerialNumber && 'serial', f.shutterSpeed && 'settings', r.exif && r.exif.hasMakerNote && 'maker notes'].filter(Boolean);
  },
  dates: (r) => {
    const f = r.exif ? r.exif.fields : {};
    return [f.dateTaken && 'date taken', f.dateModified && 'date modified', xmpHas(r, /^xmp:CreateDate$/) && 'XMP date', r.encoding.some(([k]) => k === 'Last modified (tIME)') && 'tIME', r.text.some((t) => t.key === 'Creation Time') && 'PNG date'].filter(Boolean);
  },
  owner: (r) => {
    const f = r.exif ? r.exif.fields : {};
    return [f.artist && 'artist', f.copyright && 'copyright', xmpHas(r, /^dc:(creator|rights)$/) && 'XMP creator', r.text.some((t) => t.key === 'Author') && 'PNG author'].filter(Boolean);
  },
  software: (r) => {
    const f = r.exif ? r.exif.fields : {};
    return [f.software && 'software', xmpHas(r, /^xmp:CreatorTool$/) && 'XMP tool', r.xmp && r.xmp.history.events && 'XMP history', r.text.some((t) => t.key === 'Software') && 'PNG software'].filter(Boolean);
  },
  thumbnails: (r) => [r.thumbnails.length && 'thumbnails', (r.multiPicture || []).length > 1 && 'extra images'].filter(Boolean),
  text: (r) => {
    const f = r.exif ? r.exif.fields : {};
    return [r.text.some((t) => /comment|description/i.test(t.key)) && 'comments', f.description && 'EXIF description', f.userComment && 'user comment', xmpHas(r, /^dc:title$/) && 'XMP title'].filter(Boolean);
  },
  xmp: (r) => [r.xmp && 'XMP'].filter(Boolean),
  unknown: (r, hidden) => hidden.unknown.map((u) => u.name),
  trailing: (r, hidden) => [hidden.trailing && 'trailing data'].filter(Boolean),
  colorProfile: (r) => [r.icc && 'color profile'].filter(Boolean),
  orientation: (r) => [r.exif && r.exif.orientation && 'orientation'].filter(Boolean),
};

const files = {};
before(async () => {
  files.jpeg = await FILES.jpeg();
  files['progressive JPEG'] = await FILES.jpeg(true);
  files.png = await FILES.png();
  files.webp = await FILES.webp();
  files['animated WebP'] = await FILES.webp(true);
  files['animated GIF'] = await FILES.gif();
});

/** Clean `file`, and check what every cleaned file must be. */
async function cleanAndCheck(name, file, options) {
  const { bytes, removed, saved } = await C.cleanFile(file, options);
  assert.equal(saved, file.length - bytes.length);
  assert.ok(removed.length, `${name}: something was removed`);
  const [a, b] = [await R.decode(file), await R.decode(bytes)];
  assert.deepEqual([b.pages, b.width, b.height], [a.pages, a.width, a.height], `${name}: same frames and size`);
  assert.ok(a.data.equals(b.data), `${name}: identical pixels`);
  return { bytes, removed, result: await analyze(bytes), hidden: await H.scanHidden(new Blob([bytes])) };
}

describe('cleaning: every format, every option', () => {
  for (const option of C.ALL) {
    it(option, async () => {
      for (const [name, file] of Object.entries(files)) {
        const before = await analyze(file);
        const beforeHidden = await H.scanHidden(new Blob([file]));
        if (!GONE[option](before, beforeHidden).length) continue; // this format has none of it
        const { result, hidden } = await cleanAndCheck(name, file, only(option));
        assert.deepEqual(GONE[option](result, hidden), [], `${name}: ${option} is gone`);
        // Kept: what the option doesn't cover.
        if (option !== 'colorProfile') assert.equal(!!result.icc, !!before.icc, `${name}: the color profile stays`);
        if (option !== 'orientation' && option !== 'xmp') assert.equal(result.exif && result.exif.orientation, before.exif && before.exif.orientation, `${name}: the orientation stays`);
        if (option !== 'trailing') assert.equal(!!hidden.trailing, !!beforeHidden.trailing, `${name}: data after the end stays`);
        if (option !== 'location' && option !== 'xmp') assert.equal(!!result.gps, !!before.gps, `${name}: the location stays`);
        if (before.animation) assert.equal(result.animation.frames, before.animation.frames, `${name}: every frame`);
      }
    });
  }
});

describe('cleaning: presets', () => {
  it('Remove location only', async () => {
    for (const [name, file] of Object.entries(files)) {
      const before = await analyze(file);
      if (!before.gps) continue;
      const { result } = await cleanAndCheck(name, file, C.optionsFor('location'));
      assert.equal(result.gps, null, name);
      assert.equal(result.exif.fields.make, 'TestCam', `${name}: the camera stays`);
    }
  });

  it('Remove personal details', async () => {
    for (const [name, file] of Object.entries(files)) {
      const { result, hidden } = await cleanAndCheck(name, file, C.optionsFor('personal'));
      for (const option of C.PRESETS.personal.keys) assert.deepEqual(GONE[option](result, hidden), [], `${name}: ${option}`);
      assert.ok(hidden.trailing, `${name}: data after the end is not personal by itself`);
    }
  });

  it('Remove everything keeps only the orientation and the color profile', async () => {
    for (const [name, file] of Object.entries(files)) {
      const before = await analyze(file);
      const { result, hidden } = await cleanAndCheck(name, file, C.optionsFor('everything'));
      for (const option of C.PRESETS.everything.keys) assert.deepEqual(GONE[option](result, hidden), [], `${name}: ${option}`);
      assert.equal(!!result.icc, !!before.icc, `${name}: color profile`);
      if (before.exif) {
        assert.equal(result.exif.orientation, 6, `${name}: orientation`);
        assert.equal(result.exif.tagCount, 1, `${name}: a minimal EXIF block with only the orientation`);
      }
    }
  });

  it('turning the color profile and orientation off too leaves no metadata', async () => {
    const all = Object.fromEntries(C.ALL.map((k) => [k, true]));
    const { result } = await cleanAndCheck('jpeg', files.jpeg, all);
    assert.deepEqual([result.exif, result.icc, result.xmp, result.text, result.thumbnails], [null, null, null, [], []]);
  });
});

describe('cleaning: options and presets', () => {
  it('has the defaults, the presets and their names', () => {
    assert.deepEqual(C.ALL, ['location', 'camera', 'dates', 'owner', 'software', 'thumbnails', 'text', 'xmp', 'unknown', 'trailing', 'colorProfile', 'orientation']);
    assert.deepEqual(C.optionsFor(), C.optionsFor('everything'), 'by default everything but the color profile and orientation');
    assert.equal(C.optionsFor().colorProfile, false);
    assert.equal(C.optionsFor().orientation, false);
    assert.deepEqual(Object.values(C.PRESETS).map((p) => p.label), ['Remove location only', 'Remove personal details', 'Remove everything']);
    for (const p of Object.keys(C.PRESETS)) assert.equal(C.presetOf(C.optionsFor(p)), p);
    assert.equal(C.presetOf(only('dates')), null);
  });

  it('names the cleaned file', () => {
    assert.deepEqual(['photo.jpg', 'a.b.png', 'noext', '.webp', ''].map(C.cleanName), ['photo-clean.jpg', 'a.b-clean.png', 'noext-clean', 'image-clean.webp', 'image-clean']);
  });

  it('keeps the multi-picture images and fixes their offsets when thumbnails stay', async () => {
    const { result, hidden } = await cleanAndCheck('jpeg', files.jpeg, only('text', 'xmp', 'unknown'));
    assert.equal(result.multiPicture.length, 2);
    const second = result.multiPicture[1];
    const cleaned = (await C.cleanFile(files.jpeg, only('text', 'xmp', 'unknown'))).bytes;
    assert.deepEqual([cleaned[second.offset], cleaned[second.offset + 1]], [0xff, 0xd8], 'the offset points at the second image');
    assert.equal(hidden.trailing.type, 'ZIP archive');
  });
});

describe('cleaning: refusals', () => {
  const refused = (promise, pattern) => assert.rejects(promise, (err) => err.name === 'CleanRefused' && pattern.test(err.message));

  it('says clearly that TIFF is not supported, and refuses other formats and no options', async () => {
    await refused(C.cleanFile(R.u8(await R.encode.tiff()), C.optionsFor()), /^Cleaning TIFF files isn't supported yet, so nothing was changed\.$/);
    await refused(C.cleanFile(I.concat('%PDF-1.7', new Uint8Array(20)), C.optionsFor()), /Only JPEG, PNG, WebP and GIF/);
    await refused(C.cleanFile(files.jpeg, only()), /Nothing is selected/);
  });

  it('refuses damaged files instead of guessing', async () => {
    const jpeg = files.jpeg;
    await refused(C.cleanFile(jpeg.subarray(0, 1500), C.optionsFor()), /unclear/);
    const png = Uint8Array.from(files.png);
    png[40] ^= 0xff; // a byte inside a chunk: its checksum no longer matches
    await refused(C.cleanFile(png, C.optionsFor()), /damaged/);
    const webp = Uint8Array.from(files.webp);
    webp.set([0xff, 0xff, 0xff, 0x7f], 4);
    await refused(C.cleanFile(webp, C.optionsFor()), /shorter than its header/);
    await refused(C.cleanFile(files['animated GIF'].subarray(0, 600), C.optionsFor()), /unclear/);
    const critical = I.concat(files.png.subarray(0, 33), I.pngChunk('ABCD', 'x'), files.png.subarray(33));
    await refused(C.cleanFile(critical, C.optionsFor()), /unknown critical chunk "ABCD"/);
  });

  it('refuses EXIF whose removed and kept data share bytes', async () => {
    // Two tags pointing at the same 8 bytes: one removed, one kept.
    const exif = I.tiff({ ifd0: [{ tag: 0x010f, type: I.T.ASCII, count: 8, offset: 8 }, { tag: 0x0131, type: I.T.ASCII, count: 8, offset: 8 }], imageData: I.bytes('Shared!\0') });
    const file = I.injectJpeg(R.u8(await R.encode.jpeg()), [I.J.exif(exif)]);
    await refused(C.cleanFile(file, only('camera')), /share bytes/);
  });
});
