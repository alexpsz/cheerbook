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

test('only the build version of a reference to the site’s own files is taken out, and that it had one stays', () => {
  const { withoutVersion } = require('../tools/site-snapshot');
  const page = '<script src="/editor/app.js?v=0123456789" type="module"></script><link href=\'/tokens.css?v=abcdef0123\'>';
  assert.equal(withoutVersion(page), '<script src="/editor/app.js?v=" type="module"></script><link href=\'/tokens.css?v=\'>');
  // A reference that lost its version is not the same page.
  assert.notEqual(withoutVersion('<script src="/editor/app.js"></script>'), withoutVersion('<script src="/editor/app.js?v=0123456789"></script>'));
  // `?v=` anywhere else is part of the page: an id, text, another site's address.
  for (const other of ['<div id="editor?v=0123456789">', '<p>?v=0123456789</p>', '"https://example.com/app.js?v=0123456789"', '"/editor/app.js?v=0123456789x"']) {
    assert.equal(withoutVersion(other), other);
  }
  // Every version the real build writes is one this takes out (the build's own pattern, shared).
  const { ASSET_PATH } = require('../tools/build-site');
  assert.ok(new RegExp(ASSET_PATH).test('/i18n/editor.zh-Hans.js'));
});

test('the Chinese words for scripts are recorded by content, other scripts only as present', () => {
  const { PINNED } = require('../tools/site-snapshot');
  for (const file of ['i18n/editor.zh-Hans.js', 'i18n/site.zh-Hans.js', 'i18n/mix-form.zh-Hans.js', 'index.html', '_headers', 'sitemap.xml']) assert.ok(PINNED(file), file);
  for (const file of ['editor/app.js', 'locale.js', 'tokens.css', 'i18n/editor.ja.js']) assert.ok(!PINNED(file), file);
  const recorded = JSON.parse(fs.readFileSync(RECORD, 'utf8')).files;
  for (const file of ['i18n/editor.zh-Hans.js', 'i18n/site.zh-Hans.js', 'i18n/mix-form.zh-Hans.js']) assert.match(String(recorded[file]), /^[0-9a-f]{64}$/, file);
});

test('a changed Chinese word for a script shows in the snapshot', () => {
  const os = require('node:os');
  const path = require('node:path');
  const root = path.join(__dirname, '..');
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-snapshot-words-'));
  try {
    for (const dir of ['spec', 'site', 'lib', 'i18n']) fs.cpSync(path.join(root, dir), path.join(copy, dir), { recursive: true });
    const file = path.join(copy, 'i18n', 'zh-Hans', 'editor.json');
    const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(typeof catalog.messages['editor.content.defaultNote'], 'string');
    catalog.messages['editor.content.defaultNote'] = '合成提示';
    fs.writeFileSync(file, JSON.stringify(catalog, null, 2) + '\n');
    assert.deepEqual(compare(snapshot(root), snapshot(copy)), ['内容变了：i18n/editor.zh-Hans.js']);
  } finally {
    fs.rmSync(copy, { recursive: true, force: true });
  }
});
