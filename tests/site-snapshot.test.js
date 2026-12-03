'use strict';
// Record the shared site, its page dictionaries and its static resources.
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

test('only the version this build stamped is taken out, only from the files it stamps, and that each had one stays', () => {
  const { withoutVersion } = require('../tools/site-snapshot');
  const version = '0123456789';
  const page = '<script src="/editor/app.js?v=0123456789" type="module"></script><link href=\'/tokens.css?v=0123456789\'>';
  assert.equal(withoutVersion(page, version), '<script src="/editor/app.js?v=" type="module"></script><link href=\'/tokens.css?v=\'>');
  // A reference that lost its version is not the same page.
  assert.notEqual(withoutVersion('<script src="/editor/app.js"></script>', version), withoutVersion('<script src="/editor/app.js?v=0123456789"></script>', version));
  // Nor one that names another build's version: a browser could keep using an old script.
  assert.notEqual(withoutVersion('<script src="/locale.js?v=0000000000"></script>', version), withoutVersion('<script src="/locale.js?v=0123456789"></script>', version));
  // `?v=` anywhere else is part of the page: an id, text, another site's address.
  for (const other of ['<div id="editor?v=0123456789">', '<p>?v=0123456789</p>', '"https://example.com/app.js?v=0123456789"', '"/editor/app.js?v=0123456789x"']) {
    assert.equal(withoutVersion(other, version), other);
  }
  assert.throws(() => withoutVersion(page, undefined));
  // Every version the real build writes is one this takes out (the build's own pattern, shared).
  const { ASSET_PATH, stamped } = require('../tools/build-site');
  assert.ok(new RegExp(ASSET_PATH).test('/i18n/editor.zh-Hans.js'));
  // The words and data files are not stamped, so their bytes count as they are.
  for (const file of ['index.html', 'editor/index.html', 'browse.js', 'editor/app.js']) assert.ok(stamped(file), file);
  for (const file of ['i18n/editor.zh-Hans.js', 'index.json', 'spec/mix-library.json', 'editor/lib.js', 'sitemap.xml']) assert.ok(!stamped(file), file);
});

test('a page that names another build’s version of a script shows in the snapshot', () => {
  const os = require('node:os');
  const path = require('node:path');
  const root = path.join(__dirname, '..');
  const copies = [];
  try {
    // Two editor templates that differ only in this: one names /locale.js plainly (the build stamps its own version),
    // the other with a fixed old version (the build leaves a reference that has one alone).
    const built = tail => {
      const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-snapshot-stamp-'));
      copies.push(copy);
      for (const dir of ['spec', 'site', 'lib', 'i18n']) fs.cpSync(path.join(root, dir), path.join(copy, dir), { recursive: true });
      const template = path.join(copy, 'site', 'editor', 'page.html');
      fs.writeFileSync(template, fs.readFileSync(template, 'utf8') + tail);
      return snapshot(copy);
    };
    assert.deepEqual(compare(built('\n<script src="/locale.js"></script>\n'), built('\n<script src="/locale.js?v=0000000000"></script>\n')), ['内容变了：editor/index.html']);
  } finally {
    for (const copy of copies) fs.rmSync(copy, { recursive: true, force: true });
  }
});

test('the runtime language packs are recorded by content, other scripts only as present', () => {
  const { PINNED } = require('../tools/site-snapshot');
  for (const file of ['i18n/editor.zh-Hans.js', 'i18n/site.zh-Hans.js', 'i18n/mix-form.zh-Hans.js', 'i18n/editor.ja.js', 'index.html', '_headers', 'sitemap.xml']) assert.ok(PINNED(file), file);
  for (const file of ['editor/app.js', 'locale.js', 'tokens.css']) assert.ok(!PINNED(file), file);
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
    const changes = compare(snapshot(root), snapshot(copy));
    assert.ok(changes.includes('内容变了：i18n/editor.zh-Hans.js'));
    assert.ok(changes.includes('内容变了：editor/index.html'));
    assert.ok(changes.some(line => /新增文件：i18n\/page-.*zh-Hans\.js/.test(line)));
  } finally {
    fs.rmSync(copy, { recursive: true, force: true });
  }
});
