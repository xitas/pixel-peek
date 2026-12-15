'use strict';
/* Remembered settings (clean options, open cards, columns), and the "Will remove" preview. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const I = require('../helpers/images.js');
const MD = require('../helpers/load.js').metadata();
const S = require('../../assets/js/settings.js');
const C = require('../../assets/js/clean/clean.js');

/** A localStorage stand-in; `blocked` throws like a browser with storage turned off. */
function memoryStorage({ blocked = false, full = false } = {}) {
  const map = new Map();
  return {
    map,
    getItem: (k) => {
      if (blocked) throw new Error('SecurityError');
      return map.has(k) ? map.get(k) : null;
    },
    setItem: (k, v) => {
      if (blocked || full) throw new Error('QuotaExceededError');
      map.set(k, String(v));
    },
    removeItem: (k) => {
      if (blocked) throw new Error('SecurityError');
      map.delete(k);
    },
  };
}

describe('settings: clean options', () => {
  it('defaults to Remove personal details, and remembers a preset or custom options', () => {
    const st = memoryStorage();
    assert.deepEqual(S.loadClean(st, C.ALL), { preset: 'personal' });
    assert.ok(S.saveClean(st, { preset: 'location' }, C.ALL));
    assert.deepEqual(S.loadClean(st, C.ALL), { preset: 'location' });
    assert.equal(st.map.get('pixel-peek.clean-options'), '{"preset":"location"}');
    const custom = { ...Object.fromEntries(C.ALL.map((k) => [k, false])), dates: true, text: true };
    S.saveClean(st, { preset: 'custom', options: custom }, C.ALL);
    assert.deepEqual(S.loadClean(st, C.ALL), { preset: 'custom', options: custom });
  });

  it('ignores damaged, unknown and empty stored values', () => {
    const st = memoryStorage();
    for (const bad of ['{', 'null', '[]', '"personal"', '{"preset":"nuke"}', '{"preset":"custom"}', '{"preset":"custom","options":[]}',
      '{"preset":"custom","options":{"dates":false}}', JSON.stringify({ preset: 'location', pad: 'x'.repeat(S.MAX_STORED) })]) {
      st.map.set('pixel-peek.clean-options', bad);
      assert.deepEqual(S.loadClean(st, C.ALL), { preset: 'personal' }, bad.slice(0, 40));
    }
    st.map.set('pixel-peek.clean-options', '{"preset":"custom","options":{"dates":true,"selfDestruct":true,"text":"yes"}}');
    const loaded = S.loadClean(st, C.ALL);
    assert.deepEqual(Object.keys(loaded.options), C.ALL, 'only known options, every one of them');
    assert.deepEqual(C.ALL.filter((k) => loaded.options[k]), ['dates'], 'only true counts as on');
  });

  it('works when storage is blocked or full', () => {
    assert.deepEqual(S.loadClean(memoryStorage({ blocked: true }), C.ALL), { preset: 'personal' });
    assert.equal(S.saveClean(memoryStorage({ full: true }), { preset: 'location' }, C.ALL), false);
    assert.deepEqual(S.loadCards(null), S.CARDS_OPEN);
    assert.doesNotThrow(() => S.resetLayout(memoryStorage({ blocked: true })));
  });
});

describe('settings: cards and columns', () => {
  it('opens the privacy report, summary, basic properties and GPS by default', () => {
    assert.deepEqual(S.loadCards(memoryStorage()), ['privacy', 'summary', 'basic', 'gps']);
    assert.deepEqual(S.CARDS, ['privacy', 'summary', 'basic', 'encoding', 'exif', 'camera', 'gps', 'iptc', 'xmp', 'text', 'hidden']);
  });

  it('remembers card names only, in page order, and drops unknown ones', () => {
    const st = memoryStorage();
    S.saveCards(st, ['exif', 'privacy', 'exif', 'nonsense']);
    assert.equal(st.map.get('pixel-peek.cards'), '{"open":["privacy","exif"]}');
    assert.deepEqual(S.loadCards(st), ['privacy', 'exif']);
    S.saveCards(st, []);
    assert.deepEqual(S.loadCards(st), [], 'all folded is a choice too');
    for (const bad of ['{"open":"exif"}', '{"open":[1,2]}', '[]', 'x']) {
      st.map.set('pixel-peek.cards', bad);
      assert.deepEqual(S.loadCards(st), S.CARDS_OPEN, bad);
    }
  });

  it('shows every column by default, remembers a choice, and resets both', () => {
    const st = memoryStorage();
    assert.deepEqual(S.loadColumns(st), ['thumbnail', 'format', 'size', 'privacy', 'date', 'camera', 'location']);
    S.saveColumns(st, ['size', 'name', 'format']);
    assert.deepEqual(S.loadColumns(st), ['format', 'size'], 'the file name is not a choice');
    st.map.set('pixel-peek.columns', '{"shown":{"a":1}}');
    assert.deepEqual(S.loadColumns(st), S.COLUMNS);
    S.saveColumns(st, ['size']);
    S.saveCards(st, ['exif']);
    S.saveClean(st, { preset: 'location' }, C.ALL);
    st.map.set('pixel-peek.theme', 'dark');
    S.resetLayout(st);
    assert.deepEqual([...st.map.keys()].sort(), ['pixel-peek.clean-options', 'pixel-peek.theme'], 'the theme and clean options stay');
    assert.deepEqual([S.loadCards(st), S.loadColumns(st)], [S.CARDS_OPEN, S.COLUMNS]);
  });

  it('writes only its own keys, all starting with pixel-peek.', () => {
    assert.deepEqual(S.ALLOWED_KEYS, ['pixel-peek.clean-options', 'pixel-peek.cards', 'pixel-peek.columns', 'pixel-peek.theme']);
  });
});

describe('the "Will remove" preview', () => {
  const analyze = (u8) => MD.analyze(Uint8Array.from(u8).buffer);
  const only = (...keys) => Object.fromEntries(C.ALL.map((k) => [k, keys.includes(k)]));

  it('names what each preset removes from this file', async () => {
    const exif = I.cameraExif({ thumbnail: Uint8Array.of(0xff, 0xd8, 0xff, 0xd9) });
    const r = await analyze(I.jpeg([I.J.exif(exif), I.J.xmp(I.xmp({ extra: I.XMP_HISTORY })), I.J.com('hi'), I.J.icc(I.icc())[0], I.J.sof()]));
    assert.equal(C.previewRemoval(r, C.optionsFor('location')).text, 'Will remove: GPS location.');
    assert.equal(C.previewRemoval(r, C.optionsFor('personal')).text,
      'Will remove: GPS location, camera serial number, camera make and model, maker notes, 5 dates, 3 names, editing software, edit history, 1 thumbnail, 6 comments and captions.');
    const hidden = { trailing: { size: 3 }, unknown: [{ name: 'APP4', count: 1, size: 9 }] };
    assert.equal(C.previewRemoval(r, C.optionsFor('everything'), { hidden }).text,
      'Will remove: GPS location, camera serial number, camera make and model, maker notes, 5 dates, 3 names, editing software, edit history, 1 thumbnail, 6 comments and captions, the XMP packet, 1 unrecognized segment, data after the end of the image.');
  });

  it('names custom choices, counts, and says when nothing applies', async () => {
    const r = await analyze(I.jpeg([I.J.exif(I.tiff({ ifd0: [{ tag: 0x0112, type: I.T.SHORT, value: 6 }], exif: [{ tag: 0xa431, type: I.T.ASCII, value: 'A' }, { tag: 0xa435, type: I.T.ASCII, value: 'B' }] })), I.J.icc(I.icc())[0], I.J.sof()]));
    assert.equal(C.previewRemoval(r, only('camera')).text, 'Will remove: 2 serial numbers.');
    assert.equal(C.previewRemoval(r, only('colorProfile', 'orientation')).text, 'Will remove: the color profile, the orientation.');
    assert.equal(C.previewRemoval(r, only('dates', 'text')).text, 'None of the selected details are in this file.');
    assert.equal(C.previewRemoval(r, only()).text, 'Nothing is selected to remove.');
    assert.equal(C.previewRemoval(null, only('location', 'dates')).text, 'Will remove from every file: location, dates.');
  });
});
