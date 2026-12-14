'use strict';
const { suite, checkEach, assert, expectAll } = require('./helpers.cjs'),
  { compare, readLayouts, layouts } = require('../tools/check-screens');
suite
  .from(
    '两种浏览器分别保留认可值，只有完全相同的测量才共用',
    () => ({ 手机: { 滚动: false, 歌名: { 宽: 80 }, 视频: { 存在: false } } }),
    chromium => {
      const webkit = structuredClone(chromium);
      webkit.手机.歌名.宽 = 81;
      const text = layouts({ chromium, webkit }),
        restored = readLayouts(text);
      expectAll
        .equal(JSON.stringify(restored), JSON.stringify({ chromium, webkit }))
        .equal(text.split('"视频"').length, 2);
      restored.chromium.手机.视频.存在 = true;
      assert.deepEqual(readLayouts(layouts(restored)).webkit, webkit);
    }
  )
  .from(
    '同一组画面分别还原隐藏状态、坐标和浏览器差异，缺列拒绝读取',
    () => ({ 存在: true, 可见: true, 左: 1, 上: 2, 宽度: 34, 高度: 56, 行数: 1 }),
    point => {
      const chromium = { 桌面: { 标题: point }, 手机: { 标题: { ...point, 可见: false, 行数: 0 } } },
        webkit = structuredClone(chromium);
      webkit.桌面.标题.左++;
      const text = layouts({ chromium, webkit });
      assert.equal(JSON.stringify(readLayouts(text)), JSON.stringify({ chromium, webkit }));
      const incomplete = JSON.parse(text);
      incomplete.画面组[0].测量[0].pop();
      assert.throws(() => readLayouts(JSON.stringify(incomplete)), /列数/);
    }
  )
  .from(
    '单个浏览器、增删测量或顺序不同的认可版仍各自完整保留',
    () => ({ 手机: { 一: 1, 二: 2 } }),
    chromium => {
      checkEach(
        [null, {}, { 手机: {} }, { 手机: { 二: 2, 一: 1 } }, { 桌面: { 一: 1 } }],
        webkit => (webkit ? { chromium, webkit } : { chromium }),
        record =>
          expectAll
            .equal(JSON.stringify(readLayouts(layouts(record))), JSON.stringify(record))
            .deepEqual(readLayouts(JSON.stringify(record)), record)
      );
    }
  )
  .test('指纹相同或键顺序变化时没有差异', () =>
    assert.deepEqual(compare({ 手机: { x: 1, y: 2 } }, { 手机: { y: 2, x: 1 } }), [])
  );
suite
  .from(
    '按画面报告变动项的前后值，保留零宽和隐藏',
    () => ({ 手机: { 文字列: { 宽度: 292, 行数: 1 }, 时间列: { 可见: true, 宽度: 52 } }, 桌面: {} }),
    old => {
      const now = { 手机: { 文字列: { 宽度: 52, 行数: 3 }, 时间列: { 可见: false, 宽度: 0 } }, 桌面: {} };
      assert.deepEqual(compare(old, now), [
        {
          name: '手机',
          lines: [
            '文字列 · 宽度：292 → 52',
            '文字列 · 行数：1 → 3',
            '时间列 · 可见：true → false',
            '时间列 · 宽度：52 → 0',
          ],
        },
      ]);
    }
  )
  .test('报告画面、测量点和属性的增删', () =>
    assert.deepEqual(
      compare({ 旧: {}, 手机: { 旧列: { 左: 0 }, 行: { 宽: 10 } } }, { 新: {}, 手机: { 新列: { 左: 0 }, 行: {} } }),
      [
        { name: '旧', lines: ['移除画面'] },
        { name: '手机', lines: ['移除：旧列', '移除：行 · 宽', '新增：新列'] },
        { name: '新', lines: ['新增画面'] },
      ]
    )
  );
