'use strict'; // Verify contributor records, automatic merge and workflow permissions on synthetic repositories.
const {
  suite,
  checkEach,
  test,
  assert,
  expectAll,
  runTool,
  ROOT,
  tempDirectory,
  fixtureGit,
  repoText,
  textAt,
  existsAt,
  fs,
  path,
  spawnSync,
} = require('./helpers.cjs');
const {
  readContributors,
  serializeContributors,
  emptyContributors,
  contributorOf,
  isContributionPath,
  recordChanges,
  dropMissing,
  mergedPullRequest,
  pullRequestForHead,
  autoMergeDecision,
} = require('../lib/contributors');
const FAN = { id: 101, login: 'fan-a' },
  OTHER = { id: 202, login: 'fan-b' },
  MAINTAINER = { id: 1, login: 'synthetic-maintainer' };
const ONE = 'cheers/合成组合/合成曲目/作者甲.cheer.json',
  TWO = 'cheers/合成组合/合成曲目/作者乙.cheer.json',
  MOVED = 'cheers/合成组合/改过的曲名/作者甲.cheer.json';
const MIX = 'mix/artists/合成组合/口号.mix.json',
  SHA_A = 'a'.repeat(40),
  SHA_B = 'b'.repeat(40),
  LINE = String.fromCharCode(10);
const model = (files, recordedThrough) =>
  recordedThrough === undefined
    ? { format: 'cheerbook-contributors', version: 1, files }
    : { format: 'cheerbook-contributors', version: 1, recordedThrough, files };
// Contributor records.
suite
  .test(
    'an absent contributors.json is an empty model; the text has a fixed key order, sorted files, 2-space JSON and a final newline',
    () => {
      expectAll.deepEqual(readContributors(null), model({})).deepEqual(readContributors(undefined), model({}));
      assert.equal(
        serializeContributors(emptyContributors()),
        '{\n  "format": "cheerbook-contributors",\n  "version": 1,\n  "files": {}\n}\n'
      );
      const text = JSON.stringify({
        files: { [MIX]: FAN, [ONE]: { login: FAN.login, id: FAN.id }, [TWO]: OTHER },
        recordedThrough: SHA_A,
        version: 1,
        format: 'cheerbook-contributors',
      });
      const out = serializeContributors(readContributors(text));
      const sorted = {
        format: 'cheerbook-contributors',
        version: 1,
        recordedThrough: SHA_A,
        files: { [TWO]: OTHER, [ONE]: FAN, [MIX]: FAN },
      };
      expectAll
        .equal(out, JSON.stringify(sorted, null, 2) + '\n')
        .equal(serializeContributors(readContributors(out)), out);
      expectAll
        .deepEqual(contributorOf(readContributors(out), ONE), FAN)
        .equal(contributorOf(readContributors(out), 'cheers/x/y/z.cheer.json'), null);
      assert.equal(contributorOf(readContributors(out), 'constructor'), null);
    }
  )
  .test('a damaged contributors.json is refused with a clear error instead of being read as "nobody"', () => {
    const record = (files, extra = {}) =>
      JSON.stringify({ format: 'cheerbook-contributors', version: 1, files, ...extra });
    const author = (id, login = 'fan-a') => record({ [ONE]: { id, login } });
    for (const text of [
      '',
      'not json',
      '[]',
      'null',
      record({}, { format: 'cheerbook-index' }),
      record({}, { version: 2 }),
      record({}, { note: 'x' }),
      ...['abc123', 'HEAD', null].map(recordedThrough => record({}, { recordedThrough })),
      record([]),
      record(undefined),
      ...['README.md', 'cheers/../lib/x.cheer.json', 'cheers/a/b/c.json', 'mix/proposals/x.mix.json'].map(path =>
        record({ [path]: FAN })
      ),
      '{"format": "cheerbook-contributors", "version": 1, "files": {"__proto__": {"id": 101, "login": "fan-a"}}}',
      ...[0, '101', 1.5].map(id => author(id)),
      author(101, 'has space'),
      author(101, ''),
      record({ [ONE]: { id: 101 } }),
      record({ [ONE]: { id: 101, login: 'fan-a', email: 'fan@example.com' } }),
      record({ [ONE]: [101, 'fan-a'] }),
    ])
      assert.throws(
        () => readContributors(text),
        error => error.code === 'invalidContributors' && /^contributors\.json /.test(error.message),
        text
      );
    assert.throws(
      () => readContributors(Buffer.from('{}')),
      error => error.code === 'invalidContributors'
    );
    assert.throws(
      () => serializeContributors(model({ [ONE]: { id: -1, login: 'x' } })),
      error => error.code === 'invalidContributors'
    );
    // GitHub app accounts end in [bot].
    assert.equal(
      readContributors(record({ [ONE]: { id: 41898282, login: 'github-actions[bot]' } })).files[ONE].login,
      'github-actions[bot]'
    );
  })
  .test('only .cheer.json files under cheers/ and .mix.json files under mix/artists/ are contributions', () => {
    for (const file of [ONE, MIX, MOVED, 'cheers/a/b/c.cheer.json', 'mix/artists/a.mix.json'])
      assert.ok(isContributionPath(file), file);
    for (const file of [
      'cheers/README.md',
      'cheers/.cheer.json',
      'mix/artists/a.cheer.json',
      'mix/proposals/a.mix.json',
      'mix/a.mix.json',
      'spec/mix-library.json',
      'contributors.json',
      'index.json',
      'cheers//a.cheer.json',
      'cheers/../lib/x.cheer.json',
      'cheers/./a.cheer.json',
      './cheers/a.cheer.json',
      '/cheers/a.cheer.json',
      'Cheers/a.cheer.json',
      'cheers/a\\b.cheer.json',
      `cheers/a${LINE}b.cheer.json`,
      '.github/workflows/check.yml',
      null,
      42,
      undefined,
    ])
      assert.equal(isContributionPath(file), false, String(file));
  });
// Attribution after merging.
suite
  .from(
    'a merged commit credits each new contribution file to its contributor, unless it is already recorded',
    () => model({ [TWO]: OTHER }, SHA_A),
    start => {
      const { model: next, actions } = recordChanges(
        start,
        [
          ...[ONE, MIX, TWO, 'README.md', 'mix/proposals/口号.mix.json', 'cheers/README.md'].map(path => ({
            status: 'added',
            path,
          })),
          ...[TWO, 'cheers/x/y/unrecorded.cheer.json'].map(path => ({ status: 'modified', path })),
        ],
        FAN
      );
      expectAll
        .deepEqual(next, model({ [TWO]: OTHER, [ONE]: FAN, [MIX]: FAN }, SHA_A))
        .deepEqual(Object.keys(next.files), [TWO, ONE, MIX]);
      assert.deepEqual(
        actions.map(found => [found.action, found.path, found.id]),
        [
          ['add', ONE, 101],
          ['add', MIX, 101],
        ]
      );
      assert.deepEqual(start, model({ [TWO]: OTHER }, SHA_A), 'the input is not changed');
    }
  )
  .from(
    'a removal drops the record, a rename moves it, and a rename never creates one',
    () => model({ [ONE]: FAN, [TWO]: OTHER, [MIX]: FAN }),
    start => {
      const { model: next, actions } = recordChanges(
        start,
        [
          { status: 'renamed', previousPath: ONE, path: MOVED },
          { status: 'removed', path: TWO },
          { status: 'renamed', previousPath: MIX, path: 'mix/proposals/口号.mix.json' },
          { status: 'renamed', previousPath: 'cheers/x/y/unrecorded.cheer.json', path: 'cheers/x/y/z.cheer.json' },
          { status: 'removed', path: 'cheers/x/y/never.cheer.json' },
        ],
        MAINTAINER
      );
      assert.deepEqual(
        next,
        model({ [MOVED]: FAN }),
        'the renamed file stays with its contributor, not whoever renamed it'
      );
      assert.deepEqual(
        actions.map(found => [found.action, found.path, found.from]),
        [
          ['move', MOVED, ONE],
          ['remove', TWO, undefined],
          ['remove', MIX, undefined],
        ]
      );
    }
  )
  .test('unknown change types are refused, and an account is needed only to credit a file', () => {
    assert.throws(() => recordChanges(model({}), [{ status: 'copied', path: ONE }], FAN), /未知的修改类型/);
    assert.deepEqual(recordChanges(model({ [ONE]: FAN }), [{ status: 'removed', path: ONE }], null).model, model({}));
    assert.deepEqual(recordChanges(model({}), [{ status: 'added', path: 'README.md' }], null).model, model({}));
    [null, { id: '101', login: 'fan-a' }, { id: 101 }, { id: 101, login: 'a b' }].forEach(user =>
      assert.throws(() => recordChanges(model({}), [{ status: 'added', path: ONE }], user), /无法记录/)
    );
    assert.throws(
      () => recordChanges({ format: 'x' }, [], FAN),
      error => error.code === 'invalidContributors'
    );
    const { model: kept, actions } = dropMissing(model({ [ONE]: FAN, [TWO]: OTHER }, SHA_B), file => file === ONE);
    expectAll.deepEqual(kept, model({ [ONE]: FAN }, SHA_B)).deepEqual(
      actions.map(found => found.path),
      [TWO]
    );
  });
const merged = (number, sha, user, ref = 'main', owner = user && user.id) => ({
  number,
  state: 'closed',
  merged_at: '2026-10-26T00:00:00Z',
  merge_commit_sha: sha,
  base: { ref },
  head: { repo: { owner: { id: owner } } },
  user,
});
suite
  .test(
    'a commit is credited to the pull request whose merge commit it is, and to nobody when that is uncertain',
    () => {
      const open = {
        number: 9,
        state: 'open',
        merged_at: null,
        merge_commit_sha: null,
        base: { ref: 'main' },
        user: OTHER,
      };
      assert.deepEqual(mergedPullRequest(SHA_A, [open, merged(1, SHA_A, FAN)], 'main'), { number: 1, user: FAN });
      assert.deepEqual(mergedPullRequest(SHA_A, [merged(1, SHA_A, FAN), merged(2, SHA_B, OTHER)], 'main'), {
        number: 1,
        user: FAN,
      });
      assert.equal(
        mergedPullRequest(SHA_A, [merged(2, SHA_B, OTHER)], 'main'),
        null,
        'No matching merge commit means no PR attribution'
      );
      expectAll
        .equal(mergedPullRequest(SHA_A, [merged(1, SHA_A, FAN), merged(2, SHA_A, OTHER)], 'main'), null)
        .equal(mergedPullRequest(SHA_A, [], 'main'), null);
      expectAll
        .equal(mergedPullRequest(SHA_A, [open], 'main'), null)
        .equal(mergedPullRequest(SHA_A, [merged(1, SHA_A, FAN, 'other')], 'main'), null);
      assert.equal(mergedPullRequest(SHA_A, [merged(1, SHA_A, { id: '101', login: 'fan-a' })], 'main'), null);
      assert.equal(mergedPullRequest(SHA_A, { message: 'Not Found' }, 'main'), null);
      assert.equal(mergedPullRequest(SHA_A, [merged(1, SHA_A, OTHER, 'main', MAINTAINER.id)], 'main'), null); // Others can submit a public branch too.
      assert.equal(mergedPullRequest(SHA_A, [{ ...merged(1, SHA_A, FAN), head: { repo: null } }], 'main'), null);
    }
  )
  .test(
    'the pull request to merge is the single open one into the default branch from the checked repository, branch and commit',
    () => {
      const pull = (number, sha, { ref = 'main', state = 'open', repo = 7, branch = 'patch-1' } = {}) => ({
        number,
        state,
        head: { sha, ref: branch, repo: repo === null ? null : { id: repo } },
        base: { ref },
      });
      const run = { head_sha: SHA_A, head_branch: 'patch-1', head_repository: { id: 7 } };
      assert.equal(
        pullRequestForHead([pull(5, SHA_A), pull(6, SHA_B), pull(7, SHA_A, { ref: 'other' })], SHA_A, 'main').number,
        5
      );
      assert.equal(pullRequestForHead([pull(5, SHA_A), pull(8, SHA_A, { repo: 8 })], SHA_A, 'main', run).number, 5);
      assert.equal(
        pullRequestForHead([pull(5, SHA_A), pull(8, SHA_A, { branch: 'other' })], SHA_A, 'main', run).number,
        5
      );
      assert.equal(pullRequestForHead([pull(5, SHA_A, { repo: 8 })], SHA_A, 'main', run).number, null);
      assert.equal(pullRequestForHead([pull(5, SHA_A, { repo: null })], SHA_A, 'main', run).number, null);
      expectAll
        .equal(pullRequestForHead([pull(5, SHA_A)], SHA_A, 'main', null).number, null)
        .equal(pullRequestForHead([pull(6, SHA_B)], SHA_A, 'main').number, null);
      assert.equal(pullRequestForHead([pull(5, SHA_A, { state: 'closed' })], SHA_A, 'main').number, null);
      assert.equal(pullRequestForHead([pull(5, SHA_A), pull(8, SHA_A)], SHA_A, 'main').number, null);
      assert.equal(pullRequestForHead([pull(5, 'A'.repeat(40))], 'A'.repeat(40), 'main').number, null);
      expectAll
        .equal(pullRequestForHead([pull('5', SHA_A)], SHA_A, 'main').number, null)
        .equal(pullRequestForHead(null, SHA_A, 'main').number, null);
    }
  );
// Automatic merge eligibility.
const decide = (files, overrides = {}) =>
  autoMergeDecision({
    changedFiles: files.length,
    files,
    draft: false,
    headSha: SHA_A,
    checkedSha: SHA_A,
    baseSha: SHA_B,
    expectedBase: SHA_B,
    ...overrides,
  });
const added = filename => ({ status: 'added', filename });
suite.rows(
  'all-new timelines and artist MIX qualify regardless of the human or app opening the PR',
  () => [[added(ONE)], [added(MIX)], [added(ONE), added(MIX)]],
  files => assert.equal(decide(files).merge, true)
);
suite
  .rows(
    'edits, moves, removals, common MIX and mixed changes always require manual review',
    () => [
      ...['modified', 'renamed', 'removed', 'changed', 'copied', 'unchanged'].map(status => ({
        status,
        filename: ONE,
      })),
      { ...added(MOVED), previous_filename: ONE },
      added('mix/proposals/口号.mix.json'),
      added('spec/mix-library.json'),
      added('index.json'),
      added('.github/workflows/check.yml'),
      added('cheers/不分目录.cheer.json'),
      added('mix/artists/../口号.mix.json'),
    ],
    change => {
      expectAll.equal(decide([change]).merge, false).equal(decide([added(TWO), change]).merge, false);
    }
  )
  .test('only a current, complete, unambiguous and non-draft change set qualifies', () => {
    [
      { draft: true },
      { draft: undefined },
      { baseSha: undefined },
      { expectedBase: SHA_A },
      { headSha: SHA_B },
      { changedFiles: 301 },
      { files: undefined },
    ].forEach(overrides => assert.equal(decide([added(ONE)], overrides).merge, false));
    expectAll
      .equal(decide([]).merge, false)
      .equal(decide([added(ONE), added(ONE)]).merge, false)
      .equal(autoMergeDecision().merge, false);
  });
// tools/record-contributors.js on throw-away repositories
const hasGit = spawnSync('git', ['--version']).status === 0,
  { env, init } = fixtureGit('合成维护者', 'maintainer@example.com');
function repository(initialFiles = {}, message = 'start') {
  const repo = init(tempDirectory('cheerbook-contributors-')),
    c0 = repo.commit(message, { 'README.md': '# 合成\n', ...initialFiles });
  return { ...repo, c0 };
}
function firstSubmission(credited = false) {
  const repo = repository(),
    c1 = repo.commit('pull request 1', { [ONE]: content('one') });
  if (credited) writeRecords(repo.root, model({ [ONE]: FAN }, c1));
  return { ...repo, c1 };
}
/** The feature becomes main by fast-forward, so main's original work is on the second parent. */ function fastForward(
  git,
  branch
) {
  git('merge', '-q', '--no-ff', '-m', 'merge main', 'main');
  const mergedHead = git('rev-parse', 'HEAD');
  git('checkout', '-q', 'main');
  git('merge', '-q', '--ff-only', branch);
  return mergedHead;
}
function mergedSubmission(recorded) {
  const { root, git, commit, c0 } = repository(),
    main = commit('pull request 1', { [TWO]: content('two') });
  if (recorded) writeRecords(root, model({ [TWO]: OTHER }, main));
  git('checkout', '-q', '-b', 'feature', c0);
  return { root, c0, main, f1: commit('feature', { [ONE]: content('one') }), fm: fastForward(git, 'feature') };
}
const record = (root, ...args) => runTool('record-contributors.js', ['--root', root, ...args], { env });
const readRecords = root => readContributors(textAt(root, 'contributors.json'));
const writeRecords = (root, value) =>
  fs.writeFileSync(path.join(root, 'contributors.json'), serializeContributors(value));
const pullsFor = entries => {
  const dir = tempDirectory('cheerbook-pulls-');
  for (const [sha, pulls] of Object.entries(entries))
    fs.writeFileSync(path.join(dir, sha + '.json'), JSON.stringify(pulls));
  return dir;
};
const actor = ['--actor', MAINTAINER.login, '--actor-id', String(MAINTAINER.id)];
const content = name => JSON.stringify({ synthetic: name, events: [name, name + name, name + name + name] }) + '\n';
test(
  'the record tool credits new files to their pull request authors, follows renames and removals, and remembers where it stopped',
  { skip: !hasGit && 'git is not installed' },
  () => {
    const { root, git, commit, c0, c1 } = firstSubmission(),
      c2 = commit('direct push', { [MIX]: content('mix'), 'docs/notes.md': 'notes\n' });
    fs.mkdirSync(path.dirname(path.join(root, MOVED)), { recursive: true });
    git('mv', '--', ONE, MOVED);
    const c3 = commit('rename'),
      c4 = commit('pull request 3', { [TWO]: content('two') }, [MIX]);
    const list = record(root, '--before', c0, '--after', c4, '--list');
    assert.equal(list.status, 0, list.stderr);
    assert.deepEqual(
      list.stdout.trim().split('\n'),
      [c1, c2, c4],
      'only commits that add contribution files need an account'
    );
    const pulls = pullsFor({
      [c1]: [merged(1, c1, FAN), { number: 9, state: 'open', merged_at: null, base: { ref: 'main' }, user: OTHER }],
      [c2]: [],
      [c4]: [merged(3, c4, OTHER)],
    });
    const missing = record(root, '--before', c0, '--after', c4, '--pulls', pullsFor({}), ...actor);
    expectAll
      .equal(missing.status, 1, 'Missing attribution must stop the run before any write')
      .match(missing.stderr, /缺少提交/);
    const noActor = record(root, '--before', c0, '--after', c4, '--pulls', pulls);
    expectAll
      .equal(noActor.status, 1)
      .match(noActor.stderr, /--actor/)
      .equal(existsAt(root, 'contributors.json'), false);

    const run = record(root, '--before', c0, '--after', c4, '--pulls', pulls, ...actor);
    expectAll.equal(run.status, 0, run.stderr).deepEqual(readRecords(root), model({ [MOVED]: FAN, [TWO]: OTHER }, c4));
    expectAll
      .match(run.stdout, /Pull Request #1/)
      .match(run.stdout, /直接推送/)
      .match(run.stdout, /改名/);
    const text = textAt(root, 'contributors.json');
    for (const args of [['--before', c0], [], ['--before', '0'.repeat(40)], ['--before', c3]]) {
      // Records take precedence over --before.
      const again = record(root, ...args, '--after', c4, '--pulls', pulls, ...actor);
      expectAll
        .equal(again.status, 0, again.stderr)
        .match(again.stdout, /没有变化/)
        .equal(textAt(root, 'contributors.json'), text);
    }
    const pending = record(root, '--pending');
    expectAll.equal(pending.status, 0, pending.stderr).equal(pending.stdout, '[]\n');
  }
);
test(
  'a run that failed or was cancelled is caught up by the next, so an old record never stays on a new file',
  { skip: !hasGit && 'git is not installed' },
  () => {
    const { root, commit } = firstSubmission(true);
    const c2 = commit('pull request 2', {}, [ONE]),
      c3 = commit('pull request 3', { [ONE]: content('another one') }); // Another user reuses FAN's path.
    const c4 = commit('direct push', { [MIX]: content('mix') }),
      c5 = commit('docs', { 'docs/notes.md': 'notes\n' }); // Pusher unknown for direct push.
    assert.equal(c2.length, 40);

    const pending = record(root, '--after', c5, '--pending');
    assert.equal(pending.status, 0, pending.stderr);
    assert.deepEqual(
      JSON.parse(pending.stdout),
      [ONE, MIX].sort(),
      'until the records catch up, the automatic merge leaves these files alone'
    );
    assert.deepEqual(record(root, '--before', c4, '--after', c5, '--list').stdout.trim().split('\n'), [c3, c4]);
    const run = record(
      root,
      '--before',
      c4,
      '--after',
      c5,
      '--pulls',
      pullsFor({ [c3]: [merged(3, c3, OTHER)], [c4]: [] }),
      ...actor
    );
    expectAll.equal(run.status, 0, run.stderr).deepEqual(readRecords(root), model({ [ONE]: OTHER }, c5));
    assert.match(
      run.stderr,
      /没有记录 "mix\/artists\/合成组合\/口号\.mix\.json" 的投稿者/,
      'not credited to whoever pushed now'
    );
    assert.equal(record(root, '--after', c5, '--pending').stdout, '[]\n');
  }
);
test(
  'quiet runs leave contributors.json alone; edits made on main do not hold up the automatic merge',
  { skip: !hasGit && 'git is not installed' },
  () => {
    const { root, commit } = firstSubmission(true),
      text = textAt(root, 'contributors.json');
    const c2 = commit('auto-merged edit', { [ONE]: content('one, improved') });
    const c3 = commit('docs', { 'docs/notes.md': 'notes\n' }),
      run = record(root, '--before', c2, '--after', c3, ...actor);
    expectAll.equal(run.status, 0, run.stderr).match(run.stdout, /没有变化/);
    expectAll
      .equal(textAt(root, 'contributors.json'), text)
      .equal(record(root, '--after', c3, '--pending').stdout, '[]\n');
    writeRecords(root, model({ [ONE]: FAN }, 'f'.repeat(40)));
    assert.equal(
      record(root, '--after', c3, '--pending').stdout,
      'null\n',
      'A missing or rewritten cursor leaves the start of history unknown'
    );
    fs.rmSync(path.join(root, 'contributors.json'));
    assert.equal(record(root, '--after', c3, '--pending').stdout, 'null\n');
  }
);
test(
  "a file moved and changed in one commit is credited to that commit's contributor",
  { skip: !hasGit && 'git is not installed' },
  () => {
    const { root, commit, c1 } = firstSubmission(true);
    const c2 = commit('pull request 2', { [TWO]: content('one').replace('"one"', '"two"') }, [ONE]); // OTHER replaces FAN's file in a reviewed PR.
    const run = record(
      root,
      '--before',
      c1,
      '--after',
      c2,
      '--pulls',
      pullsFor({ [c2]: [merged(2, c2, OTHER)] }),
      ...actor
    );
    expectAll.equal(run.status, 0, run.stderr).deepEqual(readRecords(root), model({ [TWO]: OTHER }, c2));
  }
);
test(
  'when main is fast-forwarded to a branch that merged main, nobody is credited for files from the side line',
  { skip: !hasGit && 'git is not installed' },
  () => {
    const { root, main: m1, f1, fm } = mergedSubmission(true);
    writeRecords(root, model({ [TWO]: OTHER }, m1));
    const list = record(root, '--before', m1, '--after', fm, '--list');
    expectAll.equal(list.status, 0, list.stderr).equal(list.stdout, '', 'no commit is looked up');
    assert.equal(record(root, '--after', fm, '--pending').stdout, 'null\n');
    const run = record(
      root,
      '--before',
      m1,
      '--after',
      fm,
      '--pulls',
      pullsFor({ [f1]: [merged(4, f1, FAN)], [fm]: [merged(4, fm, FAN)] }),
      ...actor
    );
    expectAll.equal(run.status, 0, run.stderr).match(run.stderr, /不是一条首父提交链/);
    assert.deepEqual(
      readRecords(root),
      model({ [TWO]: OTHER }, fm),
      'the file on main keeps its contributor; the new file has none'
    );
  }
);
test(
  'a merge commit never credits the files it brings in, even when the line of first parents looks unbroken',
  { skip: !hasGit && 'git is not installed' },
  () => {
    const { root, c0, main: mm, f1, fm } = mergedSubmission(false),
      pulls = pullsFor({ [f1]: [], [fm]: [merged(5, fm, FAN)], [mm]: [merged(1, mm, OTHER)] });
    writeRecords(root, model({}, c0)); // The push run: main stood at mm, which is not on the line, so nothing is credited.
    const pushRun = record(root, '--before', mm, '--after', fm, '--pulls', pulls, ...actor);
    expectAll.equal(pushRun.status, 0, pushRun.stderr).deepEqual(readRecords(root), model({}, fm));
    writeRecords(root, model({}, c0)); // A manual run cannot infer either a merge author or the pusher of the earlier standalone commit.
    assert.deepEqual(
      record(root, '--after', fm, '--list').stdout.trim().split('\n'),
      [f1],
      'merge commits are not looked up'
    );
    const manualRun = record(root, '--after', fm, '--pulls', pulls, ...actor);
    assert.equal(manualRun.status, 0, manualRun.stderr);
    expectAll
      .deepEqual(readRecords(root), model({}, fm), "OTHER's file is never credited to FAN")
      .match(manualRun.stderr, /合并提交/);
    writeRecords(root, model({}, c0)); // "更新记录" calls it exactly like this: no --before and nobody to credit a push to.
    const workflowRun = record(root, '--after', fm, '--pulls', pulls, '--branch', 'main');
    assert.equal(workflowRun.status, 0, workflowRun.stderr);
    expectAll.deepEqual(readRecords(root), model({}, fm)).match(workflowRun.stderr, /等这次记录合并到 main 之后/);
    writeRecords(root, model({}, 'f'.repeat(40)));
    const lost = record(root, '--after', fm, '--pulls', pulls, '--branch', 'main');
    expectAll
      .equal(lost.status, 1, 'Stop manual catch-up if its cursor is unreachable to avoid skipping history')
      .match(lost.stderr, /recordedThrough 不在/);
    expectAll
      .deepEqual(readRecords(root), model({}, 'f'.repeat(40)), 'nothing is written')
      .equal(record(root, '--after', fm, '--pending').stdout.trim(), 'null');
  }
);
test(
  'when the line is broken, a file deleted and added again in between loses its old record',
  { skip: !hasGit && 'git is not installed' },
  () => {
    const { root, git, commit, c0 } = repository({ [ONE]: content('one') });
    git('checkout', '-q', '-b', 'side', c0); // Replacing the file on a side branch can change its owner without changing its path.
    commit('remove', {}, [ONE]);
    commit('add again', { [ONE]: content('someone else') });
    git('checkout', '-q', 'main');
    const m1 = commit('docs', { 'docs/notes.md': 'notes\n' });
    git('checkout', '-q', 'side');
    const sm = fastForward(git, 'side');
    writeRecords(root, model({ [ONE]: FAN }, c0));
    const run = record(root, '--before', m1, '--after', sm, '--pulls', pullsFor({}), ...actor);
    expectAll
      .equal(run.status, 0, run.stderr)
      .deepEqual(readRecords(root), model({}, sm))
      .match(run.stdout, /被删除过/);
  }
);

test(
  'the record tool creates contributors.json when missing, keeps --list output clean and refuses a damaged file',
  { skip: !hasGit && 'git is not installed' },
  () => {
    const { root, c0, c1 } = firstSubmission();
    const list = record(root, '--before', 'e'.repeat(40), '--after', c1, '--list'); // Keep stdout for commit IDs even if --before is missing.
    expectAll
      .equal(list.status, 0, list.stderr)
      .equal(list.stdout, c1 + '\n')
      .match(list.stderr, /找不到提交/);
    const run = record(root, '--after', c0);
    expectAll.equal(run.status, 0, run.stderr).deepEqual(readRecords(root), model({}, c0));
    writeRecords(root, model({ [ONE]: FAN }, c1)); // A file the tools removed from the working tree (not yet committed) loses its record.
    fs.rmSync(path.join(root, ONE));
    const removed = record(root, '--after', c1);
    expectAll
      .equal(removed.status, 0, removed.stderr)
      .deepEqual(readRecords(root), model({}, c1))
      .match(removed.stdout, /文件已不在仓库中/);
    fs.writeFileSync(path.join(root, 'contributors.json'), '{"format": "cheerbook-contributors"}');
    const damaged = record(root, '--after', c0);
    expectAll.equal(damaged.status, 1).match(damaged.stderr, /contributors\.json/);
    const unknown = record(root, '--after', 'f'.repeat(40));
    expectAll.equal(unknown.status, 1).match(unknown.stderr, /找不到提交/);
  }
);
// Workflow checks.
const workflow = name => repoText('.github', 'workflows', name),
  indentOf = line => line.length - line.trimStart().length;
/** The steps of a workflow's job: `{ name, shell, run, text }`, with `run` unindented. */ function stepsOf(text) {
  const lines = text.split('\n'),
    start = lines.findIndex(line => line === '    steps:');
  assert.ok(start > 0, 'the job has steps');
  const steps = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() !== '' && indentOf(line) <= 4) break;
    if (indentOf(line) === 6 && line.trimStart().startsWith('- '))
      steps.push([' '.repeat(8) + line.trimStart().slice(2)]);
    else steps.at(-1).push(line);
  }
  return steps.map(own => {
    const value = key => {
      const found = own.find(line => line.startsWith(' '.repeat(8) + key + ':'));
      return found === undefined ? undefined : found.slice(found.indexOf(':') + 1).trim();
    };
    let run = value('run');
    if (run === '|') {
      const at = own.findIndex(line => line.startsWith(' '.repeat(8) + 'run:')),
        block = [];
      for (const line of own.slice(at + 1)) {
        if (line.trim() !== '' && indentOf(line) <= 8) break;
        block.push(line.slice(10));
      }
      while (block.length && block.at(-1) === '') block.pop();
      run = block.join('\n') + '\n';
    }
    return { name: value('name'), shell: value('shell'), run, text: own.join('\n') };
  });
}
const pins = text => [...text.matchAll(/^\s*(?:- )?uses: (\S+)/gm)].map(found => found[1]);
const expressions = text => [...text.matchAll(/\$\{\{\s*(.*?)\s*\}\}/g)].map(found => found[1]);
const jobPermissions = text =>
  /^ {4}permissions:\n((?: {6}\S.*\n)+)/m
    .exec(text)[1]
    .trim()
    .split('\n')
    .map(line => line.trim())
    .sort();
suite
  .from(
    '"检查" is the workflow that auto-merge waits for',
    () => workflow('check.yml'),
    check => {
      expectAll.match(check, /^name: 检查$/m).match(check, /working-directory: base\n        run: node --test/);
      expectAll
        .match(check, /npm ci --prefix base\/worker --ignore-scripts/)
        .doesNotMatch(check, /working-directory: target|npm ci --prefix target/);
      // The layout of the pull request's code is checked by the base branch's tool, rules and pinned prettier.
      expectAll
        .match(check, /run: npm ci --prefix base --ignore-scripts --no-audit --no-fund\n/)
        .match(check, /run: node base\/tools\/check-format\.js --root target\n/);
    }
  )
  .from(
    'auto-merge runs only after "检查" passes on a pull request and never runs the pull request\'s code',
    () => workflow('auto-merge.yml'),
    text => {
      const triggers = text.slice(text.indexOf('\non:\n'), text.indexOf('\npermissions:'));
      expectAll
        .equal(triggers, '\non:\n  workflow_run:\n    workflows: [检查]\n    types: [completed]\n')
        .doesNotMatch(text, /pull_request_target/);
      expectAll
        .match(text, /^permissions: \{\}$/m)
        .deepEqual(jobPermissions(text), ['contents: write', 'pull-requests: write', 'statuses: read']);
      assert.doesNotMatch(
        text,
        /dispatches|git push|git commit/,
        'Merging must be the last write because the website builds its own index'
      );
      for (const condition of [
        "github.event.workflow_run.conclusion == 'success'",
        "github.event.workflow_run.event == 'pull_request'",
        "github.event.workflow_run.path == '.github/workflows/check.yml'",
      ])
        assert.ok(text.includes(condition), condition);
      assert.deepEqual(
        [...new Set(expressions(text))].sort(),
        [
          'github.event.repository.default_branch',
          'github.event.workflow_run.head_sha',
          'github.token',
          'steps.find.outputs.number',
        ],
        'Only the checked commit, default branch, token and step output are trusted for interpolation'
      );
      assert.doesNotMatch(text, /head_branch|head_repository|head_commit|display_title|\.title\b|\.body\b|head\.ref/);
      const steps = stepsOf(text),
        checkout = steps.find(step => step.text.includes('actions/checkout@'));
      expectAll
        .match(checkout.text, /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/)
        .match(checkout.text, /fetch-depth: 0/);
      assert.match(checkout.text, /persist-credentials: false/);
      for (const step of steps.filter(step => step.run !== undefined)) {
        assert.doesNotMatch(step.run, /\$\{\{/, step.name);
        const token = /GH_TOKEN|github\.token|secrets\./.test(step.text);
        if (token) assert.doesNotMatch(step.run, /\bnode\b|require\(/, step.name); // Only API calls may see the token.
        if (step.shell === 'node {0}' || /\bnode\b/.test(step.run)) assert.equal(token, false, step.name);
      }
      assert.ok(
        steps.some(
          step =>
            step.run && step.run.includes('node tools/check-merge-tree.js') && step.run.includes('node tools/check.js')
        )
      );
      const merge = steps.find(step => step.run && step.run.includes('gh api --method PUT'));
      assert.match(
        merge.run,
        /--method PUT "repos\/\$GITHUB_REPOSITORY\/pulls\/\$NUMBER\/merge" -f merge_method=squash -f sha="\$CHECKED_SHA"/
      );
      expectAll.match(merge.run, /cheerbook\/review-policy/).match(merge.run, /for attempt in \{1\.\.24\}/);
      assert.match(merge.text, /if: steps\.decide\.outputs\.merge == 'true'/);
      const files = steps.find(step => step.run && step.run.includes('/compare/'));
      assert.match(
        files.run,
        /compare\/\$BASE\.\.\.\$CHECKED_SHA/,
        'the files are listed for exactly the checked commit'
      );
    }
  )
  .from(
    'both workflows pin their actions to the commits check.yml uses and keep no token in the checkout',
    () => new Set(pins(workflow('check.yml'))),
    allowed => {
      for (const name of ['auto-merge.yml', 'records.yml']) {
        const text = workflow(name);
        assert.ok(pins(text).length >= 2, name);
        for (const use of pins(text))
          expectAll.match(use, /@[0-9a-f]{40}$/, `${name}: ${use}`).ok(allowed.has(use), `${name}: ${use}`);
        for (const step of stepsOf(text).filter(step => step.text.includes('actions/checkout@')))
          assert.match(step.text, /persist-credentials: false/, name);
        assert.doesNotMatch(text, /pull_request_target/, name);
      }
    }
  )
  .test(
    'the records workflow runs only by hand and pushes its result to a records/ branch, never to main, with the token only where needed',
    () => {
      const text = workflow('records.yml'),
        triggers = text.slice(text.indexOf('\non:\n'), text.indexOf('\npermissions:'));
      assert.equal(triggers, '\non:\n  workflow_dispatch:\n', 'Only the maintainer can start the workflow manually');
      expectAll
        .match(text, /^permissions: \{\}$/m)
        .deepEqual(jobPermissions(text), ['contents: write', 'pull-requests: read']);
      expectAll
        .match(text, /^ {4}if: github\.ref == 'refs\/heads\/main'$/m)
        .deepEqual([...new Set(expressions(text))].sort(), ['secrets.GITHUB_TOKEN']);
      const steps = stepsOf(text);
      assert.match(steps.find(step => step.text.includes('actions/checkout@')).text, /fetch-depth: 0/);
      // The exception for accepting proposals depends on both: every path listed, and the files to look at.
      assert.match(
        workflow('check.yml'),
        /diff -z --no-renames --name-only HEAD\^1 HEAD \| node base\/tools\/scope\.js --root target\n/
      );
      const order = ['--list', 'tools/accept-mix-proposals.js', '--pulls', 'git push'].map(marker =>
        steps.findIndex(step => step.run && step.run.includes(marker))
      );
      assert.ok(order.every(at => at >= 0) && order.every((at, i) => i === 0 || at > order[i - 1]), `order ${order}`);
      const withToken = steps.filter(step => /GH_TOKEN|PUSH_TOKEN|secrets\./.test(step.text)).map(step => step.name);
      assert.deepEqual(withToken, ['查询这些提交来自哪个 Pull Request', '推送到记录分支']);
      for (const step of steps.filter(step => step.run !== undefined)) {
        assert.doesNotMatch(step.run, /\$\{\{/, step.name);
        if (withToken.includes(step.name)) assert.doesNotMatch(step.run, /\bnode\b/, step.name);
      }
      assert.match(
        steps.find(step => step.name === '查询这些提交来自哪个 Pull Request').run,
        /\^\[0-9a-f\]\{40\}/,
        'only commit ids reach the API call'
      );
      const recordStep = steps.find(step => step.run && step.run.includes('--pulls'));
      assert.match(
        recordStep.run,
        /--after "\$GITHUB_SHA" --pulls "\$RUNNER_TEMP\/pulls" --branch "\$GITHUB_REF_NAME"$/,
        'Manual runs credit PRs only'
      );
      const push = steps.find(step => step.run && step.run.includes('git push'));
      expectAll
        .match(push.run, /for file in spec\/mix-library\.json mix\/proposals contributors\.json; do/)
        .doesNotMatch(push.run, /git add (-A|\.)(\s|$)/);
      assert.match(
        push.run,
        /branch="records\/\$GITHUB_RUN_ID-\$GITHUB_RUN_ATTEMPT"/,
        'Use the run number and attempt for the records branch'
      );
      assert.deepEqual(
        push.run.match(/git push .*/g).map(line => line.split(' ').at(-1)),
        ['"HEAD:refs/heads/$branch"']
      );
    }
  )
  .test(
    'no workflow writes to main except by merging a checked pull request, and index.json is not kept in the repository',
    () => {
      const folder = path.join(__dirname, '..', '.github', 'workflows'),
        names = fs
          .readdirSync(folder)
          .filter(name => name.endsWith('.yml'))
          .sort();
      assert.deepEqual(names, [
        'auto-merge.yml',
        'check.yml',
        'records.yml',
        'review-policy.yml',
        'update-branches.yml',
      ]);
      checkEach(names, workflow, (text, name) => {
        assert.doesNotMatch(text, /HEAD:main|HEAD:refs\/heads\/main|:main\b|actions\/workflows\/.*dispatches/, name);
        if (name !== 'records.yml') assert.doesNotMatch(text, /git push/, name);
        // Only the merge and the records branch need to write contents.
        assert.equal(/contents: write/.test(text), name === 'auto-merge.yml' || name === 'records.yml', name);
      });
      assert.equal(
        existsAt(__dirname, '..', 'index.json'),
        false,
        'Generate the index from merged files to avoid stale links'
      );
      assert.equal(existsAt(__dirname, '..', 'tools', 'build-index.js'), false);
    }
  );
function runStep(name, { records, files: runnerFiles, event = {}, env = {} }) {
  // Run both auto-merge.yml steps as `shell: node {0}`.
  const step = stepsOf(workflow('auto-merge.yml')).find(found => found.name === name);
  assert.equal(step.shell, 'node {0}');
  const workspace = tempDirectory('cheerbook-workspace-');
  fs.mkdirSync(path.join(workspace, 'lib'));
  fs.copyFileSync(path.join(ROOT, 'lib', 'contributors.js'), path.join(workspace, 'lib', 'contributors.js'));
  if (records !== undefined) fs.writeFileSync(path.join(workspace, 'contributors.json'), records);
  const runner = tempDirectory('cheerbook-runner-');
  for (const [file, value] of Object.entries(runnerFiles))
    fs.writeFileSync(path.join(runner, file), typeof value === 'string' ? value : JSON.stringify(value));
  fs.writeFileSync(path.join(runner, 'event.json'), JSON.stringify(event));
  const script = path.join(runner, 'step');
  fs.writeFileSync(script, step.run);
  const output = path.join(runner, 'output');
  fs.writeFileSync(output, '');
  const run = spawnSync(process.execPath, [script], {
    cwd: workspace,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      RUNNER_TEMP: runner,
      GITHUB_OUTPUT: output,
      GITHUB_EVENT_PATH: path.join(runner, 'event.json'),
      DEFAULT_BRANCH: 'main',
      CHECKED_SHA: SHA_A,
      ...env,
    },
  });
  assert.equal(run.status, 0, run.stderr);
  return { stdout: run.stdout, output: fs.readFileSync(output, 'utf8') };
}
suite
  .test(
    'auto-merge finds the pull request by the checked commit, repository and branch, without printing its title or branch',
    () => {
      const head = (sha, ref, repo) => ({ sha, ref, repo: { id: repo } }),
        evil = `x${LINE}::error::y`;
      const open = [
        [
          {
            number: 5,
            state: 'open',
            draft: false,
            head: head(SHA_A, evil, 77),
            base: { ref: 'main' },
            title: `::warning::${LINE}evil`,
            user: FAN,
          },
          { number: 6, state: 'open', head: head(SHA_B, 'patch-2', 77), base: { ref: 'main' } },
          { number: 8, state: 'open', head: head(SHA_A, 'copy', 88), base: { ref: 'main' } },
        ],
        [{ number: 7, state: 'open', head: head(SHA_A, evil, 77), base: { ref: 'other' } }],
      ];
      const event = { workflow_run: { head_sha: SHA_A, head_branch: evil, head_repository: { id: 77 } } };
      const found = runStep('找到检查对应的 Pull Request', { files: { 'open.json': open }, event });
      expectAll.equal(found.output, 'number=5\n').doesNotMatch(found.stdout, /evil|::/);
      assert.equal(
        runStep('找到检查对应的 Pull Request', {
          files: { 'open.json': open },
          event,
          env: { CHECKED_SHA: 'c'.repeat(40) },
        }).output,
        ''
      );
      assert.equal(
        runStep('找到检查对应的 Pull Request', { files: { 'open.json': open }, event: {} }).output,
        '',
        'no run, no match'
      );
    }
  )
  .test(
    'the decision step pins head and base, allows app submissions and refuses stale, mixed and partial comparisons',
    () => {
      const pull = {
        number: 5,
        state: 'open',
        draft: false,
        base: { ref: 'main', sha: SHA_B },
        head: { sha: SHA_A },
        user: { id: 123, login: 'example[bot]' },
        changed_files: 1,
      };
      const decideStep = (overrides = {}) =>
        runStep('判断能否自动合并', {
          files: {
            'pull.json': { ...pull, ...overrides.pull },
            'compare.json': overrides.compare || { files: [added(ONE)] },
            'base.txt': SHA_B,
          },
          env: { NUMBER: '5' },
        });
      assert.equal(decideStep().output, 'merge=true\n');
      for (const overrides of [
        { compare: { files: [{ status: 'modified', filename: ONE }] } },
        { compare: { files: [added('spec/mix-library.json')] } },
        { compare: 'not json' },
        { pull: { state: 'closed' } },
        { pull: { base: { ref: 'other', sha: SHA_B } } },
        { pull: { base: { ref: 'main', sha: SHA_A } } },
        { pull: { number: 6 } },
        { pull: { head: { sha: SHA_B } } },
        { pull: { draft: true } },
        { pull: { changed_files: 2 } },
      ])
        assert.equal(decideStep(overrides).output, 'merge=false\n');
    }
  );
test(
  'app-submitted contributions never acquire the app or the merging maintainer as their human author',
  { skip: !hasGit },
  () => {
    const { root, commit, c0 } = repository({ 'README.md': 'example' }),
      c1 = commit('app contribution', { [ONE]: content('one') });
    const pulls = [merged(1, c1, { id: 202, login: 'synthetic[bot]', type: 'Bot' })];
    pulls[0].head.repo.owner.id = MAINTAINER.id;
    const run = record(root, '--before', c0, '--after', c1, '--pulls', pullsFor({ [c1]: pulls }), ...actor);
    expectAll.equal(run.status, 0, run.stderr).deepEqual(readRecords(root).files, {});
  }
);
test(
  'the synthetic merge must match both commits and add exactly the verified regular blobs',
  { skip: !hasGit },
  () => {
    const { verifyMergeTree } = require('../tools/check-merge-tree');
    const { root, git, commit, c0: base } = repository({ 'README.md': 'example' }, 'base');
    git('checkout', '-qb', 'submit');
    const head = commit('submit', { [ONE]: content('one') }),
      file = { ...added(ONE), sha: git('rev-parse', head + ':' + ONE) };
    const tree = git('rev-parse', head + '^{tree}'),
      merge = git('commit-tree', tree, '-p', base, '-p', head, '-m', 'synthetic merge');
    git('checkout', '-q', 'main');
    git('fetch', '-q', '.', merge);
    assert.equal(verifyMergeTree(head, [file], root), merge);
    assert.throws(() => verifyMergeTree(SHA_B, [file], root));
    assert.throws(() => verifyMergeTree(head, [{ ...file, sha: SHA_A }], root));
    assert.throws(() => verifyMergeTree(head, [file, file], root));
    git('checkout', '-q', 'submit');
    git('update-index', '--chmod=+x', ONE);
    const mode = git('write-tree');
    git('fetch', '-q', '.', git('commit-tree', mode, '-p', base, '-p', head, '-m', 'wrong mode'));
    git('restore', '--staged', '--', ONE);
    git('checkout', '-q', 'main');
    assert.throws(() => verifyMergeTree(head, [file], root));
  }
);
suite.test('the required review status binds real human approvals to this PR head and every affected path', () => {
  const { matchingApprovals, policy } = require('../tools/review-policy');
  const comment = (id, head = SHA_A, type = 'User') => ({
    author: { databaseId: id, __typename: type },
    body: '/cheerbook approve ' + head,
    lastEditedAt: null,
    isMinimized: false,
  });
  const approvals = matchingApprovals(
    [
      comment(FAN.id),
      comment(OTHER.id, SHA_B),
      comment(77, SHA_A, 'Bot'),
      { ...comment(88), lastEditedAt: 't1' },
      { ...comment(89), isMinimized: true },
      { ...comment(99), body: 'quoted /cheerbook approve ' + SHA_A },
    ],
    SHA_A
  );
  assert.deepEqual([...approvals], [FAN.id]);
  const approve = (files, overrides = {}) =>
    policy({
      pull: { changed_files: files.length, draft: false, base: { ref: 'main', sha: SHA_B }, head: { sha: SHA_A } },
      files,
      base: SHA_B,
      owners: model({ [ONE]: FAN, [TWO]: OTHER }),
      pending: [],
      approvals,
      maintainer: MAINTAINER.id,
      ...overrides,
    });
  const edit = filename => ({ filename, status: 'modified' });
  assert.ok(approve([added(ONE)], { approvals: new Set() }));
  assert.ok(approve([edit(ONE)]));
  expectAll.equal(approve([edit(ONE)], { pending: [ONE] }), false).equal(approve([edit(ONE), edit(TWO)]), false);
  assert.ok(approve([edit(ONE), edit(TWO)], { approvals: new Set([FAN.id, OTHER.id]) }));
  expectAll.equal(approve([edit(MOVED)]), false).equal(approve([added('mix/proposals/test.mix.json')]), false);
  assert.ok(approve([added('mix/proposals/test.mix.json')], { approvals: new Set([MAINTAINER.id]) }));
  assert.ok(approve([edit(MOVED)], { approvals: new Set([MAINTAINER.id]) }));
  assert.equal(approve([edit(ONE)], { base: SHA_A }), false);
  const reviewWorkflow = workflow('review-policy.yml');
  expectAll
    .match(reviewWorkflow, /ref: main/)
    .doesNotMatch(reviewWorkflow, /contents: write|pull-requests: write|pull_request\.head/);
  for (const step of stepsOf(reviewWorkflow)) if (step.run) assert.doesNotMatch(step.run, /\$\{\{/);
  assert.match(reviewWorkflow, /statuses: write/);
  assert.match(
    workflow('auto-merge.yml'),
    /group: cheerbook-main-writers\n\s+queue: max/,
    'Queue each merge as the only writer to main'
  );
});
