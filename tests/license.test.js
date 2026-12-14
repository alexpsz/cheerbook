'use strict';
const { suite, checkEach, assert, ROOT, repoText: read, execFileSync } = require('./helpers.cjs');
const LICENSE = 'PolyForm-Noncommercial-1.0.0';
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0')
  .filter(file => /(?:^|\/)package(?:-lock)?\.json$/.test(file) && !file.includes('node_modules/'));
suite
  .test('every package manifest and lock file names the code licence', () => {
    assert.ok(tracked.includes('package.json'));
    checkEach(
      tracked,
      file => JSON.parse(read(file)),
      (data, file) => {
        const own = file.endsWith('package-lock.json') ? data.packages?.[''] : data;
        assert.equal(own?.license, LICENSE, file + ' 的 license 应为 ' + LICENSE);
      }
    );
  })
  .test('the licence text and the two required notice lines are in place', () => {
    assert.match(read('LICENSE'), /^# PolyForm Noncommercial License 1\.0\.0/m);
    assert.equal(
      read('NOTICE.md')
        .split('\n')
        .filter(line => line.startsWith('Required Notice:')).length,
      2
    );
  });
