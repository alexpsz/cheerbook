'use strict';
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const checker = path.resolve(__dirname, '../tools/check-floor.js');
const testFile = 'tests/nested/sample.test.js';
const assertions = 'assert.ok(first);\nassert.equal(second, true);\n';
const wait = ms => `await page.waitForTimeout(${ms});\n`;
const style = 'tools/style-baseline.json';
const cjk = 'tools/cjk-baseline.json';
const exceptions = 'floor-exceptions.json';
const styleRow = ['duration', 'sample.css', '', '.sample', 'transition', '20ms', 1];

function repository(t, files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'floor-fixture-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' };
  const options = { cwd: root, env, encoding: 'utf8' };
  const git = (...args) => execFileSync('git', args, options);
  function write(file, content) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  }
  git('init', '-q', '-b', 'main');
  for (const [file, content] of Object.entries({ [testFile]: assertions, [exceptions]: [], ...files })) write(file, content);
  git('add', '--', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'commit', '-qm', 'fixture');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  function check(status, ...args) {
    const result = spawnSync(process.execPath, [checker, ...args], options);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, status, output);
    return output;
  }
  return { root, write, git, check };
}

test('removed assertions and every new skip marker have file and line numbers', t => {
  const { write, check } = repository(t);
  const markers = ['skip', 'todo', 'only'].map(name => 'test.' + name + '("synthetic", fn);');
  markers.push('describe.' + 'only("synthetic", fn);');
  for (const name of ['skip', 'todo']) markers.push('test("synthetic", { ' + name + ': true }, fn);');
  write(testFile, 'assert.ok(first);\n' + markers.join('\n') + '\n');
  const output = check(1);
  assert.ok(output.includes(`"${testFile}":2 [assert]`), output);
  for (const [i] of markers.entries()) assert.ok(output.includes(`"${testFile}":${i + 2} [skip]`), output);
  write(testFile, assertions + '// test.skip("sample");\nconst fixture = "describe.only";\n');
  assert.match(check(0), /守底线检查通过/);
});

test('unstaged rename, staged rename with an unstaged edit, deletion and untracked tests', t => {
  const { write, check, root, git } = repository(t);
  const renamed = 'tests/移动.test.js';
  fs.renameSync(path.join(root, testFile), path.join(root, renamed));
  check(0);
  git('add', '--', testFile, renamed);
  write(renamed, assertions.replace('assert.ok(first);', ''));
  // Keep enough of the source for Git to recognize its rename.
  assert.match(check(1), /移动\.test\.js":1 \[assert\]/);
  fs.unlinkSync(path.join(root, renamed));
  assert.match(check(1), /sample\.test\.js":1 \[delete\]/);
  write(testFile, assertions);
  write('tests/new.test.js', 'test.' + 'todo("future");');
  assert.match(check(1), /new\.test\.js":1 \[skip\]/);
});

test('both baseline formats count records, multiplicities and CJK exemptions', t => {
  const { write, check } = repository(t, {
    [style]: { entries: [styleRow] }, [cjk]: { counts: { 'sample.js': 2 }, exempt: {} },
  });
  write(style, { entries: [[...styleRow.slice(0, 6), 2]] });
  write(cjk, { counts: { 'sample.js': 1 }, exempt: { 'another.js': '合成示例' } });
  let output = check(1);
  assert.match(output, /style-baseline\.json":\d+ \[baseline\]/);
  assert.match(output, /cjk-baseline\.json":\d+ \[baseline\]/);
  write(style, { entries: [] });
  write(cjk, { counts: { 'a.js': 1, 'b.js': 1 }, exempt: {} });
  output = check(1);
  assert.match(output, /cjk-baseline\.json":\d+ \[baseline\]/);
  write(cjk, { counts: { 'sample.js': 1 }, exempt: {} });
  check(0);
});

test('fixed waits are totaled across browser regressions only', t => {
  const first = 'tests/a-browser.cjs', second = 'tests/new-browser.cjs';
  const { write, check } = repository(t, { [first]: wait(1000) });
  write(first, wait(300));
  write(second, wait(700));
  write('tests/manual.cjs', wait(5000));
  check(0);
  write(second, wait(700) + wait(1));
  assert.match(check(1), /new-browser\.cjs":1 \[wait\]/);
  write(second, 'const delay = 7_01;\n' + wait('delay'));
  assert.match(check(1), /增加了 701 毫秒/);
  write(second, wait('computeDelay()'));
  assert.match(check(1), /毫秒数无法静态核对/);
});

test('exceptions report additions and removals, require a reason and match file and kind exactly', t => {
  const previous = { file: 'tests/old.test.js', kind: 'delete', reason: '合成替换' };
  const { write, check } = repository(t, { [exceptions]: [previous] });
  write(testFile, 'assert.ok(first);\n');
  const entry = { file: testFile, kind: 'assert', reason: '合成理由\n::warning::' };
  write(exceptions, [entry]);
  const output = check(0);
  assert.match(output, /floor-exceptions\.json 已变更，本次放宽了 1 处底线/);
  assert.match(output, /移除 .*old\.test\.js/);
  assert.match(output, /已放宽 .*\[assert\]/);
  assert.doesNotMatch(output, /^::/m);
  write(exceptions, [{ ...entry, kind: 'skip' }]);
  assert.match(check(1), /违规 .*\[assert\]/);
  write(exceptions, [{ ...entry, file: 'tests/*' }]);
  assert.match(check(1), /违规 .*\[assert\]/);
  write(exceptions, [{ ...entry, reason: '  ' }]);
  assert.match(check(1), /非空 reason/);
});

test('default uses the merge base, explicit base uses that commit, missing base exits 2', t => {
  const { write, git, check } = repository(t);
  write(testFile, 'assert.ok(first);\n');
  git('add', '--', testFile);
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'commit', '-qm', 'fixture delta');
  assert.match(check(1), /断言调用行净减少 1 行/);
  check(0, '--base', 'HEAD');
  assert.match(check(2, '--base', 'missing'), /无法取得基准提交/);
  git('update-ref', '-d', 'refs/remotes/origin/main');
  assert.match(check(2), /无法取得基准提交/);
});

test('an exception already in the base is spent; a new one left unused is only pointed out', t => {
  const spent = { file: testFile, kind: 'assert', reason: '合成：上一次改动' };
  const { write, check } = repository(t, { [exceptions]: [spent] });
  assert.match(check(0), /已失效 .*sample\.test\.js.*\[assert\]/);
  write(testFile, 'assert.ok(first);\n');
  let output = check(1);
  assert.match(output, /违规 .*sample\.test\.js":2 \[assert\]/);
  assert.doesNotMatch(output, /已放宽/);
  const fresh = { ...spent, reason: '合成：这一次改动' };
  write(exceptions, [spent, fresh]);
  output = check(0);
  assert.match(output, /已放宽 .*\[assert\].*这一次改动/);
  // Unused, it loosens nothing, and it is spent once it reaches the base: failing here would only get in the
  // way of a batch whose later change no longer needs it.
  write(testFile, assertions);
  assert.match(check(0), /提示 "floor-exceptions\.json":1 \[assert\] .*没有用到/);
  write(exceptions, []);
  assert.doesNotMatch(check(0), /已失效/);
});
