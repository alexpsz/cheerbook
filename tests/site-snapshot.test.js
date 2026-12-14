'use strict'; // Record the shared site, its page dictionaries and its static resources.
const { suite, assert, ROOT, makeRepo, changeChineseWord, fs, path, jsonAt } = require('./helpers.cjs');
const { snapshot, compare, RECORD, PINNED, withoutVersion } = require('../tools/site-snapshot');
suite
  .test('the Chinese site built from the fixture library matches the recorded snapshot', () => {
    assert.deepEqual(
      compare(jsonAt(RECORD), snapshot()),
      [],
      '若有意改变中文网站，请在单独的提交里运行 node tools/site-snapshot.js --update'
    );
  })
  .from(
    'the comparison names added, missing and changed files, and ignores nothing else',
    () => ({ files: { 'a.html': 'x', 'b.js': true, 'c.html': 'y' } }),
    was => {
      assert.deepEqual(compare(was, { files: { 'a.html': 'z', 'c.html': 'y', 'd.html': 'w' } }), [
        '内容变了：a.html',
        '少了文件：b.js',
        '新增文件：d.html',
      ]);
      assert.deepEqual(compare(was, was), []);
    }
  )
  .from(
    'only the version this build stamped is taken out, only from the files it stamps, and that each had one stays',
    () => '0123456789',
    version => {
      const page =
        '<script src="/editor/app.js?v=0123456789" type="module"></script><link href=\'/tokens.css?v=0123456789\'>';
      assert.equal(
        withoutVersion(page, version),
        '<script src="/editor/app.js?v=" type="module"></script><link href=\'/tokens.css?v=\'>'
      );
      // A reference that lost its version is not the same page.
      assert.notEqual(
        withoutVersion('<script src="/editor/app.js"></script>', version),
        withoutVersion('<script src="/editor/app.js?v=0123456789"></script>', version)
      );
      // Nor one that names another build's version: a browser could keep using an old script.
      assert.notEqual(
        withoutVersion('<script src="/locale.js?v=0000000000"></script>', version),
        withoutVersion('<script src="/locale.js?v=0123456789"></script>', version)
      );
      // `?v=` anywhere else is part of the page: an id, text, another site's address.
      [
        '<div id="editor?v=0123456789">',
        '<p>?v=0123456789</p>',
        '"https://example.com/app.js?v=0123456789"',
        '"/editor/app.js?v=0123456789x"',
      ].forEach(other => assert.equal(withoutVersion(other, version), other));
      assert.throws(() => withoutVersion(page, undefined));
      const { ASSET_PATH, stamped } = require('../tools/build-site');
      assert.ok(
        new RegExp(ASSET_PATH).test('/i18n/editor.zh-Hans.js'),
        'Recognize every version added by the site build'
      );
      for (const file of ['index.html', 'editor/index.html', 'browse.js', 'editor/app.js'])
        assert.ok(stamped(file), file); // Count raw unstamped bytes.
      for (const file of [
        'i18n/editor.zh-Hans.js',
        'index.json',
        'spec/mix-library.json',
        'editor/lib.js',
        'sitemap.xml',
      ])
        assert.ok(!stamped(file), file);
    }
  )
  .test('a page that names another build’s version of a script shows in the snapshot', t => {
    const built = tail => {
      // The build stamps plain local URLs but must not overwrite an already versioned reference.
      const copy = makeRepo({}, { t }),
        template = path.join(copy, 'site', 'editor', 'page.html');
      fs.writeFileSync(template, fs.readFileSync(template, 'utf8') + tail);
      return snapshot(copy);
    };
    assert.deepEqual(
      compare(
        built('\n<script src="/locale.js"></script>\n'),
        built('\n<script src="/locale.js?v=0000000000"></script>\n')
      ),
      ['内容变了：editor/index.html']
    );
  })
  .test('the runtime language packs are recorded by content, other scripts only as present', () => {
    for (const file of [
      'i18n/editor.zh-Hans.js',
      'i18n/site.zh-Hans.js',
      'i18n/mix-form.zh-Hans.js',
      'i18n/editor.ja.js',
      'index.html',
      '_headers',
      'sitemap.xml',
    ])
      assert.ok(PINNED(file), file);
    for (const file of ['editor/app.js', 'locale.js', 'tokens.css']) assert.ok(!PINNED(file), file);
    const recorded = jsonAt(RECORD).files;
    for (const file of ['i18n/editor.zh-Hans.js', 'i18n/site.zh-Hans.js', 'i18n/mix-form.zh-Hans.js'])
      assert.match(String(recorded[file]), /^[0-9a-f]{64}$/, file);
  })
  .from(
    'a changed Chinese word for a script shows in the snapshot',
    t => makeRepo({}, { t }),
    copy => {
      assert.equal(typeof changeChineseWord(copy, 'editor', 'editor.content.defaultNote', '合成提示'), 'string');
      const changes = compare(snapshot(ROOT), snapshot(copy));
      assert.ok(changes.includes('内容变了：i18n/editor.zh-Hans.js'));
      assert.ok(changes.includes('内容变了：editor/index.html'));
      assert.ok(changes.some(line => /新增文件：i18n\/page-.*zh-Hans\.js/.test(line)));
    }
  );
