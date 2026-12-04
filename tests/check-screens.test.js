'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { compare } = require('../tools/check-screens');

test('指纹相同或键顺序变化时没有差异', () => {
  assert.deepEqual(compare({ 手机: { x: 1, y: 2 } }, { 手机: { y: 2, x: 1 } }), []);
});

test('按画面报告变动项的前后值，保留零宽和隐藏', () => {
  const old = { 手机: { 文字列: { 宽度: 292, 行数: 1 }, 时间列: { 可见: true, 宽度: 52 } }, 桌面: {} };
  const now = { 手机: { 文字列: { 宽度: 52, 行数: 3 }, 时间列: { 可见: false, 宽度: 0 } }, 桌面: {} };
  assert.deepEqual(compare(old, now), [{ name: '手机', lines: [
    '文字列 · 宽度：292 → 52', '文字列 · 行数：1 → 3', '时间列 · 可见：true → false', '时间列 · 宽度：52 → 0',
  ] }]);
});

test('报告画面、测量点和属性的增删', () => {
  assert.deepEqual(compare({ 旧: {}, 手机: { 旧列: { 左: 0 }, 行: { 宽: 10 } } },
    { 新: {}, 手机: { 新列: { 左: 0 }, 行: {} } }), [
    { name: '旧', lines: ['移除画面'] }, { name: '手机', lines: [
      '移除：旧列', '移除：行 · 宽', '新增：新列',
    ] }, { name: '新', lines: ['新增画面'] },
  ]);
});
