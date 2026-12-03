'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../tools/check-cjk');

test('only string literals count in scripts: comments and regular expressions do not', () => {
  const source = [
    '// 注释里的中文不算',
    '/* 块注释也不算 */',
    "const a = '找到'; const b = \"x\";",
    'const r = /作词|作曲/u; const d = 4 / 2 / 1;',
    'const t = `第 ${n} 首${"歌"}`;',
    "const re = [/[\"']/g, '名前'];",
  ].join('\n');
  assert.deepEqual(C.jsLiterals(source).filter(p => /[一-龥]/.test(p)), ['找到', '歌', '第 ${} 首${}', '名前']);
  assert.equal(C.count(source, '.js'), 4);
});

test('the tokenizer keeps its place around ${…}, property names like keywords, and postfix ++', () => {
  const cases = [
    ["const a = `${x} ${/['\"]/.test(s) ? '中文' : 'en'}`;", 1],
    ["const b = obj.in / 2 + '中文';", 1],
    ["let c = i++ / 2 + '中文';", 1],
    ["return /['\"]/.test(s) && f('中文');", 1],
  ];
  for (const [source, n] of cases) assert.equal(C.count(source, '.js'), n, source);
});

test('pages count text runs and attribute values, stylesheets count strings, comments never', () => {
  assert.equal(C.count('<!-- 说明 --><p title="提示">播放</p><p>{{t:common.skip}}</p>', '.html'), 2);
  assert.equal(C.count('/* 中文 */ a::after { content: "更多"; } b { content: "x"; }', '.css'), 1);
});

test('a file may only go down; a new file starts at zero; exemptions are skipped', () => {
  const baseline = { counts: { 'a.js': 3, 'gone.js': 2 }, exempt: { 'data.js': '数据' } };
  const { problems, lower } = C.compare({ 'a.js': 4, 'new.js': 1, 'data.js': 99 }, baseline);
  assert.equal(problems.length, 2);
  assert.match(problems[0], /a\.js.*3 处增加到 4 处/);
  assert.match(problems[1], /new\.js.*0 处增加到 1 处/);
  assert.deepEqual(lower, ['gone.js']);
  assert.deepEqual(C.compare({ 'a.js': 2 }, baseline).problems, []);
});

test('prune lowers counts and drops files without CJK, and never raises one', () => {
  const baseline = { counts: { 'a.js': 3, 'b.js': 2, 'c.js': 1 }, exempt: {} };
  assert.deepEqual(C.pruned({ 'a.js': 1, 'b.js': 5 }, baseline).counts, { 'a.js': 1, 'b.js': 2 });
});

test('the repository is within its baseline, and every exemption has a reason', () => {
  const baseline = C.readBaseline();
  assert.deepEqual(C.compare(C.measure(), baseline).problems, []);
  for (const reason of Object.values(baseline.exempt)) assert.ok(reason.trim());
});

test('no code decides by reading Chinese text it shows', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.resolve(__dirname, '..');
  const cjk = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}]';
  // A selector on a translated attribute (aria-label="暂停"), or a branch on a sentence's wording.
  const selector = new RegExp(`\\[[a-z-]+[~|^$*]?=["'][^"']*${cjk}`, 'u');
  const branch = new RegExp(`\\.(?:startsWith|endsWith|includes)\\(\\s*['"\`][^'"\`]*${cjk}`, 'u');
  const found = [];
  for (const file of C.files(root).filter(f => f.startsWith('site/') && /\.(?:js|css)$/.test(f))) {
    fs.readFileSync(path.join(root, file), 'utf8').split('\n').forEach((line, i) => {
      if (selector.test(line) || branch.test(line)) found.push(`${file}:${i + 1}`);
    });
  }
  assert.deepEqual(found, []);
});
