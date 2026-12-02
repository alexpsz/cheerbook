'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { contrastOnBlack } = require('../lib/editor');
const { declarations } = require('../tools/check-styles');

const file = 'site/tokens.css';
const rules = declarations(file, fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));

// 可访问性合同是纸面上实际使用的颜色对。按源码顺序应用匹配的主题规则，
// 并在最终作用域解开别名，这样改名、调整顺序或合并相同的配色无需重写期望值。
function palette(dark, highContrast) {
  const values = new Map();
  const matches = condition => condition.split(',').some(branch =>
    branch.trim().replace(/^@media\s+/, '').split(/\s+and\s+/).every(query => {
      if (query === '(prefers-color-scheme: dark)') return dark;
      if (query === '(prefers-color-scheme: light)') return !dark;
      if (query === '(prefers-contrast: more)') return highContrast;
      if (query === '(prefers-contrast: no-preference)') return !highContrast;
      return false;
    }));
  for (const rule of rules) {
    if (rule.selector === ':root' && rule.context.every(matches)) values.set(rule.property, rule.value);
  }
  return role => {
    let value = values.get('--cb-' + role);
    const seen = new Set();
    while (/^var\(--[\w-]+\)$/.test(value)) {
      assert.ok(!seen.has(value), '颜色别名循环 ' + value);
      seen.add(value);
      value = values.get(value.slice(4, -1));
    }
    // contrastOnBlack 对无效输入有白色回退，验证可信的实色令牌时应暴露该错误。
    assert.match(value || '', /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i, role + ' 需要可度量的 sRGB 实色');
    return contrastOnBlack(value);
  };
}

for (const dark of [false, true]) {
  for (const highContrast of [false, true]) {
    test('全站纸面、画布和主按钮的颜色对比 ' +
      (dark ? '深色' : '浅色') + (highContrast ? '、增强对比' : ''), () => {
      const ink = palette(dark, highContrast);
      function check(foreground, background, minimum) {
        const a = ink(foreground), b = ink(background);
        const ratio = Math.max(a, b) / Math.min(a, b);
        assert.ok(ratio >= minimum, `${foreground} / ${background} 为 ${ratio.toFixed(2)}，至少需要 ${minimum}`);
      }
      for (const background of ['canvas', 'paper']) {
        for (const text of ['text', 'muted', 'accent']) check(text, background, 4.5);
        check('focus', background, 3);
      }
      check('on-accent', 'accent-fill', 4.5);
    });
  }
}
