'use strict'; // Prefer native Mac fonts and preserve fallbacks for other platforms.
const { suite, assert, repoText } = require('./helpers.cjs'),
  { cssQuotes } = require('../tools/check-styles');
const css = cssQuotes(repoText('site/tokens.css')),
  stack = name => {
    // Family names in double quotes, as prettier writes them in single.
    const found = css.match(new RegExp(`--${name}:\\s*([^;]+);`));
    assert.ok(found, `site/tokens.css 缺少 --${name}`);
    return found[1].split(',').map(family => family.trim().replace(/^"(.*)"$/, '$1'));
  };
const MAC = {
  // Keep Mac priority order without interleaving Windows fonts also available on Mac.
  'cb-font': ['-apple-system', 'BlinkMacSystemFont', 'PingFang SC', 'Hiragino Sans', 'Hiragino Sans GB'],
  'cb-font-ja': ['-apple-system', 'BlinkMacSystemFont', 'Hiragino Sans', 'Hiragino Kaku Gothic ProN'],
  'cb-font-ko': ['-apple-system', 'BlinkMacSystemFont', 'Apple SD Gothic Neo'],
};
const WINDOWS = {
  // Required Windows priority order.
  'cb-font': ['Segoe UI', 'Microsoft YaHei UI', 'Microsoft YaHei'],
  'cb-font-ja': ['Segoe UI', 'Yu Gothic UI', 'Yu Gothic', 'Meiryo'],
  'cb-font-ko': ['Segoe UI', 'Malgun Gothic'],
};
const order = (families, wanted) => wanted.map(family => families.indexOf(family));
suite
  .rows(
    'a Mac keeps its fonts and their order; Windows gets Segoe UI and the UI cut of its CJK font first',
    () => Object.keys(MAC),
    name => {
      const families = stack(name);
      assert.deepEqual(
        families.filter(family => MAC[name].includes(family)),
        MAC[name],
        `--${name}: the Mac's fonts, in order`
      );
      assert.deepEqual(
        families.slice(0, 3),
        ['-apple-system', 'BlinkMacSystemFont', 'Segoe UI'],
        `--${name}: the system font, then Segoe UI where there is no -apple-system`
      );
      const at = order(families, WINDOWS[name]);
      assert.ok(
        at.every((index, i) => index >= 0 && (i === 0 || index > at[i - 1])),
        `--${name}: Windows' fonts in this order: ${WINDOWS[name].join(', ')} (${families.join(', ')})`
      );
      assert.equal(families.at(-1), 'sans-serif', `--${name}: the generic family last`);
    }
  )
  .from(
    'code and files keep their monospace fonts; their Chinese and Japanese read in a Windows UI font, not a bitmap Song',
    () => stack('cb-mono'),
    families => {
      assert.deepEqual(families.slice(0, 4), ['ui-monospace', 'SF Mono', 'Menlo', 'Consolas']);
      assert.deepEqual(families.slice(-2), ['Microsoft YaHei UI', 'monospace']);
    }
  );
