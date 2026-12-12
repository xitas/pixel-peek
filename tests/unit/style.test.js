'use strict';
/* The design rules: gray only, every color in the theme blocks, AA contrast. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const css = read('assets/css/style.css').replace(/\/\*[\s\S]*?\*\//g, '');
const html = read('index.html');

const LIGHT = /^:root \{\n([\s\S]*?)\n\}/m.exec(css);
const DARK = /^:root\[data-theme="dark"\] \{\n([\s\S]*?)\n\}/m.exec(css);
const variables = (block) => Object.fromEntries([...block[1].matchAll(/(--[\w-]+): ([^;]+);/g)].map((m) => [m[1], m[2]]));
const light = variables(LIGHT);
const dark = variables(DARK);

const NAMED = 'black|white|gray|grey|silver|red|orange|yellow|green|blue|purple|pink|brown|navy|teal|gold|indigo|violet|crimson|tomato|beige|ivory|cyan|magenta|lime|maroon|olive|aqua|fuchsia';
const LITERAL = new RegExp(`#[0-9a-f]{3,8}\\b|\\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\\(|[:\\s,](?:(?:light|dark|medium|pale|deep)?(?:${NAMED}))(?=[\\s;,)])`, 'gi');
const hex = (v) => /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(v)?.slice(1).map((x) => parseInt(x, 16));

function contrast(a, b) {
  const luminance = (v) => {
    const [r, g, bl] = hex(v).map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('style.css', () => {
  it('has no literal color outside the light and dark blocks', () => {
    const rest = css.replace(LIGHT[0], '').replace(DARK[0], '');
    assert.ok(css.indexOf(LIGHT[0]) < css.indexOf(DARK[0]) && css.indexOf(DARK[0]) < 2500, 'both blocks are at the top');
    assert.deepEqual(rest.match(LITERAL) || [], []);
    assert.equal(LITERAL.test('a { color: white; }'), true, 'the check itself works');
  });

  it('uses grays only, and never pure black', () => {
    for (const [name, value] of [...Object.entries(light), ...Object.entries(dark)]) {
      const colors = [...value.matchAll(/#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})\b/gi)].map((m) => m.slice(1).map((x) => parseInt(x, 16)));
      colors.push(...[...value.matchAll(/rgba?\((\d+), (\d+), (\d+)/g)].map((m) => m.slice(1).map(Number)));
      for (const [r, g, b] of colors) {
        assert.ok(r === g && g === b, `${name} is gray: ${value}`);
        assert.ok(r > 0, `${name} is not pure black`);
      }
    }
  });

  it('defines the same variables in both themes, and every variable it uses', () => {
    assert.deepEqual(Object.keys(dark), Object.keys(light));
    const defined = new Set([...css.matchAll(/(--[\w-]+):/g)].map((m) => m[1]));
    for (const [, name] of css.matchAll(/var\((--[\w-]+)\)/g)) assert.ok(defined.has(name), name);
  });

  it('keeps text at WCAG AA contrast on every surface, in both themes', () => {
    for (const [theme, v] of [['light', light], ['dark', dark]]) {
      for (const text of ['--text', '--text-2', '--text-3']) {
        for (const surface of ['--bg', '--surface', '--surface-2']) {
          const ratio = contrast(v[text], v[surface]);
          assert.ok(ratio >= 4.5, `${theme}: ${text} on ${surface} is ${ratio.toFixed(2)}`);
        }
      }
      for (const solid of ['--solid', '--solid-hover']) assert.ok(contrast(v['--on-solid'], v[solid]) >= 4.5, `${theme}: ${solid}`);
      assert.ok(contrast(v['--focus'], v['--bg']) >= 3, `${theme}: focus ring`);
    }
  });

  it('the theme color in index.html follows the page background', () => {
    assert.ok(html.includes(`<meta name="theme-color" content="${light['--bg']}">`));
    assert.ok(html.includes(`dark ? '${dark['--bg']}' : '${light['--bg']}'`));
  });

  it('the page and scripts add no colors of their own', () => {
    const own = /(?:fill|stroke|color|background)(?:-color)?[=:]\s*["']?(?:#|rgb|hsl)/i;
    for (const rel of ['index.html', 'assets/js/render.js', 'assets/js/app.js']) assert.doesNotMatch(read(rel), own, rel);
    const logo = [...read('assets/img/logo.svg').matchAll(/#([0-9a-f]{6})/gi)].map((m) => hex(`#${m[1]}`));
    assert.ok(logo.length && logo.every(([r, g, b]) => r === g && g === b && r > 0), 'the logo is gray');
  });
});
