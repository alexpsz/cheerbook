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
  const resolve = role => {
    let value = values.get('--cb-' + role);
    const seen = new Set();
    while (/^var\(--[\w-]+\)$/.test(value)) {
      assert.ok(!seen.has(value), '颜色别名循环 ' + value);
      seen.add(value);
      value = values.get(value.slice(4, -1));
    }
    return value || '';
  };
  const solid = (role, value = resolve(role)) => {
    // contrastOnBlack 对无效输入有白色回退，验证可信的实色令牌时应暴露该错误。
    assert.match(value, /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i, role + ' 需要可度量的 sRGB 实色');
    return value;
  };
  const ink = role => contrastOnBlack(solid(role));
  // 半透明的线画在实色表面上：先按透明度混出实际看到的颜色，再度量。
  ink.over = (role, surface) => {
    const line = resolve(role).match(/^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*(0?\.\d+|1|0)\s*\)$/);
    assert.ok(line, role + ' 需要写成 rgba(r, g, b, a)');
    const alpha = Number(line[4]);
    const base = solid(surface).slice(1).match(/../g).map(pair => parseInt(pair, 16));
    const mixed = base.map((channel, i) => Math.round(Number(line[i + 1]) * alpha + channel * (1 - alpha)));
    return contrastOnBlack('#' + mixed.map(channel => channel.toString(16).padStart(2, '0')).join(''));
  };
  return ink;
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
      // 焦点环也会落在纯黑底上（编辑器的视频区、观看页）：对纯黑同样要到 3∶1。
      const onBlack = ink('focus');
      assert.ok(onBlack >= 3, `focus / #000000 为 ${onBlack.toFixed(2)}，至少需要 3`);
      check('on-accent', 'accent-fill', 4.5);
      // 增强对比时，输入框与按钮的边界（强线）在两种表面上都要到 3∶1。
      if (highContrast) {
        for (const background of ['canvas', 'paper']) {
          const a = ink.over('line-strong', background), b = ink(background);
          const ratio = Math.max(a, b) / Math.min(a, b);
          assert.ok(ratio >= 3, `line-strong / ${background} 为 ${ratio.toFixed(2)}，至少需要 3`);
        }
      }
    });
  }
}
