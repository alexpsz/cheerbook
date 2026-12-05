'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const LICENSE = 'PolyForm-Noncommercial-1.0.0';
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0')
  .filter(file => /(?:^|\/)package(?:-lock)?\.json$/.test(file) && !file.includes('node_modules/'));

test('every package manifest and lock file names the code licence', () => {
  assert.ok(tracked.includes('package.json'));
  for (const file of tracked) {
    const data = JSON.parse(read(file));
    const own = file.endsWith('package-lock.json') ? data.packages?.[''] : data;
    assert.equal(own?.license, LICENSE, file + ' 的 license 应为 ' + LICENSE);
  }
});

test('the licence text and the two required notice lines are in place', () => {
  assert.match(read('LICENSE'), /^# PolyForm Noncommercial License 1\.0\.0/m);
  const notices = read('NOTICE.md').split('\n').filter(line => line.startsWith('Required Notice:'));
  assert.equal(notices.length, 2);
});
