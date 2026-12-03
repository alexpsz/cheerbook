'use strict';
// The robot that brings contributions waiting for automatic merge up to date with main:
// tools/update-branches.js decides, .github/workflows/update-branches.yml runs it. Synthetic
// accounts, files and pull requests only; nothing here reads this repository's cheers/ or mix/.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const robot = require('../tools/update-branches');

const ROOT = path.join(__dirname, '..');
const OWNER = 1, REPO = 500, FORK = 900;
const NOW = Date.parse('2026-12-03T12:00:00Z');
const sha = n => String(n).padStart(40, 'a').slice(-40).replace(/[^0-9a-f]/g, 'b');
const added = filename => ({ filename, status: 'added' });

function pull(number, overrides = {}) {
  return {
    number, state: 'open', draft: false, mergeable: true, changed_files: 1,
    user: { id: 77, login: 'cheerbook-submissions[bot]' },
    base: { ref: 'main', sha: sha(1) },
    head: { sha: sha(1000 + number), ref: `submission/${number}`, repo: { id: REPO } },
    updated_at: '2026-12-03T09:00:00Z',
    ...overrides,
  };
}
const compare = (behind, files = [added('cheers/合成组合/合成曲目/作者甲.cheer.json')]) => ({ behind_by: behind, files });
const entry = (p, c = compare(1), check = null) => ({ pull: p, compare: c, check });
const plan = entries => robot.plan({ entries, branch: 'main', ownerId: OWNER, repoId: REPO, now: NOW });

test('only contributions that would merge on their own are candidates', () => {
  const ok = robot.candidate({ pull: pull(5), compare: compare(2), branch: 'main', ownerId: OWNER, repoId: REPO });
  assert.equal(ok.eligible, true);
  assert.equal(ok.behind, true);
  const no = (p, c = compare(1)) => robot.candidate({ pull: p, compare: c, branch: 'main', ownerId: OWNER, repoId: REPO });
  assert.equal(no(pull(5, { draft: true })).eligible, false);
  assert.equal(no(pull(5, { state: 'closed' })).eligible, false);
  assert.equal(no(pull(5, { base: { ref: 'other', sha: sha(1) } })).eligible, false);
  assert.match(no(pull(5, { user: { id: OWNER, login: 'synthetic-maintainer' } })).reason, /维护者/);
  // Modifying, renaming or removing a file, or touching anything else, needs a person.
  assert.equal(no(pull(5), compare(1, [{ filename: 'cheers/合成组合/合成曲目/作者甲.cheer.json', status: 'modified' }])).eligible, false);
  assert.equal(no(pull(5), compare(1, [added('mix/proposals/合成.mix.json')])).eligible, false);
  assert.equal(no(pull(5), compare(1, [added('.github/workflows/check.yml')])).eligible, false);
  // The file list must be complete.
  assert.equal(no(pull(5, { changed_files: 2 })).eligible, false);
  assert.equal(no(pull(5), { files: [] }).eligible, false);
  assert.equal(no(pull(5, { head: { sha: 'not-a-sha', repo: { id: REPO } } })).eligible, false);
});

test('only the submission service\'s own branches in this repository are updated', () => {
  const skip = head => robot.basicSkip({ pull: pull(5, { head }), branch: 'main', ownerId: OWNER, repoId: REPO });
  assert.equal(skip({ sha: sha(77), ref: 'submission/abc', repo: { id: REPO } }), null);
  assert.match(skip({ sha: sha(77), ref: 'submission/abc', repo: { id: FORK } }), /其他仓库/);
  assert.match(robot.basicSkip({ pull: pull(5, { head: { sha: sha(77), ref: 'submission/abc', repo: { id: FORK } }, maintainer_can_modify: true }), branch: 'main', ownerId: OWNER, repoId: REPO }), /其他仓库/);
  assert.match(skip({ sha: sha(77), ref: 'submission/abc', repo: null }), /其他仓库/);
  assert.match(skip({ sha: sha(77), ref: 'feature', repo: { id: REPO } }), /submission\//);
  assert.match(skip({ sha: sha(77), repo: { id: REPO } }), /submission\//);
});

test('the oldest contribution that is behind is updated first, the rest wait their turn', () => {
  const result = plan([entry(pull(9)), entry(pull(7)), entry(pull(8))]);
  assert.deepEqual(result.update, [7, 8, 9]);
  assert.deepEqual(result.busy, []);
});

test('nothing is updated while a contribution that was brought up to date is still being checked or merged', () => {
  const recent = pull(3, { updated_at: '2026-12-03T11:50:00Z' });
  for (const check of [null, { status: 'queued', conclusion: null }, { status: 'in_progress', conclusion: null }, { status: 'completed', conclusion: 'success' }]) {
    const result = plan([entry(recent, compare(0), check), entry(pull(7))]);
    assert.deepEqual(result.update, [], JSON.stringify(check));
    assert.deepEqual(result.busy, [3]);
    assert.deepEqual(result.waiting, [7]);
  }
  // A running check counts from when it started, not from when the pull request last changed.
  const started = { status: 'in_progress', conclusion: null, started_at: '2026-12-03T11:55:00Z' };
  assert.deepEqual(plan([entry(pull(3), compare(0), started), entry(pull(7))]).busy, [3]);
  // A check stuck in the queue (a broken runner) stops holding back the queue after the window.
  const stuck = plan([entry(pull(3), compare(0), { status: 'queued', conclusion: null }), entry(pull(7))]);
  assert.deepEqual(stuck.stale, [3]);
  assert.deepEqual(stuck.update, [7]);
});

test('an up-to-date contribution that failed or stalled does not hold back the queue', () => {
  const failed = plan([entry(pull(3, { updated_at: '2026-12-03T11:59:00Z' }), compare(0), { status: 'completed', conclusion: 'failure' }), entry(pull(7))]);
  assert.deepEqual(failed.update, [7]);
  assert.deepEqual(failed.stale, [3]);
  const stalled = plan([entry(pull(3), compare(0), { status: 'completed', conclusion: 'success' }), entry(pull(7))]);
  assert.deepEqual(stalled.update, [7]);
  assert.deepEqual(stalled.stale, [3]);
  assert.equal(robot.inFlight({ pull: pull(3, { updated_at: new Date(NOW - robot.IN_FLIGHT_MS + 1000).toISOString() }), check: null }, NOW), true);
  assert.equal(robot.inFlight({ pull: pull(3, { updated_at: new Date(NOW - robot.IN_FLIGHT_MS - 1000).toISOString() }), check: null }, NOW), false);
  assert.equal(robot.inFlight({ pull: pull(3, { updated_at: 'never' }), check: null }, NOW), false);
});

test('conflicts are skipped with a comment, failed checks without one, and others are never touched', () => {
  const result = plan([
    entry(pull(4, { mergeable: false })),
    entry(pull(5), compare(1), { status: 'completed', conclusion: 'failure' }),
    entry(pull(6, { draft: true })),
    entry(pull(8, { user: { id: OWNER, login: 'synthetic-maintainer' } })),
    entry(pull(9, { mergeable: null })),
  ]);
  assert.deepEqual(result.update, [9], 'unknown mergeability is tried; GitHub refuses a conflicting update');
  const skipped = Object.fromEntries(result.skipped.map(item => [item.number, item]));
  assert.equal(skipped[4].comment, true);
  assert.equal(skipped[4].conflict, true);
  assert.equal(skipped[5].comment, false);
  assert.equal(skipped[6].comment, false);
  assert.equal(skipped[8].comment, false);
});

test('an up-to-date contribution needs no update, so a second run does nothing new', () => {
  const first = plan([entry(pull(7))]);
  assert.deepEqual(first.update, [7]);
  const after = plan([entry(pull(7, { updated_at: '2026-12-03T11:59:30Z' }), compare(0))]);
  assert.deepEqual(after.update, []);
  assert.deepEqual(after.busy, [7]);
  assert.deepEqual(plan([]).update, []);
});

test('the queue stops when the App may not update any branch', () => {
  assert.equal(robot.stopsQueue(403, ''), true);
  assert.equal(robot.stopsQueue(401, ''), true);
  assert.equal(robot.stopsQueue(422, 'refusing to allow a GitHub App to create or update workflow `.github/workflows/x.yml` without `workflows` permission'), true);
  assert.equal(robot.stopsQueue(422, 'merge conflict between base and head'), false);
  assert.equal(robot.stopsQueue(404, ''), false);
});

test('only the latest "check" run from GitHub Actions counts', () => {
  assert.equal(robot.latestCheck([]), null);
  assert.deepEqual(robot.latestCheck([
    { id: 1, name: 'check', app: { slug: 'github-actions' }, status: 'completed', conclusion: 'failure' },
    { id: 3, name: 'check', app: { slug: 'someone-else' }, status: 'completed', conclusion: 'success' },
    { id: 2, name: 'check', app: { slug: 'github-actions' }, status: 'in_progress', conclusion: null },
    { id: 4, name: 'policy', app: { slug: 'github-actions' }, status: 'completed', conclusion: 'success' },
  ]), { status: 'in_progress', conclusion: null, started_at: undefined });
});

test('each comment is left once per commit and only counts when the workflow wrote it', () => {
  const marker = robot.commentMarker('conflict', sha(5));
  const body = robot.conflictComment('main', sha(5));
  assert.ok(body.startsWith(marker));
  assert.equal(robot.hasComment([{ user: { login: 'github-actions[bot]' }, body }], marker), true);
  assert.equal(robot.hasComment([{ user: { login: 'fan-a' }, body }], marker), false, 'a copied marker does not silence the robot');
  assert.equal(robot.hasComment([{ user: { login: 'github-actions[bot]' }, body: robot.conflictComment('main', sha(6)) }], marker), false);
  assert.match(robot.failedComment('main', sha(5), 422), /HTTP 422/);
  assert.match(robot.failedComment('main', sha(5), 'x'), /HTTP 0/);
});

test('the App token request is signed as GitHub expects', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwt = robot.appJwt(12345, privateKey.export({ type: 'pkcs1', format: 'pem' }), 1_800_000_000);
  const [header, payload, signature] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url')), { alg: 'RS256', typ: 'JWT' });
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  assert.deepEqual(claims, { iat: 1_800_000_000 - 60, exp: 1_800_000_000 + 540, iss: '12345' });
  assert.ok(claims.exp - claims.iat <= 600, 'GitHub accepts at most ten minutes');
  assert.ok(crypto.verify('RSA-SHA256', Buffer.from(header + '.' + payload), publicKey, Buffer.from(signature, 'base64url')));
  assert.throws(() => robot.appJwt('12a', privateKey, 0), /编号/);
  assert.throws(() => robot.appJwt('', privateKey, 0), /编号/);
});

// One run against a fake GitHub API

function fakeGitHub({ pulls, details = {}, compares = {}, checks = {}, comments = {}, update = () => 202 }) {
  const calls = [];
  const reply = (status, data) => ({ status, text: async () => JSON.stringify(data) });
  const fetch = async (url, init) => {
    const path = url.replace('https://api.github.com', '').replace(/[?&]per_page=100&page=1$/, '');
    const method = init.method;
    calls.push({ method, path, auth: init.headers.authorization, body: init.body ? JSON.parse(init.body) : undefined });
    if (path === '/repos/synthetic/cheerbook') return reply(200, { id: REPO, default_branch: 'main', owner: { id: OWNER } });
    if (path === '/repos/synthetic/cheerbook/commits/main') return reply(200, { sha: sha(1) });
    if (path === '/repos/synthetic/cheerbook/pulls?state=open&base=main') return reply(200, pulls);
    let match;
    if ((match = path.match(/^\/repos\/synthetic\/cheerbook\/pulls\/(\d+)$/))) return reply(200, details[match[1]] || pulls.find(p => p.number === Number(match[1])));
    if ((match = path.match(/\/compare\/[0-9a-f]+\.\.\.([0-9a-f]+)$/))) return reply(200, compares[match[1]] || compare(1));
    if ((match = path.match(/\/commits\/([0-9a-f]+)\/check-runs/))) return reply(200, { check_runs: checks[match[1]] || [] });
    if ((match = path.match(/\/issues\/(\d+)\/comments$/))) return method === 'GET' ? reply(200, comments[match[1]] || []) : reply(201, {});
    if (path === '/repos/synthetic/cheerbook/installation') return reply(200, { id: 42 });
    if (path === '/app/installations/42/access_tokens') return reply(201, { token: 'synthetic-installation-token' });
    if ((match = path.match(/\/pulls\/(\d+)\/update-branch$/))) {
      const status = update(Number(match[1]));
      return reply(status, status === 202 ? {} : { message: status === 422 ? 'refusing to allow a GitHub App to create or update workflow without workflows permission' : 'no' });
    }
    return reply(404, { message: 'Not Found' });
  };
  return { fetch, calls };
}

const KEY = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' });
const ENV = { GITHUB_REPOSITORY: 'synthetic/cheerbook', GITHUB_TOKEN: 'synthetic-workflow-token', APP_ID: '7', APP_PRIVATE_KEY: KEY };
const runWith = (github, env = ENV) => {
  const printed = [];
  return robot.run({ env, fetch: github.fetch, now: () => NOW, log: text => printed.push(text) }).then(
    summary => ({ summary, printed: printed.join('\n') }),
    error => ({ error, printed: printed.join('\n') }));
};

test('a run updates the oldest contribution with the App token and stops there', async () => {
  const github = fakeGitHub({ pulls: [pull(9), pull(7)] });
  const { summary, printed } = await runWith(github);
  const updates = github.calls.filter(call => call.path.endsWith('/update-branch'));
  assert.deepEqual(updates.map(call => [call.path, call.auth, call.body]), [
    ['/repos/synthetic/cheerbook/pulls/7/update-branch', 'Bearer synthetic-installation-token', { expected_head_sha: pull(7).head.sha }]]);
  const token = github.calls.find(call => call.path.endsWith('/access_tokens'));
  assert.deepEqual(token.body, { repositories: ['cheerbook'], permissions: { contents: 'write', pull_requests: 'write' } });
  assert.match(token.auth, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  for (const call of github.calls.filter(call => call.method === 'POST' && call.path.includes('/issues/'))) assert.equal(call.auth, 'Bearer synthetic-workflow-token');
  assert.ok(summary.some(line => line.includes('#7 已更新')));
  assert.doesNotMatch(printed, /synthetic-installation-token|synthetic-workflow-token|PRIVATE KEY/);
});

test('without the App settings a run only reports what it would update', async () => {
  const github = fakeGitHub({ pulls: [pull(7)] });
  const { summary } = await runWith(github, { ...ENV, APP_ID: '', APP_PRIVATE_KEY: '' });
  assert.equal(github.calls.some(call => call.path.endsWith('/update-branch') || call.path.includes('/app/')), false);
  assert.ok(summary.some(line => line.includes('CHEERBOOK_APP_ID')));
});

test('a refused update moves on to the next contribution, or stops when no update can succeed', async () => {
  const moveOn = fakeGitHub({ pulls: [pull(7), pull(8)], update: number => (number === 7 ? 404 : 202) });
  await runWith(moveOn);
  assert.deepEqual(moveOn.calls.filter(call => call.path.endsWith('/update-branch')).map(call => call.path.split('/')[5]), ['7', '8']);
  assert.ok(moveOn.calls.some(call => call.method === 'POST' && call.path.endsWith('/issues/7/comments') && call.body.body.includes('failed')));

  const stop = fakeGitHub({ pulls: [pull(7), pull(8)], update: () => 422 });
  const { summary } = await runWith(stop);
  assert.deepEqual(stop.calls.filter(call => call.path.endsWith('/update-branch')).map(call => call.path.split('/')[5]), ['7']);
  assert.ok(summary.some(line => line.includes('本次停止')));

  // A conflict GitHub found only when asked to update gets the conflict comment, not "failed".
  const conflicted = fakeGitHub({ pulls: [pull(7), pull(8)], update: number => (number === 7 ? 422 : 202) });
  let reads = 0;
  const base = conflicted.fetch;
  const fetch = async (url, init) => {
    if (/\/pulls\/7$/.test(url) && ++reads === 2) return { status: 200, text: async () => JSON.stringify(pull(7, { mergeable: false })) };
    return base(url, init);
  };
  const printed = [];
  await robot.run({ env: ENV, fetch, now: () => NOW, log: text => printed.push(text) });
  const posted = conflicted.calls.filter(call => call.method === 'POST' && call.path.includes('/issues/'));
  assert.equal(posted.length, 1);
  assert.match(posted[0].body.body, /conflict/);
  assert.deepEqual(conflicted.calls.filter(call => call.path.endsWith('/update-branch')).map(call => call.path.split('/')[5]), ['7', '8']);
});

test('a contribution whose head moved during the update is left alone, and so is the rest of the queue', async () => {
  const github = fakeGitHub({ pulls: [pull(7), pull(8)], update: () => 422 });
  let reads = 0;
  const fetch = async (url, init) => {
    if (/\/pulls\/7$/.test(url) && ++reads === 2) return { status: 200, text: async () => JSON.stringify(pull(7, { head: { ...pull(7).head, sha: sha(4242) } })) };
    return github.fetch(url, init);
  };
  const printed = [];
  const summary = await robot.run({ env: ENV, fetch, now: () => NOW, log: text => printed.push(text) });
  assert.equal(github.calls.filter(call => call.path.endsWith('/update-branch')).length, 1);
  assert.equal(github.calls.some(call => call.method === 'POST' && call.path.includes('/issues/')), false);
  assert.ok(summary.some(line => line.includes('已有新的提交')));
});

test('a failing run still prints what it found', async () => {
  const github = fakeGitHub({ pulls: [pull(7)] });
  const fetch = async (url, init) => (url.endsWith('/installation') ? { status: 404, text: async () => '{"message":"Not Found"}' } : github.fetch(url, init));
  const printed = [];
  await assert.rejects(robot.run({ env: ENV, fetch, now: () => NOW, log: text => printed.push(text) }), /HTTP 404/);
  assert.match(printed.join('\n'), /默认分支 main 当前提交/);
  assert.match(printed.join('\n'), /取不到投稿 App 的令牌/);
});

test('a conflict known in advance is commented once per commit and not updated', async () => {
  const conflicted = pull(7, { mergeable: false });
  const already = { 7: [{ user: { login: 'github-actions[bot]' }, body: robot.conflictComment('main', conflicted.head.sha) }] };
  const once = fakeGitHub({ pulls: [conflicted], comments: already });
  await runWith(once);
  assert.equal(once.calls.some(call => call.method === 'POST'), false);
  const first = fakeGitHub({ pulls: [conflicted] });
  await runWith(first);
  assert.equal(first.calls.filter(call => call.method === 'POST' && call.path.endsWith('/issues/7/comments')).length, 1);
  assert.equal(first.calls.some(call => call.path.endsWith('/update-branch')), false);
});

// The workflow

const text = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'update-branches.yml'), 'utf8');
const pins = source => [...source.matchAll(/uses: (\S+)/g)].map(match => match[1]);

test('the workflow starts after a merge, a push to main, on a schedule or by hand, never from a pull request', () => {
  const triggers = text.slice(text.indexOf('\non:\n'), text.indexOf('\npermissions:'));
  assert.match(triggers, /workflow_run:\n {4}workflows: \[自动合并\]\n {4}types: \[completed\]/);
  assert.match(triggers, /push:\n {4}branches: \[main\]/);
  assert.match(triggers, /schedule:/);
  assert.match(triggers, /workflow_dispatch:/);
  assert.doesNotMatch(text, /^\s+pull_request(_target)?:/m);
  assert.doesNotMatch(text, /issue_comment/);
  assert.match(text, /^permissions: \{\}$/m);
  assert.match(text, /^ {4}if: >-\n {6}github\.ref == 'refs\/heads\/main' &&\n {6}\(github\.event_name != 'workflow_run' \|\| github\.event\.workflow_run\.conclusion != 'skipped'\)$/m);
  assert.match(text, /^concurrency:\n {2}group: cheerbook-update-branches\n {2}cancel-in-progress: false$/m);
});

test('the workflow runs only main\'s code, keeps no token in the checkout and cannot write contents itself', () => {
  const allowed = new Set(pins(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'check.yml'), 'utf8')));
  assert.ok(pins(text).length >= 2);
  for (const use of pins(text)) assert.ok(allowed.has(use), use);
  assert.match(text, /ref: main\n {10}persist-credentials: false/);
  const permissions = text.slice(text.indexOf('    permissions:\n') + 17, text.indexOf('    steps:')).trim().split('\n').map(line => line.trim());
  assert.deepEqual(permissions, ['contents: read', 'pull-requests: write', 'checks: read']);
  const expressions = [...text.matchAll(/\$\{\{\s*([^}]+?)\s*\}\}/g)].map(match => match[1]).sort();
  assert.deepEqual(expressions, ['github.token', 'secrets.CHEERBOOK_APP_PRIVATE_KEY', 'vars.CHEERBOOK_APP_ID']);
  // The only event data read is the finished run's conclusion, in the job condition.
  assert.deepEqual([...text.matchAll(/github\.event\.[\w.]+/g)].map(match => match[0]), ['github.event.workflow_run.conclusion']);
  assert.match(text, /^ {8}run: node tools\/update-branches\.js$/m);
  assert.doesNotMatch(text, /git push|head_sha|head_branch/);
});

test('the program only updates branches through the API and never merges, approves or writes statuses', () => {
  const source = fs.readFileSync(path.join(ROOT, 'tools', 'update-branches.js'), 'utf8');
  assert.match(source, /\/update-branch`, \{ expected_head_sha: head \}/);
  assert.doesNotMatch(source, /\/merge`|\/statuses\/|\/reviews|cheerbook approve|child_process|execSync|require\('node:fs'\)/);
  assert.match(source, /permissions: \{ contents: 'write', pull_requests: 'write' \}/);
});
