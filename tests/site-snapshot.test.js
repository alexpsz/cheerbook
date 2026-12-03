'use strict';
// The Chinese site stays byte-for-byte what was recorded, with its words kept in i18n/zh-Hans.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { snapshot, compare, RECORD } = require('../tools/site-snapshot');

test('the Chinese site built from the fixture library matches the recorded snapshot', () => {
  const differences = compare(JSON.parse(fs.readFileSync(RECORD, 'utf8')), snapshot());
  assert.deepEqual(differences, [], '若有意改变中文网站，请在单独的提交里运行 node tools/site-snapshot.js --update');
});

test('the comparison names added, missing and changed files, and ignores nothing else', () => {
  const was = { files: { 'a.html': 'x', 'b.js': true, 'c.html': 'y' } };
  const now = { files: { 'a.html': 'z', 'c.html': 'y', 'd.html': 'w' } };
  assert.deepEqual(compare(was, now), ['内容变了：a.html', '少了文件：b.js', '新增文件：d.html']);
  assert.deepEqual(compare(was, was), []);
});
