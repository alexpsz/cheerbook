'use strict';
const { suite, assert, expectAll } = require('./helpers.cjs'),
  { inspect, SLACK } = require('../tools/check-size');
const limits = { default: 1200, over: { 'big.js': 6400 } };
suite
  .test('a file within the default limit passes, one line over fails', () => {
    assert.deepEqual(inspect(limits, { 'a.js': 1200, 'big.js': 6400 }), []);
    assert.match(inspect(limits, { 'a.js': 1201, 'big.js': 6400 })[0], /a\.js 有 1201 行，超过 1200 行/);
  })
  .test('a registered large file may not grow past its own cap', () =>
    assert.match(inspect(limits, { 'big.js': 6401 })[0], /超过登记的上限 6400/)
  );
suite
  .test('a registered large file that shrank must have its cap lowered', () => {
    expectAll
      .deepEqual(inspect(limits, { 'big.js': 6400 - SLACK }), [])
      .match(inspect(limits, { 'big.js': 6400 - SLACK - 1 })[0], /调低到 6299/);
    assert.match(inspect(limits, { 'big.js': 900 })[0], /删除这一条/);
  })
  .test('stale or pointless registrations are reported', () => {
    assert.match(inspect(limits, {})[0], /登记了不存在的文件 big\.js/);
    assert.match(inspect({ default: 1200, over: { 'a.js': 1000 } }, { 'a.js': 10 }).join('\n'), /不高于默认值/);
  });
suite.test(
  'every script under the size limit is measured: .js, .cjs and .mjs, tracked files only, outside node_modules',
  t => {
    const { measure } = require('../tools/check-size'),
      { tempDirectory, writeFile, fixtureGit } = require('./helpers.cjs');
    const root = tempDirectory('check-size-', t),
      { init } = fixtureGit('Fixture', 'fixture@example.com');
    const { git } = init(root),
      lines = n => 'x\n'.repeat(n);
    const files = {
      'lib/a.js': lines(3),
      'tools/b.cjs': lines(4),
      'site/c.mjs': lines(5),
      'worker/d.css': lines(6),
      'tests/e.js': lines(7),
      'worker/node_modules/f.js': lines(8),
    };
    for (const [file, text] of Object.entries(files)) writeFile(root, file, text);
    writeFile(root, 'lib/untracked.js', lines(9));
    git('add', '-f', ...Object.keys(files));
    assert.deepEqual(measure(root), { 'lib/a.js': 3, 'site/c.mjs': 5, 'tools/b.cjs': 4 });
  }
);
