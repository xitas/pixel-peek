'use strict';
/* The script files work both as ordered browser scripts and as Node modules. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const I = require('../helpers/images.js');

const ROOT = path.join(__dirname, '..', '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
const DOM_FILES = ['assets/js/render.js', 'assets/js/map.js', 'assets/js/clean-dialog.js', 'assets/js/batch-ui.js', 'assets/js/pwa-view.js', 'assets/js/app.js'];
const pure = scripts.filter((s) => !DOM_FILES.includes(s));
// Git may check files out with Windows line endings.
const source = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

describe('script modules', () => {
  it('index.html loads app.js last', () => {
    assert.equal(scripts[scripts.length - 1], 'assets/js/app.js');
  });

  it('every pure file defines exactly one global and ends with a guarded module.exports', () => {
    for (const rel of pure) {
      const src = source(rel);
      const globals = [...src.matchAll(/\bglobal\.(PixelPeek\w+) = /g)].map((m) => m[1]);
      assert.equal(globals.length, 1, `${rel} defines one global`);
      assert.match(src.trimEnd(), /if \(typeof module !== 'undefined' && module\.exports\) module\.exports = api;\n\}\)\(typeof window !== 'undefined' \? window : globalThis\);$/, rel);
      assert.doesNotMatch(src, /\bdocument\.|\bwindow\.(?!PixelPeek)|innerHTML/, `${rel} must not touch the DOM`);
    }
  });

  it('each pure file can be required on its own in Node', () => {
    const code = `
      const path = require('node:path');
      const out = {};
      for (const rel of JSON.parse(process.argv[1])) {
        for (const k of Object.keys(globalThis)) if (k.startsWith('PixelPeek')) delete globalThis[k];
        const m = require(path.resolve(rel));
        const g = Object.keys(globalThis).filter((k) => k.startsWith('PixelPeek') && globalThis[k] === m);
        out[rel] = g.length === 1 && Object.keys(m).length > 0;
        for (const k of Object.keys(require.cache)) delete require.cache[k];
      }
      console.log(JSON.stringify(out));`;
    const result = JSON.parse(execFileSync(process.execPath, ['-e', code, JSON.stringify(pure)], { cwd: ROOT, encoding: 'utf8' }));
    for (const rel of pure) assert.equal(result[rel], true, rel);
  });

  it('the pure files run in index.html order as plain scripts, without require', async () => {
    const ctx = { TextDecoder, DecompressionStream, Blob, console };
    ctx.window = ctx;
    vm.createContext(ctx);
    for (const rel of pure) vm.runInContext(source(rel), ctx, { filename: rel });
    assert.equal(typeof ctx.PixelPeekMetadata.analyze, 'function');
    const png = I.png({ before: [I.P.text('k', 'v')] });
    const r = await ctx.PixelPeekMetadata.analyze(png.buffer);
    assert.equal(r.format, 'PNG');
    assert.equal(r.text[0].value, 'v');
  });
});
