'use strict';
// The site's font stacks (site/tokens.css): a Mac finds its own fonts first, exactly as before; Windows, which has
// none of them, gets its interface fonts (Segoe UI for Latin, the UI cut of each CJK font) before the plain cuts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'site', 'tokens.css'), 'utf8');
const stack = name => {
  const found = css.match(new RegExp(`--${name}:\\s*([^;]+);`));
  assert.ok(found, `site/tokens.css 缺少 --${name}`);
  return found[1].split(',').map(family => family.trim().replace(/^"(.*)"$/, '$1'));
};
// The families a Mac has, in the order it looks for them; no Windows family comes between them that a Mac also has.
const MAC = {
  'cb-font': ['-apple-system', 'BlinkMacSystemFont', 'PingFang SC', 'Hiragino Sans', 'Hiragino Sans GB'],
  'cb-font-ja': ['-apple-system', 'BlinkMacSystemFont', 'Hiragino Sans', 'Hiragino Kaku Gothic ProN'],
  'cb-font-ko': ['-apple-system', 'BlinkMacSystemFont', 'Apple SD Gothic Neo'],
};
// Windows' families, in the order they must come.
const WINDOWS = {
  'cb-font': ['Segoe UI', 'Microsoft YaHei UI', 'Microsoft YaHei'],
  'cb-font-ja': ['Segoe UI', 'Yu Gothic UI', 'Yu Gothic', 'Meiryo'],
  'cb-font-ko': ['Segoe UI', 'Malgun Gothic'],
};
const order = (families, wanted) => wanted.map(family => families.indexOf(family));

test('a Mac keeps its fonts and their order; Windows gets Segoe UI and the UI cut of its CJK font first', () => {
  for (const name of Object.keys(MAC)) {
    const families = stack(name);
    assert.deepEqual(families.filter(family => MAC[name].includes(family)), MAC[name], `--${name}: the Mac's fonts, in order`);
    assert.deepEqual(families.slice(0, 3), ['-apple-system', 'BlinkMacSystemFont', 'Segoe UI'], `--${name}: the system font, then Segoe UI where there is no -apple-system`);
    const at = order(families, WINDOWS[name]);
    assert.ok(at.every((index, i) => index >= 0 && (i === 0 || index > at[i - 1])), `--${name}: Windows' fonts in this order: ${WINDOWS[name].join(', ')} (${families.join(', ')})`);
    assert.equal(families.at(-1), 'sans-serif', `--${name}: the generic family last`);
  }
});

test('code and files keep their monospace fonts; their Chinese and Japanese read in a Windows UI font, not a bitmap Song', () => {
  const families = stack('cb-mono');
  assert.deepEqual(families.slice(0, 4), ['ui-monospace', 'SF Mono', 'Menlo', 'Consolas']);
  assert.deepEqual(families.slice(-2), ['Microsoft YaHei UI', 'monospace']);
});
