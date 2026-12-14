'use strict'; // Published format samples, hand-written or generated, keep the bytes in tests/fixtures/spec-samples.json.
const { suite, assert, expectAll, SAMPLES, jsonAt, fixtureGit, tempDirectory, fs, path } = require('./helpers.cjs');
const { published, publishedAt, digests, explain, RECORD } = require('../tools/spec-samples');
const { compare } = require('../tools/site-snapshot');
const { filesIn } = require('../tools/files-in');

suite.test('every published format sample matches tests/fixtures/spec-samples.json byte for byte', () => {
  const lines = compare(jsonAt(RECORD), { files: digests(published()) });
  assert.deepEqual(lines, [], explain(lines));
});

suite.test('the reader tests read exactly the recorded samples', () => {
  const files = new Map();
  for (const file of filesIn(SAMPLES)) files.set('spec/samples/' + file, fs.readFileSync(path.join(SAMPLES, file)));
  const lines = compare(jsonAt(RECORD), { files: digests(files) });
  assert.deepEqual(lines, [], explain(lines));
});

const generator = version =>
  "'use strict';\n" +
  "const sources = ['spec/sample-source.txt'];\n" +
  `function* samples(read) { yield ['valid/generated.cheer.json', ${JSON.stringify(version)} + read(sources[0])]; }\n` +
  'module.exports = { sources, samples };\n';
const hand = '{ "song": { "title": "合成曲目", "artist": "合成组合" } }\n';

suite.test(
  'hand-written and generated samples are both recorded, and a changed source changes only its own file',
  t => {
    const root = tempDirectory('spec-samples-', t);
    const write = (file, text) => {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    };
    write('spec/samples/valid/hand.cheer.json', hand);
    write('spec/sample-source.txt', 'synthetic\n');
    write('tools/format-samples.js', generator('v1 '));
    const before = digests(published(root));
    assert.deepEqual(Object.keys(before), [
      'spec/samples/valid/generated.cheer.json',
      'spec/samples/valid/hand.cheer.json',
    ]);
    write('spec/sample-source.txt', 'changed\n');
    assert.deepEqual(compare({ files: before }, { files: digests(published(root)) }), [
      '内容变了：spec/samples/valid/generated.cheer.json',
    ]);
    // A sample defined in both places would publish two different files under one name.
    write('spec/samples/valid/generated.cheer.json', hand);
    assert.throws(
      () => published(root),
      /spec\/samples\/valid\/generated\.cheer\.json 既是手写文件，又由 tools\/format-samples\.js 生成/
    );
    // The public library has no sources: every sample there is a plain file.
    fs.rmSync(path.join(root, 'spec/sample-source.txt'));
    assert.deepEqual([...published(root).keys()].sort(), [
      'spec/samples/valid/generated.cheer.json',
      'spec/samples/valid/hand.cheer.json',
    ]);
  }
);

suite.test('--base generates the earlier samples with that commit’s own generator', t => {
  const repo = fixtureGit('Synthetic Tester', 'tester@example.com').init(tempDirectory('spec-samples-git-', t));
  const head = repo.commit('synthetic samples', {
    'spec/samples/valid/hand.cheer.json': hand,
    'spec/sample-source.txt': 'synthetic\n',
    'tools/format-samples.js': generator('v1 '),
    'lib/placeholder.js': "'use strict';\n",
  });
  repo.write('tools/format-samples.js', generator('v2 '));
  const before = publishedAt(head, repo.root);
  assert.equal(before.get('spec/samples/valid/generated.cheer.json').toString(), 'v1 synthetic\n');
  assert.deepEqual(compare({ files: digests(before) }, { files: digests(published(repo.root)) }), [
    '内容变了：spec/samples/valid/generated.cheer.json',
  ]);
  assert.throws(() => publishedAt('no-such-commit', repo.root), /读不到提交 no-such-commit/);
});

suite.test(
  'the failure names each file, how to see what changed, and that updating the record is a reviewed spec/ change',
  () => {
    const text = explain(['内容变了：spec/samples/valid/null-optional.cheer.json']);
    expectAll
      .match(text, /内容变了：spec\/samples\/valid\/null-optional\.cheer\.json/)
      .match(text, /node tools\/spec-samples\.js --base HEAD/);
    assert.match(text, /spec\/ 的改动，须先经维护者批准，再在单独的提交里运行 node tools\/spec-samples\.js --update/);
  }
);
