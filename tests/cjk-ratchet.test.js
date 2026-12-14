'use strict';
const { suite, assert, expectAll, ROOT, repoText, fs, path, tempDirectory, runTool } = require('./helpers.cjs'),
  C = require('../tools/check-cjk');
const { execFileSync } = require('node:child_process');
suite
  .from(
    'only string literals count in scripts: comments and regular expressions do not',
    () =>
      [
        '// 注释里的中文不算',
        '/* 块注释也不算 */',
        'const a = \'找到\'; const b = "x";',
        'const r = /作词|作曲/u; const d = 4 / 2 / 1;',
        'const t = `第 ${n} 首${"歌"}`;',
        "const re = [/[\"']/g, '名前'];",
      ].join('\n'),
    source => {
      expectAll
        .deepEqual(
          C.jsLiterals(source).filter(p => /[一-龥]/.test(p)),
          ['找到', '歌', '第 ${} 首${}', '名前']
        )
        .equal(C.count(source, '.js'), 4);
    }
  )
  .from(
    'the tokenizer keeps its place around ${…}, property names like keywords, and postfix ++',
    () => [
      ["const a = `${x} ${/['\"]/.test(s) ? '中文' : 'en'}`;", 1],
      ["const b = obj.in / 2 + '中文';", 1],
      ["let c = i++ / 2 + '中文';", 1],
      ["return /['\"]/.test(s) && f('中文');", 1],
    ],
    cases => {
      for (const [source, n] of cases) assert.equal(C.count(source, '.js'), n, source);
      const mixed = 'const value = {} / divisor / 2 + `literal ${`nested ${binding}`}`;';
      assert.deepEqual(C.maskLiterals(mixed).match(/[a-z]+/g), ['const', 'value', 'divisor', 'binding']);
    }
  )
  .test('pages count text runs and attribute values, stylesheets count strings, comments never', () => {
    assert.equal(C.count('<!-- 说明 --><p title="提示">播放</p><p>{{t:common.skip}}</p>', '.html'), 2);
    assert.equal(C.count('/* 中文 */ a::after { content: "更多"; } b { content: "x"; }', '.css'), 1);
  })
  .test('a file may only go down; a new file starts at zero; exemptions are skipped', () => {
    const baseline = { counts: { 'a.js': 3, 'gone.js': 2 }, exempt: { 'data.js': '数据' } };
    const { problems, lower } = C.compare({ 'a.js': 4, 'new.js': 1, 'data.js': 99 }, baseline);
    expectAll
      .equal(problems.length, 2)
      .match(problems[0], /a\.js.*3 处增加到 4 处/)
      .match(problems[1], /new\.js.*0 处增加到 1 处/);
    expectAll.deepEqual(lower, ['gone.js']).deepEqual(C.compare({ 'a.js': 2 }, baseline).problems, []);
  })
  .from(
    'prune lowers counts and drops files without CJK, and never raises one',
    () => ({ counts: { 'a.js': 3, 'b.js': 2, 'c.js': 1 }, exempt: {} }),
    baseline => {
      assert.deepEqual(C.pruned({ 'a.js': 1, 'b.js': 5 }, baseline).counts, { 'a.js': 1, 'b.js': 2 });
    }
  )
  .from(
    'the repository is within its baseline, and every exemption has a reason',
    () => C.readBaseline(),
    baseline => {
      assert.deepEqual(C.compare(C.measure(), baseline).problems, []);
      for (const reason of Object.values(baseline.exempt)) assert.ok(reason.trim());
    }
  )
  .test('no code decides by reading Chinese text it shows', () => {
    const cjk = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}]';
    const selector = new RegExp(`\\[[a-z-]+[~|^$*]?=["'][^"']*${cjk}`, 'u'); // Catch selectors and branches tied to translated wording.
    const branch = new RegExp(`\\.(?:startsWith|endsWith|includes)\\(\\s*['"\`][^'"\`]*${cjk}`, 'u'),
      found = [];
    for (const file of C.files(ROOT).filter(f => f.startsWith('site/') && /\.(?:js|css)$/.test(f)))
      repoText(file)
        .split('\n')
        .forEach((line, i) => {
          if (selector.test(line) || branch.test(line)) found.push(`${file}:${i + 1}`);
        });
    assert.deepEqual(found, []);
  });

// The tools modules of the site build: what they write into pages counts, what they throw or print for the command line does not.
const cjk = piece => /[一-龥]/.test(piece);

/** A throw-away copy of every folder the check reads, so a test can edit the real templates and run the real check. */
function scannedCopy(t) {
  const root = tempDirectory('cheerbook-cjk-', t);
  for (const dir of ['lib', 'site', 'worker', 'tools']) {
    fs.cpSync(path.join(ROOT, dir), path.join(root, dir), {
      recursive: true,
      filter: from => path.basename(from) !== 'node_modules',
    });
  }
  return root;
}

/** Put `text` in front of the one place `anchor` appears in `file`, and return a function that undoes it. */
function insertBefore(root, file, anchor, text) {
  const full = path.join(root, file);
  const source = fs.readFileSync(full, 'utf8');
  const at = source.indexOf(anchor);
  assert.ok(at >= 0 && source.indexOf(anchor, at + 1) < 0, `${file} should contain ${anchor} exactly once`);
  fs.writeFileSync(full, source.slice(0, at) + text + source.slice(at));
  return () => fs.writeFileSync(full, source);
}

suite.test('a build module counts the text it can put on a page, not what it throws or prints', () => {
  const source = [
    "if (bad) throw new Error(`第 ${n} 个问题：${x ? '甲' : '乙'}`);",
    "console.log('网站已生成', `共 ${n} 份`); process.stderr.write('出错了');",
    "const error = new TypeError('类型不对');",
    "if (missing) throw new MissingWord(locale, key, '词条无法填入')",
    'const html = `<p>页面文字</p>`;',
    "check(() => { throw new Error('出错') }, '按钮');",
    "const shown = showError('提示'); const label = obj.throw ? '标签' : '';",
  ].join('\n');
  assert.deepEqual(C.pageLiterals(source).filter(cjk), ['<p>页面文字</p>', '按钮', '提示', '标签']);
  assert.equal(C.jsLiterals(source).filter(cjk).length, 13, 'Files outside the build still count every literal');
  assert.equal(C.maskLiterals(source).length, source.length, 'Masking keeps every column');
});

suite.test(
  'the check registers every tools module the site build loads, and no page module the build does not load',
  () => {
    const loaded = C.buildModules(ROOT);
    assert.deepEqual(C.registryProblems(loaded), []);
    for (const file of [
      'tools/build-site.js',
      'tools/build-pages.js',
      'tools/embed-page.js',
      'tools/share-page.js',
      'tools/editor-markup.js',
    ]) {
      assert.ok(loaded.includes(file), `${file} is loaded by the build`);
      assert.ok(C.files(ROOT).includes(file), `${file} is scanned`);
    }
    const [unlisted] = C.registryProblems([...loaded, 'tools/synthetic-widget.js']);
    assert.match(unlisted, /^tools\/synthetic-widget\.js：.*BUILD_MODULES/);
    const [stale] = C.registryProblems(loaded.filter(file => file !== 'tools/mypick.js'));
    assert.match(stale, /^tools\/mypick\.js：.*BUILD_MODULES/);
    assert.deepEqual(
      C.registryProblems(loaded.filter(file => file !== 'tools/format-samples.js')),
      [],
      'A module listed with a reason may go unloaded'
    );
  }
);

suite.test('Chinese written into what a page module writes fails the check and names that module', t => {
  const root = scannedCopy(t);
  const control = runTool('check-cjk.js', [], { source: root });
  assert.equal(control.status, 0, control.stderr);
  const cases = [
    [
      'tools/editor-markup.js',
      '<label class="ed-field block"><span>{{t:editor.video.dialog.link}}</span>',
      '<p>请粘贴视频链接</p>',
    ],
    ['tools/build-pages.js', '<div class="hero"><h1>', '<p>合成提示</p>'],
    ['tools/embed-page.js', '<p class="viewer-note">', '<p>合成提示</p>'],
    ['tools/share-page.js', '<p class="byline">', '<p>合成提示</p>'],
    ['tools/html.js', '<link rel="stylesheet" href="/tokens.css">', '<p>合成提示</p>'],
    ['tools/localized-page.js', "<span>' + body(original)", '合成提示'],
    ['tools/mypick.js', ' target="_blank"', ' title="合成提示"'],
    ['tools/make-og.cjs', '<small>cheerbook', '<p>合成提示</p>'],
  ];
  for (const [file, anchor, text] of cases) {
    const undo = insertBefore(root, file, anchor, text);
    const result = runTool('check-cjk.js', [], { source: root });
    undo();
    assert.equal(result.status, 1, `${file}: ${result.stdout}`);
    assert.match(result.stderr, new RegExp(`^${file.replace('.', '\\.')}：.*增加到`, 'm'));
    assert.doesNotMatch(result.stderr, /site\/editor\/page\.html/, 'The words are reported where they are written');
  }
});

suite.test('a tools module the site build starts to load fails the check until it is registered', t => {
  const root = scannedCopy(t);
  fs.writeFileSync(
    path.join(root, 'tools', 'synthetic-widget.js'),
    "'use strict';\nmodule.exports = () => '<p>合成</p>';\n"
  );
  const unlisted = /^tools\/synthetic-widget\.js：.*BUILD_MODULES/m;
  const cases = [
    ['tools/build-site.js', "require('./synthetic-widget');", unlisted],
    ['lib/library.js', "require('../tools/synthetic-widget');", unlisted],
    ['lib/cheer.js', "require ('../tools/synthetic-widget');", unlisted],
    [
      'lib/library.js',
      "require(path.join(__dirname, '../tools/synthetic-widget'));",
      /^lib\/library\.js:\d+：.*require/m,
    ],
  ];
  const missed = [];
  for (const [file, line, problem] of cases) {
    const full = path.join(root, file);
    const source = fs.readFileSync(full, 'utf8');
    fs.appendFileSync(full, '\n' + line + '\n');
    const result = runTool('check-cjk.js', [], { source: root });
    fs.writeFileSync(full, source);
    if (result.status !== 1 || !problem.test(result.stderr))
      missed.push(`${file} ${line} → ${result.status} ${result.stdout}${result.stderr}`);
  }
  assert.deepEqual(missed, []);
});

suite.test('every tools module the build loads when it runs is one the check finds', () => {
  const script =
    'for (const entry of process.argv.slice(1)) require(entry); console.log(JSON.stringify(Object.keys(require.cache)));';
  const entries = require('../tools/build-modules').BUILD_ENTRIES.map(file => path.join(ROOT, file));
  const cached = JSON.parse(execFileSync(process.execPath, ['-e', script, ...entries], { encoding: 'utf8' }));
  const loaded = cached
    .map(file => path.relative(ROOT, file).split(path.sep).join('/'))
    .filter(file => /^tools\/.+\.c?js$/.test(file));
  const found = C.buildModules(ROOT);
  assert.ok(loaded.includes('tools/build-site.js'), 'The child process loaded the build');
  assert.deepEqual(
    loaded.filter(file => !found.includes(file)),
    []
  );
});

suite.test('without tools/score-data.cjs, as in the public layer, the check still passes', t => {
  const root = scannedCopy(t);
  fs.rmSync(path.join(root, 'tools', 'score-data.cjs'), { force: true });
  const result = runTool('check-cjk.js', [], { source: root });
  assert.equal(result.status, 0, result.stderr);
});
