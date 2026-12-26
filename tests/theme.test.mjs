import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { messages } from '../js/i18n.js';
import '../js/theme.js';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const theme = globalThis.dramedyTheme;

const blocks = [...read('themes.css').replace(/\/\*.*?\*\//gs, '').matchAll(/([^{}]+)\{([^}]*)\}/g)]
  .map(([, selector, body]) => ({
    dark: selector.includes('data-theme="dark"'),
    palette: selector.match(/data-palette="(\w+)"/)[1],
    tokens: Object.fromEntries([...body.matchAll(/--([\w-]+): ([^;]+);/g)].map((m) => [m[1], m[2]])),
  }));
const block = (palette, dark) => blocks.find((item) => item.palette === palette && item.dark === dark).tokens;

const parse = (color) => (color.startsWith('#')
  ? [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)).concat(1)
  : color.match(/[\d.]+/g).map(Number));
const over = (color, ground) => {
  const [r, g, b, alpha] = parse(color);
  return [r, g, b].map((part, i) => part * alpha + parse(ground)[i] * (1 - alpha));
};
const luminance = (rgb) => rgb
  .map((part) => part / 255)
  .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
  .reduce((sum, part, i) => sum + part * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

test('every palette has a light and a dark block with the same tokens as the first', () => {
  assert.deepEqual([...new Set(blocks.map((item) => item.palette))], theme.palettes);
  for (const palette of theme.palettes) {
    assert.deepEqual(Object.keys(block(palette, false)), Object.keys(block('field', false)), palette);
    for (const token of Object.keys(block('field', true))) {
      assert.ok(token in block(palette, true), `${palette} dark ${token}`);
    }
  }
});

test('every colour the styles use is in the palettes, or set beside its use', () => {
  const css = read('style.css');
  const known = new Set([...Object.keys(block('field', false)),
    ...[...css.matchAll(/--([\w-]+):/g)].map((match) => match[1])]);
  for (const [, token] of css.matchAll(/var\(--([\w-]+)/g)) assert.ok(known.has(token), token);
});

test('text can be read on every palette', () => {
  for (const palette of theme.palettes) {
    for (const dark of [false, true]) {
      const c = { ...block(palette, false), ...(dark ? block(palette, true) : {}) };
      const check = (ink, ground, name) => {
        const ratio = contrast(over(c[ink] ?? ink, '#000000'), over(ground, c.card));
        assert.ok(ratio >= 4.5, `${palette} ${dark ? 'dark' : 'light'} ${ink} on ${name}: ${ratio.toFixed(2)}`);
      };
      for (const ink of ['ink', 'ink-2', 'ink-3', 'tint', 'gain-ink', 'loss-ink', 'warn-ink']) {
        check(ink, c.card, 'card');
        check(ink, c.fill, 'fill');
      }
      for (const ink of ['ink', 'ink-2', 'ink-3', 'tint']) {
        for (const ground of ['sky-top', 'sky-bottom', 'hill-far', 'hill-mid', 'hill-near']) check(ink, c[ground], ground);
      }
      check('on-accent', c.accent, 'accent');
      for (const ink of ['lead', 'field-ink-2', 'field-ink-3', '#a4efa0', '#ffb9b3', '#ffca8c']) check(ink, c.field, 'field');
      for (let i = 1; i <= 5; i += 1) check('#ffffff', c[`mono-${i}`], `mono-${i}`);
    }
  }
});

test('every palette and mode has a name', () => {
  for (const id of [...theme.palettes, ...theme.modes]) assert.ok(messages.en[`theme.${id}`], id);
});

test('every palette has its own icon, in both forms', () => {
  for (const id of theme.palettes) {
    assert.match(read(`icons/${id}.svg`), /^<svg /, id);
    const png = readFileSync(new URL(`../icons/${id}.png`, import.meta.url));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [180, 180], id);
  }
});

test('an unknown choice is ignored', () => {
  theme.setPalette('sea');
  theme.setPalette('nope');
  theme.setMode('nope');
  assert.equal(theme.palette, 'sea');
  assert.equal(theme.mode, 'auto');
});
