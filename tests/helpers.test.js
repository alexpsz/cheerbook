'use strict';
// Most tests check through expectAll, checkEach and suite from tests/helpers.cjs. A helper that stops checking
// would let every one of those checks pass silently, so these tests use node:test and node:assert directly.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { inspect } = require('node:util');
const { expectAll, checkEach } = require('./helpers.cjs');

// For each check: arguments that pass, and arguments that must fail (the last pass only for strict comparison).
const checks = {
  ok: { pass: [[true], [1]], fail: [[false], [0], ['']] },
  deepEqual: {
    pass: [[{ a: [1] }, { a: [1] }]],
    fail: [
      [{ a: [1] }, { a: [2] }],
      [{ a: 1 }, { a: '1' }],
    ],
  },
  doesNotMatch: { pass: [['abc', /x/]], fail: [['abc', /b/]] },
  equal: {
    pass: [[1, 1]],
    fail: [
      [1, 2],
      [1, '1'],
    ],
  },
  match: { pass: [['abc', /b/]], fail: [['abc', /x/]] },
  notDeepEqual: {
    pass: [
      [{ a: 1 }, { a: 2 }],
      [{ a: 1 }, { a: '1' }],
    ],
    fail: [[{ a: 1 }, { a: 1 }]],
  },
  notEqual: {
    pass: [
      [1, 2],
      [1, '1'],
    ],
    fail: [[1, 1]],
  },
};

test('expectAll offers exactly the checks listed here', () => {
  assert.deepEqual(
    Object.keys(expectAll).sort(),
    Object.keys(checks).sort(),
    'Each check of expectAll in tests/helpers.cjs needs passing and failing cases in tests/helpers.test.js'
  );
});

test('every check of expectAll throws when it does not hold, with the message given', () => {
  for (const [method, { fail }] of Object.entries(checks)) {
    for (const args of fail) {
      const label = `expectAll.${method}(${args.map(arg => inspect(arg)).join(', ')})`;
      assert.throws(() => expectAll[method](...args), assert.AssertionError, label);
      assert.throws(() => expectAll[method](...args, 'synthetic message'), { message: /^synthetic message/ }, label);
    }
  }
});

test('every chained check returns expectAll when it holds, so the next check in the chain still runs', () => {
  for (const [method, { pass, fail }] of Object.entries(checks)) {
    if (method === 'ok') continue; // ok ends a chain: it is node:assert's own, so a failure shows the original expression.
    for (const args of pass) assert.equal(expectAll[method](...args), expectAll, `expectAll.${method} keeps the chain`);
    assert.throws(
      () => expectAll[method](...pass[0])[method](...fail[0]),
      assert.AssertionError,
      `${method} after ${method}`
    );
    assert.throws(() => expectAll.equal(1, 1)[method](...fail[0]), assert.AssertionError, `${method} after equal`);
  }
  for (const args of checks.ok.pass) expectAll.ok(...args);
  assert.throws(() => expectAll.equal(1, 1).ok(false), assert.AssertionError, 'ok after equal');
});

test('checkEach hands each input to run and its result to check, one example at a time', () => {
  const calls = [];
  function* inputs() {
    for (const n of [1, 2, 3]) {
      calls.push(['next', n]);
      yield n;
    }
  }
  const run = n => {
    calls.push(['run', n]);
    return { doubled: n * 2 };
  };
  checkEach(inputs(), run, (result, input) => calls.push(['check', result, input]));
  assert.deepEqual(calls, [
    ['next', 1],
    ['run', 1],
    ['check', { doubled: 2 }, 1],
    ['next', 2],
    ['run', 2],
    ['check', { doubled: 4 }, 2],
    ['next', 3],
    ['run', 3],
    ['check', { doubled: 6 }, 3],
  ]);
});

test('checkEach stops at the first failing example and names it', () => {
  const checked = [];
  const failing = () =>
    checkEach(
      [10, 20, 30],
      n => n + 1,
      (result, input) => {
        checked.push(input);
        assert.equal(result, 11);
      }
    );
  assert.throws(failing, error => {
    assert.ok(error instanceof assert.AssertionError, 'The original assertion error comes through');
    assert.match(error.message, /^Example 2: /);
    assert.deepEqual([error.actual, error.expected], [21, 11]);
    return true;
  });
  assert.deepEqual(checked, [10, 20], 'The third example is not checked after the second fails');
  const broken = () =>
    checkEach(
      ['a', 'b'],
      input => {
        if (input === 'b') throw new TypeError('synthetic run failure');
        return input;
      },
      () => {}
    );
  assert.throws(broken, { name: 'TypeError', message: 'Example 2: synthetic run failure' });
});

// A synthetic test file run on its own: each named test must end as listed, failures included.
const expected = {
  'test passes': 'ok',
  'test fails': 'not ok',
  'test rejects': 'not ok',
  'from hands the fixture and context to check': 'ok',
  'from fails in check': 'not ok',
  'from fails in check after async setup': 'not ok',
  'from fails in setup': 'not ok',
  'from fails in async setup': 'not ok',
  'rows checks every row': 'ok',
  'rows fails at a later row': 'not ok',
  'rows rejects': 'not ok',
  'rows saw every row': 'ok',
};
const synthetic = helpers => `'use strict';
const { suite } = require(${JSON.stringify(helpers)});
const later = () => new Promise(resolve => setImmediate(resolve));
let rows = 0;
suite
  .test('test passes', () => {})
  .test('test fails', () => {
    throw new Error('synthetic failure');
  })
  .test('test rejects', async () => {
    await later();
    throw new Error('synthetic failure');
  })
  .from(
    'from hands the fixture and context to check',
    t => ({ value: 42, t }),
    (fixture, t) => {
      if (fixture.value !== 42 || fixture.t !== t) throw new Error('wrong fixture or context');
    }
  )
  .from('from fails in check', () => 1, () => {
    throw new Error('synthetic failure');
  })
  .from(
    'from fails in check after async setup',
    async () => {
      await later();
      return 1;
    },
    () => {
      throw new Error('synthetic failure');
    }
  )
  .from('from fails in setup', () => {
    throw new Error('synthetic failure');
  }, () => {})
  .from('from fails in async setup', async () => {
    await later();
    throw new Error('synthetic failure');
  }, () => {})
  .rows('rows checks every row', () => [1, 2, 3], () => {
    rows++;
  })
  .rows('rows fails at a later row', () => [1, 2, 3], row => {
    if (row === 2) throw new Error('synthetic failure');
  })
  .rows('rows rejects', () => [1], async () => {
    await later();
    throw new Error('synthetic failure');
  })
  .test('rows saw every row', () => {
    if (rows !== 3) throw new Error('rows checked: ' + rows);
  });
`;

test('a failure inside suite.test, suite.from or suite.rows fails that test', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-helpers-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'synthetic.test.js');
  fs.writeFileSync(file, synthetic(path.join(__dirname, 'helpers.cjs')));
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // Report as a standalone run, not to this test runner.
  const result = spawnSync(process.execPath, ['--test-reporter=tap', file], { cwd: dir, env, encoding: 'utf8' });
  const output = result.stdout + result.stderr;
  const outcomes = Object.fromEntries(
    Array.from(result.stdout.matchAll(/^(not ok|ok) \d+ - (.+)$/gm), ([, outcome, name]) => [name, outcome])
  );
  assert.deepEqual(outcomes, expected, output);
  assert.equal(result.status, 1, output);
  assert.match(result.stdout, /^\s*# Failed at example 2$/m, 'rows names the failing row');
});
