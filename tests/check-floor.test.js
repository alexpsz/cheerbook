'use strict';
const { suite, assert, expectAll, runTool, tempDirectory, fixtureGit, fs, path } = require('./helpers.cjs');
const testFile = 'tests/nested/sample.test.js',
  assertions = 'assert.ok(first);\nassert.equal(second, true);\n';
const wait = ms => `await page.waitForTimeout(${ms});\n`;
const style = 'tools/style-baseline.json',
  cjk = 'tools/cjk-baseline.json',
  exceptions = 'floor-exceptions.json';
const styleRow = ['duration', 'sample.css', '', '.sample', 'transition', '20ms', 1],
  { env, init } = fixtureGit('Fixture', 'fixture@example.com');
function repository(t, files = {}) {
  const { root, git, write, commit } = init(tempDirectory('floor-fixture-', t));
  commit('fixture', { [testFile]: assertions, [exceptions]: [], ...files });
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  function check(status, changes = {}, base) {
    for (const [file, content] of Object.entries(changes)) write(file, content);
    const result = runTool('check-floor.js', base ? ['--base', base] : [], { cwd: root, env }),
      output = result.stdout + result.stderr;
    assert.equal(result.status, status, output);
    return output;
  }
  return { root, write, git, commit, check };
}
suite.from(
  'a chain keeps each check, including the one after a method call or a quoted example',
  repository,
  ({ check, commit }) => {
    const first = "expectAll.ok(first.match(/x/), '.equal(0, 0)')",
      last = '.equal(second, true)',
      line = first + last + ';\n';
    assert.match(check(0, { [testFile]: line }), /守底线检查通过/);
    assert.match(
      check(0, {
        [testFile]: 'for (const item of rows) assert.ok(item);\nrows.forEach(item => assert.equal(item, true));\n',
      }),
      /守底线检查通过/
    );
    assert.match(check(0, { [testFile]: 'rows.forEach(first => ' + first + '\n  ' + last + ');\n' }), /守底线检查通过/);
    const base = commit('linked checks', { [testFile]: line });
    for (const edited of [first + '; // .equal(second, true)', 'expectAll' + last + ';', first + '; input.match(/x/);'])
      assert.match(check(1, { [testFile]: edited + '\n' }, base), /sample\.test\.js":1 \[assert\]/);
  }
);
suite
  .from('removed assertions and every new skip marker have file and line numbers', repository, ({ check }) => {
    const markers = ['skip', 'todo', 'only'].map(name => 'test.' + name + '("synthetic", fn);');
    markers.push('describe.' + 'only("synthetic", fn);');
    for (const name of ['skip', 'todo']) markers.push('test("synthetic", { ' + name + ': true }, fn);');
    const output = check(1, { [testFile]: 'assert.ok(first);\n' + markers.join('\n') + '\n' });
    assert.ok(output.includes(`"${testFile}":2 [assert]`), output);
    for (const [i] of markers.entries()) assert.ok(output.includes(`"${testFile}":${i + 2} [skip]`), output);
    assert.match(
      check(0, { [testFile]: assertions + '// test.skip("sample");\nconst fixture = "describe.only";\n' }),
      /守底线检查通过/
    );
  })
  .from(
    'forced Git colors still report each removed assertion at its original line',
    repository,
    ({ write, git, check }) => {
      git('config', 'color.ui', 'always');
      write(testFile, '// 合成 🟦\nassert.ok(first);\n');
      const more = ['tests/合成.test.js', 'tests/space in name.cjs'];
      for (const file of more) write(file, '// 合成 🟦\ntest.' + 'todo("future");');
      const output = check(1);
      assert.ok(output.includes(`"${testFile}":2 [assert]`), output);
      for (const file of more) assert.ok(output.includes(`"${file}":2 [skip]`), output);
    }
  )
  .from(
    'unstaged rename, staged rename with an unstaged edit, deletion and untracked tests',
    repository,
    ({ write, check, root, git }) => {
      const renamed = 'tests/移动.test.js';
      fs.renameSync(path.join(root, testFile), path.join(root, renamed));
      check(0);
      git('add', '--', testFile, renamed);
      write(renamed, assertions.replace('assert.ok(first);', ''));
      assert.match(
        check(1),
        /移动\.test\.js":1 \[assert\]/,
        'Git must detect the rename for the original assertion to be checked'
      );
      fs.unlinkSync(path.join(root, renamed));
      assert.match(check(1), /sample\.test\.js":1 \[delete\]/);
      write(testFile, assertions);
      write('tests/new.test.js', 'test.' + 'todo("future");');
      assert.match(check(1), /new\.test\.js":1 \[skip\]/);
    }
  )
  .from(
    'both baseline formats count records, multiplicities and CJK exemptions',
    t => repository(t, { [style]: { entries: [styleRow] }, [cjk]: { counts: { 'sample.js': 2 }, exempt: {} } }),
    ({ check }) => {
      let output = check(1, {
        [style]: { entries: [[...styleRow.slice(0, 6), 2]] },
        [cjk]: { counts: { 'sample.js': 1 }, exempt: { 'another.js': '合成示例' } },
      });
      expectAll
        .match(output, /style-baseline\.json":\d+ \[baseline\]/)
        .match(output, /cjk-baseline\.json":\d+ \[baseline\]/);
      output = check(1, { [style]: { entries: [] }, [cjk]: { counts: { 'a.js': 1, 'b.js': 1 }, exempt: {} } });
      assert.match(output, /cjk-baseline\.json":\d+ \[baseline\]/);
      check(0, { [cjk]: { counts: { 'sample.js': 1 }, exempt: {} } });
    }
  );
suite
  .test('fixed waits are totaled across browser regressions only', t => {
    const first = 'tests/a-browser.cjs',
      second = 'tests/new-browser.cjs',
      { check } = repository(t, { [first]: wait(1000) });
    check(0, { [first]: wait(300), [second]: wait(700), 'tests/manual.cjs': wait(5000) });
    assert.match(check(1, { [second]: wait(700) + wait(1) }), /new-browser\.cjs":1 \[wait\]/);
    assert.match(check(1, { [second]: 'const delay = 7_01;\n' + wait('delay') }), /增加了 701 毫秒/);
    assert.match(check(1, { [second]: wait('computeDelay()') }), /毫秒数无法静态核对/);
  })
  .test('exceptions report additions and removals, require a reason and match file and kind exactly', t => {
    const { check } = repository(t, {
      [exceptions]: [{ file: 'tests/old.test.js', kind: 'delete', reason: '合成替换' }],
    });
    const entry = { file: testFile, kind: 'assert', reason: '合成理由\n::warning::' },
      output = check(0, { [testFile]: 'assert.ok(first);\n', [exceptions]: [entry] });
    expectAll
      .match(output, /floor-exceptions\.json 已变更，本次放宽了 1 处底线/)
      .match(output, /移除 .*old\.test\.js/)
      .match(output, /已放宽 .*\[assert\]/);
    expectAll
      .doesNotMatch(output, /^::/m)
      .match(check(1, { [exceptions]: [{ ...entry, kind: 'skip' }] }), /违规 .*\[assert\]/);
    assert.match(check(1, { [exceptions]: [{ ...entry, file: 'tests/*' }] }), /违规 .*\[assert\]/);
    assert.match(check(1, { [exceptions]: [{ ...entry, reason: '  ' }] }), /非空 reason/);
  })
  .from(
    'default uses the merge base, explicit base uses that commit, missing base exits 2',
    repository,
    ({ commit, git, check }) => {
      commit('fixture delta', { [testFile]: 'assert.ok(first);\n' });
      assert.match(check(1), /断言调用行净减少 1 行/);
      check(0, {}, 'HEAD');
      assert.match(check(2, {}, 'missing'), /无法取得基准提交/);
      git('update-ref', '-d', 'refs/remotes/origin/main');
      assert.match(check(2), /无法取得基准提交/);
    }
  )
  .test('an exception already in the base is spent; a new one left unused is only pointed out', t => {
    const spent = { file: testFile, kind: 'assert', reason: '合成：上一次改动' },
      { check } = repository(t, { [exceptions]: [spent] });
    assert.match(check(0), /已失效 .*sample\.test\.js.*\[assert\]/);
    let output = check(1, { [testFile]: 'assert.ok(first);\n' });
    expectAll.match(output, /违规 .*sample\.test\.js":2 \[assert\]/).doesNotMatch(output, /已放宽/);
    output = check(0, { [exceptions]: [spent, { ...spent, reason: '合成：这一次改动' }] });
    assert.match(output, /已放宽 .*\[assert\].*这一次改动/);
    assert.match(
      check(0, { [testFile]: assertions }),
      /提示 "floor-exceptions\.json":1 \[assert\] .*没有用到/,
      'An unused exemption expires at the base'
    );
    assert.doesNotMatch(check(0, { [exceptions]: [] }), /已失效/);
  });
suite.from(
  'a skip marker already in the base stays known when its test is laid out again, not when it moves or repeats',
  repository,
  ({ check, commit }) => {
    const skipped = "test('the first\\'s', { skip: !ready && 'not ready' }, () => { assert.ok(first); });\n";
    const plain = "test('second', () => { assert.equal(second, true); });\n";
    const base = commit('a skipped test', { [testFile]: skipped + plain });
    const laidOut = [
      'test(',
      '  "the first\'s",',
      "  { skip: !ready && 'not ready' },",
      '  () => {',
      '    assert.ok(first);',
      '  }',
      ');',
      "test('second', () => {",
      '  assert.equal(second, true);',
      '});',
      '',
    ].join('\n');
    assert.match(check(0, { [testFile]: laidOut }, base), /守底线检查通过/);
    const moved =
      "test('the first\\'s', () => { assert.ok(first); });\n" +
      plain.replace("'second', ", "'second', { skip: !ready && 'not ready' }, ");
    assert.match(check(1, { [testFile]: moved }, base), /sample\.test\.js":2 \[skip\]/);
    const repeated = skipped + skipped.replace('first', 'third') + plain; // The same code under another title.
    assert.match(check(1, { [testFile]: repeated }, base), /sample\.test\.js":2 \[skip\]/);
  }
);
