'use strict'; // Exercise the branch updater and workflow with synthetic repositories and requests only.
const { suite, checkEach, assert, expectAll, repoText } = require('./helpers.cjs'),
  crypto = require('node:crypto'),
  robot = require('../tools/update-branches');
const OWNER = 1,
  REPO = 500,
  FORK = 900,
  BOT = 'synthetic-submissions[bot]',
  NOW = Date.parse('2026-12-03T12:00:00Z');
const ago = minutes => new Date(NOW - minutes * 60 * 1000).toISOString(),
  sha = n =>
    String(n)
      .padStart(40, 'a')
      .slice(-40)
      .replace(/[^0-9a-f]/g, 'b');
const submission = n => 'submission/' + crypto.createHash('sha256').update(String(n)).digest('hex'),
  added = filename => ({ filename, status: 'added' });
function pull(number, overrides = {}) {
  return {
    number,
    state: 'open',
    draft: false,
    mergeable: true,
    changed_files: 1,
    user: { id: 77, login: BOT, type: 'Bot' },
    base: { ref: 'main', sha: sha(1) },
    head: { sha: sha(1000 + number), ref: submission(number), repo: { id: REPO } },
    updated_at: ago(1), // Any comment moves this; the robot must never rely on it.
    ...overrides,
  };
}
const compare = (behind, files = [added('cheers/合成组合/合成曲目/作者甲.cheer.json')]) => ({
  behind_by: behind,
  files,
});
const entry = (p, c = compare(1), check = null, headDate = null) => ({ pull: p, compare: c, check, headDate });
const base = { branch: 'main', ownerId: OWNER, repoId: REPO, botLogin: BOT },
  plan = entries => robot.plan({ ...base, entries, now: NOW });
const skipOf = (p, botLogin = BOT) => robot.basicSkip({ ...base, pull: p, botLogin });
suite
  .test('only contributions that would merge on their own are candidates', () => {
    const candidate = (p, c = compare(1)) => robot.candidate({ ...base, pull: p, compare: c }),
      ok = candidate(pull(5), compare(2));
    expectAll
      .equal(ok.eligible, true)
      .equal(ok.behind, true)
      .equal(candidate(pull(5, { draft: true })).eligible, false);
    expectAll
      .equal(candidate(pull(5, { state: 'closed' })).eligible, false)
      .equal(candidate(pull(5, { base: { ref: 'other', sha: sha(1) } })).eligible, false);
    assert.match(
      candidate(pull(5, { user: { id: OWNER, login: 'synthetic-maintainer', type: 'User' } })).reason,
      /维护者/
    );
    // Modifying, renaming or removing a file, or touching anything else, needs a person.
    assert.equal(
      candidate(pull(5), compare(1, [{ filename: 'cheers/合成组合/合成曲目/作者甲.cheer.json', status: 'modified' }]))
        .eligible,
      false
    );
    assert.equal(candidate(pull(5), compare(1, [added('mix/proposals/合成.mix.json')])).eligible, false);
    assert.equal(candidate(pull(5), compare(1, [added('.github/workflows/check.yml')])).eligible, false);
    assert.equal(candidate(pull(5, { changed_files: 2 })).eligible, false, 'Require the complete file list');
    assert.equal(candidate(pull(5), { files: [] }).eligible, false);
    assert.equal(
      candidate(pull(5, { head: { sha: 'not-a-sha', ref: submission(5), repo: { id: REPO } } })).eligible,
      false
    );
  })
  .test("only the submission service's own branches in this repository are updated", () => {
    const skip = head => skipOf(pull(5, { head }));
    assert.equal(skip({ sha: sha(77), ref: submission(5), repo: { id: REPO } }), null);
    assert.match(skip({ sha: sha(77), ref: submission(5), repo: { id: FORK } }), /其他仓库/);
    assert.match(
      skipOf(pull(5, { head: { sha: sha(77), ref: submission(5), repo: { id: FORK } }, maintainer_can_modify: true })),
      /其他仓库/
    );
    assert.match(skip({ sha: sha(77), ref: submission(5), repo: null }), /其他仓库/);
    expectAll
      .match(skip({ sha: sha(77), ref: 'feature', repo: { id: REPO } }), /submission\//)
      .match(skip({ sha: sha(77), repo: { id: REPO } }), /submission\//);
    // The exact name the submission service gives (worker/github.js): submission/<sha256>.
    [
      'submission/abc',
      submission(5) + 'a',
      submission(5).toUpperCase().replace('SUBMISSION', 'submission'),
      submission(5) + '/x',
      'x' + submission(5),
    ].forEach(ref => assert.match(skip({ sha: sha(77), ref, repo: { id: REPO } }), /submission\//, ref));
  })
  .test('only pull requests the submission App itself opened are updated', () => {
    assert.equal(skipOf(pull(5)), null);
    for (const user of [
      // Reopen an old submission/ branch as a person, another bot or a look-alike.
      { id: 300, login: 'fan-a', type: 'User' },
      { id: 301, login: 'other-app[bot]', type: 'Bot' },
      { id: 302, login: BOT, type: 'User' },
      { id: 303, login: 'synthetic-submissions', type: 'Bot' },
      { id: 304, type: 'Bot' },
    ])
      assert.match(skipOf(pull(5, { user })), /不是投稿服务开的/, JSON.stringify(user));
    assert.equal(
      skipOf(pull(5, { user: { id: 301, login: 'other-app[bot]', type: 'Bot' } }), null),
      null,
      'In report mode accept any bot'
    );
    assert.match(skipOf(pull(5, { user: { id: 300, login: 'fan-a', type: 'User' } }), null), /不是投稿服务开的/);
    assert.deepEqual(
      plan([entry(pull(7, { user: { id: 300, login: 'fan-a', type: 'User' } })), entry(pull(8))]).update,
      [8]
    );
  })
  .from(
    'the oldest contribution that is behind is updated first, the rest wait their turn',
    () => plan([entry(pull(9)), entry(pull(7)), entry(pull(8))]),
    result => {
      expectAll.deepEqual(result.update, [7, 8, 9]).deepEqual(result.busy, []);
    }
  )
  .test('nothing is updated while a contribution that was brought up to date is still being checked or merged', () => {
    checkEach(
      [
        [null, ago(10)],
        [{ status: 'queued', conclusion: null }, ago(10)],
        [{ status: 'queued', conclusion: null, started_at: ago(5) }, ago(40)],
        [{ status: 'in_progress', conclusion: null, started_at: ago(5) }, ago(40)],
        [{ status: 'completed', conclusion: 'success', started_at: ago(40), completed_at: ago(2) }, ago(45)],
      ],
      ([check, headDate]) => plan([entry(pull(3), compare(0), check, headDate), entry(pull(7))]),
      (result, [check, headDate]) =>
        expectAll
          .deepEqual(result.update, [], JSON.stringify(check))
          .deepEqual(result.busy, [3])
          .deepEqual(result.waiting, [7])
    );
    const stuck = plan([
      entry(pull(3), compare(0), { status: 'queued', conclusion: null, started_at: ago(31) }, ago(31)),
      entry(pull(7)),
    ]);
    expectAll
      .deepEqual(stuck.stale, [3], 'A check stuck in the queue must stop holding up the others after the window')
      .deepEqual(stuck.update, [7]);
  })
  .test("comments do not hold back the queue: the window never runs from the pull request's last change", () => {
    const commented = pull(3, { updated_at: ago(1) }); // Repeated comments refresh updated_at but must not keep a stalled submission busy.
    checkEach(
      [
        [null, ago(40)],
        [null, null],
        [{ status: 'completed', conclusion: 'success', started_at: ago(45), completed_at: ago(35) }, ago(50)],
        [{ status: 'in_progress', conclusion: null, started_at: ago(31) }, ago(50)],
      ],
      ([check, headDate]) => plan([entry(commented, compare(0), check, headDate), entry(pull(7))]),
      (result, [check, headDate]) =>
        expectAll.deepEqual(result.update, [7], JSON.stringify([check, headDate])).deepEqual(result.stale, [3])
    );
    // A finished check without its finishing time counts from when it started.
    assert.equal(
      robot.inFlight(
        { check: { status: 'completed', conclusion: 'success', started_at: ago(5) }, headDate: ago(50) },
        NOW
      ),
      true
    );
    assert.equal(
      robot.inFlight({ check: { status: 'completed', conclusion: 'success' }, headDate: ago(50) }, NOW),
      false
    );
    // A check that finished counts from when it finished, even after a long wait in the queue.
    assert.equal(
      robot.inFlight(
        {
          check: { status: 'completed', conclusion: 'success', started_at: ago(45), completed_at: ago(1) },
          headDate: ago(50),
        },
        NOW
      ),
      true
    );
    assert.equal(
      robot.inFlight({ check: null, headDate: new Date(NOW - robot.IN_FLIGHT_MS + 1000).toISOString() }, NOW),
      true
    ); // Use head time if untested.
    assert.equal(
      robot.inFlight({ check: null, headDate: new Date(NOW - robot.IN_FLIGHT_MS - 1000).toISOString() }, NOW),
      false
    );
    assert.equal(robot.inFlight({ check: null, headDate: 'never' }, NOW), false);
    // A time far in the future would hold back the queue until it passed: it is not believed.
    assert.equal(
      robot.inFlight({ check: null, headDate: new Date(NOW + robot.FUTURE_SLACK_MS + 1000).toISOString() }, NOW),
      false
    );
    assert.equal(robot.inFlight({ check: null, headDate: new Date(NOW + 1000).toISOString() }, NOW), true);
  })
  .from(
    "the head commit's time is read from the comparison",
    () => ({
      commits: [
        { sha: sha(1), commit: { committer: { date: ago(50) } } },
        { sha: sha(2), commit: { committer: { date: ago(5) } } },
      ],
    }),
    c => {
      expectAll.equal(robot.headCommitDate(c, sha(2)), ago(5)).equal(robot.headCommitDate(c, sha(1)), ago(50));
      expectAll
        .equal(robot.headCommitDate(c, sha(3)), null)
        .equal(robot.headCommitDate({}, sha(2)), null)
        .equal(robot.headCommitDate(null, sha(2)), null);
      assert.equal(
        robot.headCommitDate({ commits: [{ sha: sha(2), commit: { committer: { date: 5 } } }] }, sha(2)),
        null
      );
    }
  )
  .test('an up-to-date contribution that failed or stalled does not hold back the queue', () => {
    const failed = plan([
      entry(pull(3), compare(0), { status: 'completed', conclusion: 'failure', completed_at: ago(1) }, ago(2)),
      entry(pull(7)),
    ]);
    expectAll.deepEqual(failed.update, [7]).deepEqual(failed.stale, [3]);
    const stalled = plan([
      entry(pull(3), compare(0), { status: 'completed', conclusion: 'success', completed_at: ago(40) }, ago(45)),
      entry(pull(7)),
    ]);
    expectAll.deepEqual(stalled.update, [7]).deepEqual(stalled.stale, [3]);
  })
  .from(
    'conflicts are skipped with a comment, failed checks without one, and others are never touched',
    () =>
      plan([
        entry(pull(4, { mergeable: false })),
        entry(pull(5), compare(1), { status: 'completed', conclusion: 'failure' }),
        entry(pull(6, { draft: true })),
        entry(pull(8, { user: { id: OWNER, login: 'synthetic-maintainer', type: 'User' } })),
        entry(pull(9, { mergeable: null })),
      ]),
    result => {
      assert.deepEqual(result.update, [9], 'unknown mergeability is tried; GitHub refuses a conflicting update');
      const skipped = Object.fromEntries(result.skipped.map(item => [item.number, item]));
      expectAll.equal(skipped[4].comment, true).equal(skipped[4].conflict, true);
      expectAll.equal(skipped[5].comment, false).equal(skipped[6].comment, false).equal(skipped[8].comment, false);
    }
  )
  .test('an up-to-date contribution needs no update, so a second run does nothing new', () => {
    assert.deepEqual(plan([entry(pull(7))]).update, [7]);
    const after = plan([entry(pull(7), compare(0), null, ago(0.5))]);
    expectAll.deepEqual(after.update, []).deepEqual(after.busy, [7]);
    assert.deepEqual(plan([]).update, []);
  })
  .test("refusals are told apart by status and GitHub's message", () => {
    expectAll
      .equal(robot.refusal(500, ''), 'transient')
      .equal(robot.refusal(502, ''), 'transient')
      .equal(robot.refusal(503, 'workflow'), 'transient');
    expectAll
      .equal(robot.refusal(429, ''), 'limited')
      .equal(robot.refusal(403, 'API rate limit exceeded for installation'), 'limited');
    assert.equal(robot.refusal(403, 'You have exceeded a secondary rate limit'), 'limited');
    expectAll
      .equal(robot.refusal(401, 'Bad credentials'), 'auth')
      .equal(robot.refusal(403, 'Resource not accessible by integration'), 'auth');
    // A workflows refusal concerns only branches opened before main changed its workflows.
    assert.equal(
      robot.refusal(
        422,
        'refusing to allow a GitHub App to create or update workflow `.github/workflows/x.yml` without `workflows` permission'
      ),
      'workflows'
    );
    assert.equal(
      robot.refusal(
        403,
        'refusing to allow a GitHub App to create or update workflow `.github/workflows/x.yml` without `workflows` permission'
      ),
      'workflows'
    );
    assert.equal(robot.refusal(422, 'merge conflict between base and head'), 'conflict');
    expectAll
      .equal(robot.refusal(422, 'expected head sha didn’t match current head ref.'), 'other')
      .equal(robot.refusal(404, ''), 'other');
  })
  .test('only the latest "check" run from GitHub Actions counts', () => {
    assert.equal(robot.latestCheck([]), null);
    assert.deepEqual(
      robot.latestCheck([
        { id: 1, name: 'check', app: { slug: 'github-actions' }, status: 'completed', conclusion: 'failure' },
        { id: 3, name: 'check', app: { slug: 'someone-else' }, status: 'completed', conclusion: 'success' },
        {
          id: 2,
          name: 'check',
          app: { slug: 'github-actions' },
          status: 'completed',
          conclusion: 'success',
          started_at: ago(9),
          completed_at: ago(8),
        },
        { id: 4, name: 'policy', app: { slug: 'github-actions' }, status: 'completed', conclusion: 'success' },
      ]),
      { status: 'completed', conclusion: 'success', started_at: ago(9), completed_at: ago(8) }
    );
  })
  .from(
    'each comment is left once per commit and only counts when the workflow wrote it',
    () => robot.commentMarker('conflict', sha(5)),
    marker => {
      const body = robot.conflictComment('main', sha(5));
      assert.ok(body.startsWith(marker));
      assert.equal(robot.hasComment([{ user: { login: 'github-actions[bot]' }, body }], marker), true);
      assert.equal(
        robot.hasComment([{ user: { login: 'fan-a' }, body }], marker),
        false,
        'a copied marker does not silence the robot'
      );
      assert.equal(
        robot.hasComment(
          [{ user: { login: 'github-actions[bot]' }, body: robot.conflictComment('main', sha(6)) }],
          marker
        ),
        false
      );
      expectAll
        .match(robot.failedComment('main', sha(5), 422), /HTTP 422/)
        .match(robot.failedComment('main', sha(5), 'x'), /HTTP 0/);
    }
  )
  .from(
    'the App token request is signed as GitHub expects',
    () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }),
    ({ publicKey, privateKey }) => {
      const jwt = robot.appJwt(12345, privateKey.export({ type: 'pkcs1', format: 'pem' }), 1_800_000_000),
        [header, payload, signature] = jwt.split('.');
      assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url')), { alg: 'RS256', typ: 'JWT' });
      const claims = JSON.parse(Buffer.from(payload, 'base64url'));
      assert.deepEqual(claims, { iat: 1_800_000_000 - 60, exp: 1_800_000_000 + 540, iss: '12345' });
      assert.ok(claims.exp - claims.iat <= 600, 'GitHub accepts at most ten minutes');
      assert.ok(
        crypto.verify('RSA-SHA256', Buffer.from(header + '.' + payload), publicKey, Buffer.from(signature, 'base64url'))
      );
      assert.equal(
        JSON.parse(Buffer.from(robot.appJwt(' 12345\n', privateKey, 0).split('.')[1], 'base64url')).iss,
        '12345',
        'a pasted ID with spaces'
      );
      assert.throws(() => robot.appJwt('12a', privateKey, 0), /编号/);
      assert.throws(() => robot.appJwt('', privateKey, 0), /编号/);
    }
  );
// One run against a fake GitHub API
const MESSAGES = {
  404: 'Not Found',
  422: 'Validation Failed',
  workflows:
    'refusing to allow a GitHub App to create or update workflow `.github/workflows/x.yml` without `workflows` permission',
  conflict: 'merge conflict between base and head',
  rate: 'API rate limit exceeded for installation',
};
// update(number) returns a status, or [status, message].
function fakeGitHub({
  pulls,
  details = {},
  compares = {},
  checks = {},
  comments = {},
  update = () => 202,
  slug = 'synthetic-submissions',
  mainDate = ago(1),
  onRequest = () => {},
}) {
  const calls = [],
    reply = (status, data) => ({ status, text: async () => JSON.stringify(data) });
  const pageOf = (rows, page = 1) => reply(200, rows.slice((page - 1) * 100, page * 100));
  const fetch = async (url, init) => {
    assert.ok(init.signal instanceof AbortSignal, 'every request has a time limit');
    const path = url.replace('https://api.github.com', '').replace(/[?&]per_page=100&page=1$/, ''),
      method = init.method;
    calls.push({ method, path, auth: init.headers.authorization, body: init.body ? JSON.parse(init.body) : undefined });
    onRequest(path);
    if (path === '/repos/synthetic/cheerbook')
      return reply(200, { id: REPO, default_branch: 'main', owner: { id: OWNER } });
    if (path === '/repos/synthetic/cheerbook/commits/main')
      return reply(200, { sha: sha(1), commit: { committer: mainDate === null ? {} : { date: mainDate } } });
    if (path === '/app') return reply(200, { slug });
    let match;
    if (
      (match = path.match(
        /^\/repos\/synthetic\/cheerbook\/pulls\?state=open&base=main&sort=created&direction=asc(?:&per_page=100&page=(\d+))?$/
      ))
    )
      return pageOf(pulls, match[1]);
    if ((match = path.match(/^\/repos\/synthetic\/cheerbook\/pulls\/(\d+)$/))) {
      const found = typeof details[match[1]] === 'function' ? details[match[1]]() : details[match[1]];
      if (typeof found === 'number') return reply(found, { message: MESSAGES[found] || 'no' });
      return reply(200, found || pulls.find(p => p.number === Number(match[1])));
    }
    if ((match = path.match(/\/compare\/[0-9a-f]+\.\.\.([0-9a-f]+)$/)))
      return reply(200, compares[match[1]] || compare(1));
    if ((match = path.match(/\/commits\/([0-9a-f]+)\/check-runs/)))
      return reply(200, { check_runs: checks[match[1]] || [] });
    if ((match = path.match(/\/issues\/(\d+)\/comments(?:[?&]per_page=100&page=(\d+))?$/)))
      return method === 'GET' ? pageOf(comments[match[1]] || [], match[2]) : reply(201, {});
    if (path === '/repos/synthetic/cheerbook/installation') return reply(200, { id: 42 });
    if (path === '/app/installations/42/access_tokens') return reply(201, { token: 'synthetic-installation-token' });
    if ((match = path.match(/\/pulls\/(\d+)\/update-branch$/))) {
      const result = update(Number(match[1])),
        [status, message] = Array.isArray(result) ? result : [result, MESSAGES[result] || 'no'];
      return reply(status, status === 202 ? {} : { message });
    }
    return reply(404, { message: 'Not Found' });
  };
  return { fetch, calls };
}
const KEY = crypto
  .generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs1', format: 'pem' });
const ENV = {
  GITHUB_REPOSITORY: 'synthetic/cheerbook',
  GITHUB_TOKEN: 'synthetic-workflow-token',
  APP_ID: '7',
  APP_PRIVATE_KEY: KEY,
};
async function simulate(options, env = ENV) {
  const github = fakeGitHub(options),
    printed = [],
    written = [];
  const result = await robot
    .run({
      env,
      fetch: github.fetch,
      now: () => NOW,
      log: text => printed.push(text),
      write: text => written.push(text),
    })
    .then(
      summary => ({ summary }),
      error => ({ error })
    );
  return { ...result, github, printed: printed.join('\n'), written };
}
const slow = pulls => {
  let clock = NOW;
  const github = fakeGitHub({
    pulls,
    onRequest: path => {
      if (path.includes('/compare/')) clock += 2 * 60 * 1000;
    },
  });
  return {
    github,
    run: () => robot.run({ env: ENV, fetch: github.fetch, now: () => clock, log: () => {}, write: () => {} }),
  };
};
function refused(result, { mergeable, reread } = {}) {
  // Only the first contribution is refused. A second read may see a different pull request state.
  let reads = 0;
  const first = mergeable === undefined ? pull(7) : pull(7, { mergeable }),
    details = reread && { 7: () => (++reads === 2 ? reread : pull(7)) };
  return simulate({ pulls: [first, pull(8)], details, update: number => (number === 7 ? result : 202) });
}
const updated = github =>
  github.calls.filter(call => call.path.endsWith('/update-branch')).map(call => Number(call.path.split('/')[5]));
const posted = github => github.calls.filter(call => call.method === 'POST' && call.path.includes('/issues/'));
suite
  .from(
    'a run updates the oldest contribution with the App token and stops there',
    () => simulate({ pulls: [pull(9), pull(7)] }),
    ({ github, summary, printed, error }) => {
      assert.equal(error, undefined);
      assert.deepEqual(
        github.calls
          .filter(call => call.path.endsWith('/update-branch'))
          .map(call => [call.path, call.auth, call.body]),
        [
          [
            '/repos/synthetic/cheerbook/pulls/7/update-branch',
            'Bearer synthetic-installation-token',
            { expected_head_sha: pull(7).head.sha },
          ],
        ]
      );
      const token = github.calls.find(call => call.path.endsWith('/access_tokens'));
      assert.deepEqual(token.body, {
        repositories: ['cheerbook'],
        permissions: { contents: 'write', pull_requests: 'write' },
      });
      assert.match(token.auth, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
      assert.equal(
        github.calls.find(call => call.path === '/app').auth,
        token.auth,
        "the App's name comes from its own JWT"
      );
      expectAll.deepEqual(posted(github), []).ok(summary.some(line => line.includes('#7 已更新')));
      assert.doesNotMatch(printed, /synthetic-installation-token|synthetic-workflow-token|PRIVATE KEY/);
    }
  )
  .test('a pull request someone else opened from a submission/ branch is never updated', async () => {
    const { github, summary } = await simulate({
      pulls: [pull(7, { user: { id: 300, login: 'other-app[bot]', type: 'Bot' } }), pull(8)],
    });
    assert.deepEqual(updated(github), [8]);
    assert.equal(
      github.calls.some(call => call.path === '/repos/synthetic/cheerbook/pulls/7'),
      false,
      'not even looked at further'
    );
    assert.ok(summary.some(line => line.includes('#7 跳过：不是投稿服务开的')));
    const { github: odd, error, printed } = await simulate({ pulls: [pull(8)], slug: 'Not A Slug' });
    expectAll
      .match(error.message, /App 信息/, 'Stop updates if GitHub returns an unexpected App name')
      .deepEqual(updated(odd), [])
      .match(printed, /取不到投稿 App/);
  })
  .test("on Actions the App's tokens are masked as soon as they exist", async () => {
    const { github, written } = await simulate({ pulls: [pull(7)] }, { ...ENV, GITHUB_ACTIONS: 'true' });
    const jwt = github.calls.find(call => call.path === '/app').auth.replace('Bearer ', '');
    const fresh = github.calls.find(call => call.path.endsWith('/installation')).auth.replace('Bearer ', '');
    assert.deepEqual(written, [
      `::add-mask::${jwt}`,
      `::add-mask::${fresh}`,
      '::add-mask::synthetic-installation-token',
    ]);
    const { written: locallyWritten } = await simulate({ pulls: [pull(7)] });
    assert.deepEqual(locallyWritten, [], 'outside Actions nothing is written');
  })
  .test('without the App settings a run only reports what it would update, and writes nothing', async () => {
    const { github, summary } = await simulate(
      { pulls: [pull(4, { mergeable: false }), pull(7)] },
      { ...ENV, APP_ID: ' ', APP_PRIVATE_KEY: '' }
    );
    assert.equal(
      github.calls.some(call => call.path.endsWith('/update-branch') || call.path.includes('/app')),
      false
    );
    assert.deepEqual(
      github.calls.filter(call => call.method !== 'GET'),
      [],
      'not even a comment'
    );
    assert.ok(summary.some(line => line.includes('#4 未配置投稿 App，只报告，不留言')));
    assert.ok(summary.some(line => line.includes('CHEERBOOK_APP_ID')));
  })
  .test('every open pull request is read, however many come before the contributions', async () => {
    const drafts = length => Array.from({ length }, (_, i) => pull(i + 1, { draft: true }));
    const { github, error } = await simulate({ pulls: [...drafts(2050), pull(3000)] });
    expectAll
      .equal(error, undefined)
      .deepEqual(updated(github), [3000])
      .ok(github.calls.some(call => call.path.endsWith('&per_page=100&page=21')));
    const { github: tooMany, error: failed } = await simulate({ pulls: drafts(robot.PULL_PAGES * 100) });
    expectAll
      .match(failed.message, /未能全部读取/, 'Fail if the listing limit prevents reading all pull requests')
      .deepEqual(updated(tooMany), []);
  })
  .test(
    'a long queue still gets an update within the time limit; the next run starts from the oldest again',
    async () => {
      const { github, run } = slow([pull(7), pull(8), pull(9), pull(10)]),
        summary = await run();
      assert.deepEqual(
        updated(github),
        [7],
        'Still update the eligible request when each comparison takes two minutes'
      );
      expectAll
        .equal(
          github.calls.some(call => /\/pulls\/(9|10)$/.test(call.path)),
          false
        )
        .ok(summary.some(line => line.includes('其余 2 份本次未读取')));
      const minutes = Number(text.match(/timeout-minutes: (\d+)/)[1]);
      assert.ok(
        robot.SCAN_HARD_MS + 3 * 60 * 1000 <= minutes * 60 * 1000,
        'Reserve enough time to apply the update within the job limit'
      );
    }
  )
  .test('past the budget, reading goes on until one contribution can be updated, up to a hard limit', async () => {
    const late = slow([pull(7, { mergeable: false }), pull(8, { mergeable: false }), pull(9), pull(10)]);
    await late.run();
    assert.deepEqual(
      updated(late.github),
      [9],
      'After three minutes of conflicts still update the first eligible contribution'
    );
    assert.equal(
      late.github.calls.some(call => call.path.endsWith('/pulls/10')),
      false
    );
    const none = slow([1, 2, 3, 4, 5].map(n => pull(n, { mergeable: false })).concat([pull(6)])),
      summary = await none.run();
    assert.deepEqual(updated(none.github), [], 'Stop reading after six minutes');
    expectAll
      .equal(
        none.github.calls.some(call => /\/pulls\/[56]$/.test(call.path)),
        false
      )
      .ok(summary.some(line => line.includes('其余 2 份本次未读取')));
  })
  .from(
    'a pull request listed twice is read once, and the update comes before comments',
    () => simulate({ pulls: [pull(4, { mergeable: false }), pull(7), pull(7)] }),
    ({ github }) => {
      assert.equal(github.calls.filter(call => call.path === '/repos/synthetic/cheerbook/pulls/7').length, 1);
      const order = github.calls.map(call => call.method + ' ' + call.path);
      assert.ok(
        order.indexOf('PUT /repos/synthetic/cheerbook/pulls/7/update-branch') <
          order.indexOf('POST /repos/synthetic/cheerbook/issues/4/comments')
      );
    }
  )
  .from(
    'a run after "自动合并" scans only when main moved lately',
    () =>
      simulate(
        { pulls: [pull(7)], mainDate: ago(robot.MAIN_MOVED_MS / 60000 + 1) },
        { ...ENV, GITHUB_EVENT_NAME: 'workflow_run' }
      ),
    async ({ github: quiet, summary }) => {
      assert.deepEqual(
        quiet.calls.map(call => call.path),
        ['/repos/synthetic/cheerbook', '/repos/synthetic/cheerbook/commits/main']
      );
      assert.ok(summary.some(line => line.includes('本次不扫描')));
      for (const [event, mainDate] of [
        ['workflow_run', ago(2)],
        ['workflow_run', null],
        ['schedule', ago(600)],
        ['push', ago(600)],
        ['workflow_dispatch', ago(600)],
      ]) {
        const { github } = await simulate({ pulls: [pull(7)], mainDate }, { ...ENV, GITHUB_EVENT_NAME: event });
        assert.deepEqual(updated(github), [7], `${event} ${mainDate}`);
      }
    }
  )
  .from(
    'while one contribution is in progress, a run makes no App token, updates nothing and reads no further, but still reports conflicts',
    () =>
      simulate({
        pulls: [pull(2, { mergeable: false }), pull(3), pull(7), pull(8)],
        compares: {
          [pull(3).head.sha]: {
            ...compare(0),
            commits: [{ sha: pull(3).head.sha, commit: { committer: { date: ago(3) } } }],
          },
        },
      }),
    async ({ github, summary }) => {
      expectAll.deepEqual(updated(github), []).equal(
        github.calls.some(call => call.path.endsWith('/access_tokens')),
        false
      );
      assert.deepEqual(
        posted(github).map(call => [call.path, call.auth]),
        [['/repos/synthetic/cheerbook/issues/2/comments', 'Bearer synthetic-workflow-token']]
      );
      assert.equal(
        github.calls.some(call => /\/pulls\/[78]$/.test(call.path)),
        false,
        'nothing after the one in progress is read'
      );
      assert.ok(summary.some(line => line.includes('#3 正在检查或合并')));
      assert.ok(summary.some(line => line.includes('其余 2 份投稿本次不再读取')));
    }
  )
  .from(
    'a refused update moves on to the next contribution',
    () => refused(404),
    ({ github: moveOn }) => {
      assert.deepEqual(updated(moveOn), [7, 8]);
      assert.deepEqual(
        posted(moveOn).map(call => [call.path, call.auth]),
        [['/repos/synthetic/cheerbook/issues/7/comments', 'Bearer synthetic-workflow-token']]
      );
      assert.match(posted(moveOn)[0].body.body, /failed/);
    }
  )
  .from(
    "a branch that cannot take main's new workflows does not hold back newer ones",
    () => refused([422, MESSAGES.workflows]),
    ({ github, summary, error }) => {
      assert.equal(error, undefined);
      expectAll.deepEqual(updated(github), [7, 8]).deepEqual(
        posted(github).map(call => call.path),
        ['/repos/synthetic/cheerbook/issues/7/comments']
      );
      expectAll
        .match(posted(github)[0].body.body, /failed/)
        .ok(summary.some(line => line.includes('#7') && line.includes('工作流文件')));
      assert.ok(summary.some(line => line.includes('#8 已更新')));
    }
  )
  .test('a conflict GitHub finds only when asked to update gets the conflict comment, not "failed"', async () => {
    const { github: named } = await refused([422, MESSAGES.conflict], { mergeable: null });
    assert.equal(posted(named).length, 1, 'Respect an explicit conflict while mergeability is pending');
    expectAll.match(posted(named)[0].body.body, /conflict/).deepEqual(updated(named), [7, 8]);
    const { github: known } = await refused(422, { reread: pull(7, { mergeable: false }) });
    expectAll
      .equal(posted(known).length, 1, 'Handle any 422 once GitHub reports a conflict')
      .match(posted(known)[0].body.body, /conflict/);
    const { github: unknown, summary } = await refused(422, { mergeable: null });
    assert.deepEqual(posted(unknown), [], 'Defer an unexplained 422 without commenting while mergeability is unknown');
    expectAll.deepEqual(updated(unknown), [7, 8]).ok(summary.some(line => line.includes('尚未算出')));
  })
  .test(
    'GitHub failing on an update leaves no comment and stops the run, which fails; a rate limit stops it quietly',
    async () => {
      for (const result of [500, 502, 503, 504]) {
        // GitHub may have taken the first update before failing to answer: no second one at once.
        const { github, printed, error } = await refused(result);
        assert.equal(error.status, result);
        expectAll
          .deepEqual(updated(github), [7])
          .deepEqual(posted(github), [])
          .match(printed, /#7 更新时 GitHub 出错（HTTP \d+），结果不确定/);
      }
      const silent = fakeGitHub({ pulls: [pull(7), pull(8)] });
      const fetch = async (url, init) =>
        url.endsWith('/update-branch')
          ? Promise.reject(Object.assign(Error('timed out'), { name: 'TimeoutError' }))
          : silent.fetch(url, init);
      const printed = [];
      await assert.rejects(
        robot.run({ env: ENV, fetch, now: () => NOW, log: text => printed.push(text), write: () => {} }),
        /timed out/
      );
      assert.match(printed.join('\n'), /#7 更新请求没有回应/);
      for (const result of [429, [403, MESSAGES.rate]]) {
        const { github, summary, error } = await simulate({ pulls: [pull(7), pull(8)], update: () => result });
        expectAll
          .equal(error, undefined, JSON.stringify(result))
          .deepEqual(updated(github), [7], 'the rest wait for the next run');
        expectAll
          .deepEqual(posted(github), [])
          .ok(summary.some(line => line.includes('限流') && line.includes('本次停止')));
      }
    }
  )
  .test('a comment that cannot be left is reported and does not hold back updates', async () => {
    const github = fakeGitHub({ pulls: [pull(4, { mergeable: false }), pull(7)] });
    const fetch = async (url, init) =>
      init.method === 'POST' && url.includes('/issues/')
        ? { status: 502, text: async () => '{"message":"Server Error"}' }
        : github.fetch(url, init);
    const printed = [],
      summary = await robot.run({ env: ENV, fetch, now: () => NOW, log: text => printed.push(text), write: () => {} });
    expectAll.deepEqual(updated(github), [7]).ok(summary.some(line => line.includes('#4 留言失败（HTTP 502）')));
  })
  .from(
    'a workflows refusal sent as 403 is about one branch, not the App',
    () => refused([403, MESSAGES.workflows]),
    ({ github, error }) => expectAll.equal(error, undefined).deepEqual(updated(github), [7, 8])
  );
suite
  .test('odd answers from GitHub update nothing they should not', async () => {
    const { github: bad } = await simulate({
      pulls: [pull(7), pull(8)],
      details: { 7: pull(7, { head: { ...pull(7).head, sha: '../x' } }) },
    });
    expectAll.deepEqual(updated(bad), [8], 'Never use a malformed pull request head in a path').equal(
      bad.calls.some(call => call.path.includes('../x')),
      false
    );
    expectAll
      .match(skipOf(pull('7/../../x')), /编号/, 'Leave invalid pull request numbers alone')
      .match(skipOf(pull(0)), /编号/);
    for (const [route, data] of [
      ['/installation', { id: 'x' }],
      ['/access_tokens', { token: '' }],
    ]) {
      // Bad installation or token blocks all updates.
      const github = fakeGitHub({ pulls: [pull(7)] });
      const fetch = async (url, init) =>
        url.endsWith(route)
          ? { status: route === '/installation' ? 200 : 201, text: async () => JSON.stringify(data) }
          : github.fetch(url, init);
      const printed = [];
      await assert.rejects(
        robot.run({ env: ENV, fetch, now: () => NOW, log: text => printed.push(text), write: () => {} }),
        /格式不对/
      );
      expectAll.deepEqual(updated(github), []).match(printed.join('\n'), /取不到投稿 App/);
    }
  })
  .rows(
    'a refused App token stops the run and fails it, so the maintainer hears of it',
    () => [401, [403, 'Resource not accessible by integration']],
    async result => {
      const { github, error, printed } = await simulate({ pulls: [pull(7), pull(8)], update: () => result });
      assert.equal(error.status, Array.isArray(result) ? result[0] : result);
      expectAll
        .deepEqual(updated(github), [7])
        .deepEqual(posted(github), [], "not the contribution's fault")
        .match(printed, /令牌无效或权限不足/);
    }
  )
  .test('a contribution closed during the update is passed over; one that moved or merged stops the run', async () => {
    const { github: closed } = await refused(404, { reread: pull(7, { state: 'closed', merged: false }) });
    expectAll.deepEqual(updated(closed), [7, 8]).deepEqual(posted(closed), []);
    for (const after of [
      pull(7, { head: { ...pull(7).head, sha: sha(4242) } }),
      pull(7, { state: 'closed', merged: true }),
    ]) {
      let count = 0;
      const { github, summary } = await simulate({
        pulls: [pull(7), pull(8)],
        update: () => 422,
        details: { 7: () => (++count === 2 ? after : pull(7)) },
      });
      expectAll
        .deepEqual(updated(github), [7])
        .deepEqual(posted(github), [])
        .ok(summary.some(line => line.includes('已有新的提交或已合并')));
    }
  })
  .from(
    'one pull request that is gone does not stop the others; GitHub failing or a rate limit does',
    () => simulate({ pulls: [pull(7), pull(8)], details: { 7: 404 } }),
    async ({ github, summary, error }) => {
      expectAll
        .equal(error, undefined)
        .deepEqual(updated(github), [8])
        .ok(summary.some(line => line.includes('#7 读取失败（HTTP 404）')));
      const { github: down, error: downError } = await simulate({ pulls: [pull(7), pull(8)], details: { 7: 502 } });
      expectAll
        .equal(downError.status, 502, 'Stop on an API failure because the affected pull request may be the active one')
        .deepEqual(updated(down), []);
      const { github: limited, error: limitedError } = await simulate({
        pulls: [pull(7), pull(8)],
        details: { 7: 429 },
      });
      expectAll.equal(limitedError.status, 429).deepEqual(updated(limited), []);
    }
  )
  .from(
    'a failing run still prints what it found',
    () => fakeGitHub({ pulls: [pull(7)] }),
    async github => {
      const fetch = async (url, init) =>
        url.endsWith('/installation')
          ? { status: 404, text: async () => '{"message":"Not Found"}' }
          : github.fetch(url, init);
      const printed = [];
      await assert.rejects(
        robot.run({ env: ENV, fetch, now: () => NOW, log: text => printed.push(text), write: () => {} }),
        /HTTP 404/
      );
      expectAll.match(printed.join('\n'), /默认分支 main 当前提交/).match(printed.join('\n'), /取不到投稿 App/);
    }
  )
  .from(
    'a conflict known in advance is commented once per commit and not updated',
    () => pull(7, { mergeable: false }),
    async conflicted => {
      const already = {
        7: [{ user: { login: 'github-actions[bot]' }, body: robot.conflictComment('main', conflicted.head.sha) }],
      };
      const { github: once } = await simulate({ pulls: [conflicted], comments: already });
      assert.equal(
        once.calls.some(call => call.method === 'POST'),
        false
      );
      const { github: first } = await simulate({ pulls: [conflicted] });
      // Comments are left with GITHUB_TOKEN, never with the App's token, so they start nothing.
      assert.deepEqual(
        posted(first).map(call => [call.path, call.auth]),
        [['/repos/synthetic/cheerbook/issues/7/comments', 'Bearer synthetic-workflow-token']]
      );
      assert.equal(
        first.calls.some(call => call.path.endsWith('/update-branch')),
        false
      );
    }
  )
  .from(
    "the robot's comment is found on a later page, and past the last page it stays silent",
    () => pull(7, { mergeable: false }),
    async conflicted => {
      const filler = n => Array.from({ length: n }, (_, i) => ({ user: { login: 'fan-a' }, body: `合成评论 ${i}` }));
      const mine = { user: { login: 'github-actions[bot]' }, body: robot.conflictComment('main', conflicted.head.sha) };
      const { github: second } = await simulate({ pulls: [conflicted], comments: { 7: [...filler(150), mine] } });
      expectAll
        .deepEqual(posted(second), [])
        .ok(
          second.calls.some(call => call.path === '/repos/synthetic/cheerbook/issues/7/comments?per_page=100&page=2')
        );
      const { github: full, summary } = await simulate({
        pulls: [conflicted],
        comments: { 7: filler(robot.MAX_PAGES * 100 + 5) },
      });
      expectAll.deepEqual(posted(full), []).ok(summary.some(line => line.includes('#7 评论过多')));
    }
  );
// The workflow
const text = repoText('.github/workflows/update-branches.yml');
const pins = source => [...source.matchAll(/uses: (\S+)/g)].map(match => match[1]);
suite
  .test(
    'the workflow starts after a merge, a push to main, on a schedule or by hand, never from a pull request',
    () => {
      const triggers = text.slice(text.indexOf('\non:\n'), text.indexOf('\npermissions:'));
      assert.match(triggers, /workflow_run:\n {4}workflows: \[自动合并\]\n {4}types: \[completed\]/);
      expectAll
        .match(triggers, /push:\n {4}branches: \[main\]/)
        .match(triggers, /schedule:/)
        .match(triggers, /workflow_dispatch:/);
      expectAll
        .doesNotMatch(text, /^\s+pull_request(_target)?:/m)
        .doesNotMatch(text, /issue_comment/)
        .match(text, /^permissions: \{\}$/m);
    }
  )
  .test('only the real "自动合并" counts, as strictly as "自动合并" checks "检查"', () =>
    assert.match(
      text,
      new RegExp(
        [
          String.raw`^ {4}if: >-`,
          String.raw` {6}github\.ref == 'refs\/heads\/main' &&`,
          String.raw` {6}\(github\.event_name != 'workflow_run' \|\|`,
          String.raw` {7}\(github\.event\.workflow_run\.path == '\.github\/workflows\/auto-merge\.yml' &&`,
          String.raw` {8}github\.event\.workflow_run\.event == 'workflow_run' &&`,
          String.raw` {8}\(github\.event\.workflow_run\.conclusion == 'success' \|\|`,
          String.raw` {9}github\.event\.workflow_run\.conclusion == 'failure'\)\)\)$`,
        ].join('\n'),
        'm'
      )
    )
  );
suite
  .test('runs wait for each other on the job, so a skipped run takes no place in the queue', () => {
    assert.doesNotMatch(text, /^concurrency:/m, 'not on the workflow');
    const job = text.slice(text.indexOf('\n  update:\n'));
    expectAll
      .match(job, /\n {4}concurrency:\n {6}group: cheerbook-update-branches\n {6}queue: max\n/)
      .ok(job.indexOf('    if: >-') < job.indexOf('    concurrency:'));
    assert.doesNotMatch(text, /cancel-in-progress: true/);
  })
  .test("the workflow runs only main's code, keeps no token in the checkout and cannot write contents itself", () => {
    const allowed = new Set(pins(repoText('.github/workflows/check.yml')));
    assert.ok(pins(text).length >= 2);
    for (const use of pins(text)) assert.ok(allowed.has(use), use);
    assert.match(text, /ref: main\n {10}persist-credentials: false/);
    const permissions = text
      .slice(text.indexOf('    permissions:\n') + 17, text.indexOf('    steps:'))
      .trim()
      .split('\n')
      .map(line => line.trim());
    assert.deepEqual(permissions, ['contents: read', 'pull-requests: write', 'checks: read']);
    const expressions = [...text.matchAll(/\$\{\{\s*([^}]+?)\s*\}\}/g)].map(match => match[1]).sort();
    assert.deepEqual(expressions, ['github.token', 'secrets.CHEERBOOK_APP_PRIVATE_KEY', 'vars.CHEERBOOK_APP_ID']);
    assert.deepEqual(
      [...new Set([...text.matchAll(/github\.event\.[\w.]+/g)].map(match => match[0]))].sort(),
      ['github.event.workflow_run.conclusion', 'github.event.workflow_run.event', 'github.event.workflow_run.path'],
      'Limit event data to the run'
    );
    expectAll
      .match(text, /^ {8}run: node tools\/update-branches\.js$/m)
      .doesNotMatch(text, /git push|head_sha|head_branch/);
  })
  .from(
    'the program only updates branches through the API and never merges, approves or writes statuses',
    () => require('./fixtures/source.cjs').flat(repoText('tools/update-branches.js')),
    source => {
      assert.match(source, /\/update-branch`, \{ expected_head_sha: head \}/);
      assert.doesNotMatch(
        source,
        /\/merge`|\/statuses\/|\/reviews|cheerbook approve|child_process|execSync|require\('node:fs'\)/
      );
      expectAll
        .match(source, /permissions: \{ contents: 'write', pull_requests: 'write' \}/)
        .doesNotMatch(source, /updated_at/, 'no time any comment can move');
    }
  );
