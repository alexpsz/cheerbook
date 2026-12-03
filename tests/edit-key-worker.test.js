'use strict';
// Edit keys (worker/editkey.js): a new accountless submission records the hash of the key the
// editor sent, once per pull request; a later change that brings it is marked on its PR as the original
// author's own only when that PR added the file now on main. It stays a change for the maintainer to merge.
// Synthetic songs and keys only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync } = require('node:crypto');

const worker = import('../worker/index.js');
const editkey = import('../worker/editkey.js');
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs1', format: 'pem' });
const origin = 'https://cheerbook.kozueginko.com';
const KEY = 'cbk1_' + 'A'.repeat(43), OTHER = 'cbk1_' + 'B'.repeat(43);
const PATH = 'cheers/合成团/合成星/投稿昵称.cheer.json';

function memoryKV() {
  const map = new Map();
  return { map, get: async (name, type) => (map.has(name) ? (type === 'json' ? JSON.parse(map.get(name)) : map.get(name)) : null),
    put: async (name, value) => { map.set(name, value); } };
}
const env = kv => ({
  TURNSTILE_SITE_KEY: 'synthetic-site', TURNSTILE_SECRET: 'synthetic-secret', GITHUB_APP_ID: '12',
  GITHUB_INSTALLATION_ID: '34', GITHUB_PRIVATE_KEY: pem, SUBMISSION_RATE_LIMITER: { limit: async () => ({ success: true }) },
  ...(kv ? { SUBMISSION_KV: kv } : {}),
});
const song = { title: '合成星', artist: '合成团', duration: 66 };
const chart = (note = '') => ({
  format: 'liveglow-cheer', version: 1, song, events: [],
  credits: { authors: [{ name: '时间轴作者' }], permission: 'original', sources: [{ kind: 'self' }], ...(note ? { note } : {}) },
});
const request = payload => new Request(origin + '/api/submissions', { method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: origin, 'CF-Connecting-IP': '192.0.2.1' }, body: JSON.stringify(payload) });
const base = { token: 'synthetic', nickname: '投稿昵称', rightsConfirmed: true };
const resp = (data = {}, status = 200) => Response.json(data, { status });
const sha = n => String(n).repeat(40).slice(0, 40);

/**
 * GitHub as the submission flow sees it. Each branch gets its own PR, numbered from `first`. `original`
 * is the file on main; `history` is main's commits that touched it, newest first, each
 * { sha, status, pulls: [{ number, merged_at }] }. `fail` makes history reads answer 503. `moved` is main's
 * history after main has moved on (to commit sha(5)): the branch is then built on sha(5), and only a history read
 * at that commit sees `moved`; a read of the moving name `main` still sees the old `history`.
 */
function github({ original = null, history = [], first = 42, fail = false, moved = null, interrupt = false } = {}) {
  const state = { prs: new Map(), next: first, historyAt: [], moved };
  const refs = new Map(), commits = new Map();
  async function fetcher(address, init = {}) {
    const head = state.moved ? sha(5) : sha(1);
    const url = new URL(address), api = url.pathname;
    if (url.hostname === 'challenges.cloudflare.com') return resp({ success: true, hostname: 'cheerbook.kozueginko.com', action: 'submit_chart' });
    if (url.hostname === 'lrclib.net') return resp({}, 404);
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    if (api === '/app/installations/34/access_tokens') return resp({ token: 'temporary' }, 201);
    const route = api.slice('/repos/alexpsz/cheerbook'.length);
    if (route === '/commits') {
      if (fail) return resp({}, 503);
      assert.equal(url.searchParams.get('path'), PATH);
      state.historyAt.push(url.searchParams.get('sha'));
      const seen = state.moved && url.searchParams.get('sha') === head ? state.moved : history;
      return resp(seen.map(entry => ({ sha: entry.sha })));
    }
    const commit = /^\/commits\/([a-f\d]{40})(\/pulls)?$/.exec(route);
    if (commit) {
      const entry = [...(state.moved || []), ...history].find(item => item.sha === commit[1]);
      if (commit[2]) return resp((entry.pulls || []).map(pr => ({ base: { ref: 'main' }, ...pr })));
      return resp({ files: [{ filename: PATH, status: entry.status }] });
    }
    if (route === '/pulls' && !body) {
      const head = url.searchParams.get('head').split(':')[1];
      return resp(state.prs.has(head) ? [state.prs.get(head)] : []);
    }
    if (route === '/branches/main') return resp({ commit: { sha: head, commit: { tree: { sha: sha(2) } } } });
    if (route.startsWith('/contents/')) return original ? resp({ type: 'file', encoding: 'base64', content: Buffer.from(original).toString('base64') }) : resp({}, 404);
    if (route === '/git/trees') return resp({ sha: sha(3) }, 201);
    if (route === '/git/commits' && body) {
      const id = createHash('sha1').update(init.body).digest('hex');
      commits.set(id, { tree: { sha: body.tree }, parents: body.parents.map(sha => ({ sha })) });
      return resp({ sha: id }, 201);
    }
    if (route === '/git/refs') {
      if (refs.has(body.ref)) return resp({}, 422);
      refs.set(body.ref, body.sha);
      return resp({}, 201);
    }
    if (route.startsWith('/git/ref/')) return resp({ object: { sha: refs.get('refs/' + route.slice('/git/ref/'.length)) } });
    if (route === '/compare/' + sha(1) + '...' + sha(5)) return resp({ merge_base_commit: { sha: sha(1) } });
    if (route === '/git/commits/' + sha(1)) return resp({ tree: { sha: sha(2) } });
    if (route.startsWith('/git/commits/')) return resp(commits.get(route.split('/').pop()));
    if (route === '/pulls' && body) {
      if (interrupt) {
        interrupt = false;
        return resp({}, 502);
      }
      const pr = { ...body, head: { ref: body.head, repo: { full_name: 'alexpsz/cheerbook' } }, base: { ref: 'main' }, number: state.next++ };
      state.prs.set(body.head, pr);
      return resp(pr, 201);
    }
    throw new Error('unexpected upstream call: ' + api);
  }
  return { state, fetcher, last: () => [...state.prs.values()].at(-1) };
}

async function send(g, kv, payload) {
  const { handle } = await worker;
  const response = await handle(request({ ...base, ...payload }), env(kv), g.fetcher);
  return { status: response.status, json: await response.json() };
}
const newFile = key => ({ chart: JSON.stringify(chart()), ...(key ? { editKey: key } : {}) });
const original = JSON.stringify({ ...chart(), submittedBy: { name: '投稿昵称' } });
const change = (key, note = '改了时间') => ({ chart: JSON.stringify(chart(note)), ...(key ? { editKey: key } : {}),
  target: { path: PATH, sha256: createHash('sha256').update(original).digest('hex') } });
// main's history when PR `pr` added the file, after any newer commits in `newer`.
const addedBy = (pr, newer = []) => [...newer, { sha: sha('a'), status: 'added', pulls: [{ number: pr, merged_at: '2026-12-01T00:00:00Z' }] }];

test('each keyed new file is recorded once, under its own pull request, as a hash only', async () => {
  const { keyHash, recordName } = await editkey;
  const kv = memoryKV(), g = github();
  for (let i = 0; i < 2; i++) assert.deepEqual((await send(g, kv, newFile(KEY))).json, { url: 'https://github.com/alexpsz/cheerbook/pull/42', editKey: 'registered' });
  // Another key gets its own branch, so its own PR and its own record; neither touches the other.
  assert.deepEqual((await send(g, kv, newFile(OTHER))).json, { url: 'https://github.com/alexpsz/cheerbook/pull/43', editKey: 'registered' });
  assert.equal(JSON.parse(kv.map.get(recordName(PATH, 42))).h, keyHash(KEY));
  assert.equal(JSON.parse(kv.map.get(recordName(PATH, 43))).h, keyHash(OTHER));
  assert.equal(kv.map.size, 2);
  assert.ok(![...kv.map.values()].some(value => value.includes(KEY) || value.includes(OTHER)), 'the key itself is never stored');
});

test('resubmitting someone else\'s file with another key, or none, opens its own PR and leaves theirs alone', async () => {
  const { keyHash, recordName } = await editkey;
  const kv = memoryKV(), g = github();
  await send(g, kv, newFile(KEY));
  assert.equal((await send(g, kv, newFile(OTHER))).json.url, 'https://github.com/alexpsz/cheerbook/pull/43');
  assert.equal(JSON.parse(kv.map.get(recordName(PATH, 42))).h, keyHash(KEY));
  assert.equal((await send(g, kv, newFile())).json.url, 'https://github.com/alexpsz/cheerbook/pull/44');
  assert.equal(kv.map.size, 2);
});

test('many concurrent candidates for one path all keep their records, and an early one can still be the author', async () => {
  const kv = memoryKV(), g = github();
  const keys = Array.from({ length: 10 }, (_, i) => 'cbk1_' + String.fromCharCode(65 + i).repeat(43));
  const answers = await Promise.all(keys.map(key => send(g, kv, newFile(key))));
  assert.ok(answers.every(answer => answer.json.editKey === 'registered'));
  assert.equal(kv.map.size, 10);
  // The maintainer merges the first of the ten.
  const firstPR = Number(answers[0].json.url.split('/').pop());
  assert.equal((await send(github({ original, history: addedBy(firstPR), first: 90 }), kv, change(keys[0]))).json.editKey, 'verified');
  assert.equal((await send(github({ original, history: addedBy(firstPR), first: 90 }), kv, change(keys[9]))).json.editKey, 'unverified');
});

test('a change with the key of the PR that added the file on main is marked, and stays a change', async () => {
  const kv = memoryKV();
  await send(github(), kv, newFile(KEY));
  const g = github({ original, history: addedBy(42, [{ sha: sha('b'), status: 'modified' }]), first: 77 });
  const { status, json } = await send(g, kv, change(KEY));
  assert.equal(status, 201);
  assert.deepEqual(json, { url: 'https://github.com/alexpsz/cheerbook/pull/77', editKey: 'verified' });
  assert.match(g.last().title, /原作者本人/);
  assert.match(g.last().body, /编辑钥匙已核对/);
  assert.match(g.last().body, /人工合并/);
});

test('after a takedown, a file added again at the same path without a key is nobody\'s old key', async () => {
  const kv = memoryKV();
  await send(github(), kv, newFile(KEY));
  // #42 added it, a takedown removed it, then #60 (no key, e.g. a GitHub PR) added it again.
  const history = [{ sha: sha('c'), status: 'added', pulls: [{ number: 60, merged_at: '2026-12-02T00:00:00Z' }] },
    { sha: sha('b'), status: 'removed' }, ...addedBy(42)];
  const g = github({ original, history, first: 77 });
  assert.equal((await send(g, kv, change(KEY))).json.editKey, 'unverified');
  assert.doesNotMatch(g.last().title, /原作者本人/);
});

test('no mark when the origin cannot be told: by hand, renamed in, unmerged, two PRs, history too long', async () => {
  const kv = memoryKV();
  await send(github(), kv, newFile(KEY));
  for (const history of [
    [{ sha: sha('a'), status: 'added', pulls: [] }],
    [{ sha: sha('a'), status: 'renamed', pulls: [{ number: 42, merged_at: '2026-12-01T00:00:00Z' }] }],
    [{ sha: sha('a'), status: 'added', pulls: [{ number: 42, merged_at: null }] }],
    [{ sha: sha('a'), status: 'added', pulls: [{ number: 42, merged_at: '2026-12-01T00:00:00Z' }, { number: 50, merged_at: '2026-12-01T00:00:00Z' }] }],
    Array.from({ length: 3 }, (_, i) => ({ sha: sha(5 + i), status: 'modified' })),
  ]) {
    assert.equal((await send(github({ original, history, first: 77 }), kv, change(KEY))).json.editKey, 'unverified', JSON.stringify(history));
  }
});

test('a different key, no store, no key, or GitHub failing: the change still goes through unmarked', async () => {
  const kv = memoryKV();
  await send(github(), kv, newFile(KEY));
  const wrong = github({ original, history: addedBy(42), first: 77 });
  assert.equal((await send(wrong, kv, change(OTHER))).json.editKey, 'unverified');
  assert.match(wrong.last().body, /未能核对/);
  const noStore = github({ original, history: addedBy(42), first: 77 });
  assert.equal((await send(noStore, null, change(KEY))).json.editKey, 'unavailable');
  assert.doesNotMatch(noStore.last().body, /编辑钥匙/);
  const noKey = github({ original, history: addedBy(42), first: 77 });
  assert.equal((await send(noKey, kv, change(null))).json.editKey, undefined);
  assert.doesNotMatch(noKey.last().body, /编辑钥匙/);
  const busy = github({ original, history: addedBy(42), first: 77, fail: true });
  const answer = await send(busy, kv, change(KEY));
  assert.equal(answer.status, 201);
  assert.equal(answer.json.editKey, 'unavailable');
  assert.doesNotMatch(busy.last().title, /原作者本人/);
});

test('a retry answers what the open PR was told when it was opened, even if the store changed since', async () => {
  const kv = memoryKV();
  await send(github(), kv, newFile(KEY));
  const g = github({ original, history: addedBy(42), first: 77 });
  // First attempt: the store is down, so the PR is opened without a mark.
  const down = { get: async () => { throw new Error('KV down'); }, put: async () => { throw new Error('KV down'); } };
  assert.equal((await send(g, down, change(KEY))).json.editKey, 'unavailable');
  // The retry finds that PR; with the store back it must not claim a mark the PR does not carry, and says
  // only that the outcome cannot be read back. It finds the PR before reading any history.
  const reads = g.state.historyAt.length;
  assert.equal((await send(g, kv, change(KEY))).json.editKey, 'unknown');
  assert.equal(g.state.historyAt.length, reads, 'a retry that finds its PR reads no history');
  assert.doesNotMatch(g.last().title, /原作者本人/);
  assert.equal(g.state.prs.size, 1);
  // A PR opened with the store up keeps its own answer on retry.
  const h = github({ original, history: addedBy(42), first: 88 });
  assert.equal((await send(h, kv, change(KEY, '另一处修改'))).json.editKey, 'verified');
  assert.equal((await send(h, kv, change(KEY, '另一处修改'))).json.editKey, 'verified');
  assert.equal(h.state.prs.size, 1);
});

test('a malformed key is refused before GitHub with its own code', async () => {
  for (const editKey of ['cbk1_short', 'x'.repeat(48), 42, { key: KEY }]) {
    const g = github();
    const { status, json } = await send(g, memoryKV(), { chart: JSON.stringify(chart()), editKey });
    assert.equal(status, 422);
    assert.equal(json.code, 'editKeyInvalid');
    assert.equal(g.state.prs.size, 0);
  }
});

test('without the store a new file still stands; a failing store says unavailable', async () => {
  assert.deepEqual((await send(github(), null, newFile(KEY))).json, { url: 'https://github.com/alexpsz/cheerbook/pull/42', editKey: 'unavailable' });
  const down = { get: async () => { throw new Error('KV down'); }, put: async () => { throw new Error('KV down'); } };
  assert.equal((await send(github(), down, newFile(KEY))).json.editKey, 'unavailable');
  assert.deepEqual((await send(github(), memoryKV(), newFile())).json, { url: 'https://github.com/alexpsz/cheerbook/pull/42' });
});

test('the author check reads main at the very commit the change is built on', async () => {
  const kv = memoryKV();
  await send(github(), kv, newFile(KEY));
  // Read by the moving name, main still shows #42 adding the file; but by the time the branch is built, main
  // (sha(5)) has had it taken down and added again, byte for byte, by #60 without a key.
  const moved = [{ sha: sha('d'), status: 'added', pulls: [{ number: 60, merged_at: '2026-12-02T00:00:00Z' }] },
    { sha: sha('e'), status: 'removed' }, ...addedBy(42)];
  const g = github({ original, history: addedBy(42), moved, first: 77 });
  assert.equal((await send(g, kv, change(KEY))).json.editKey, 'unverified');
  assert.doesNotMatch(g.last().title, /原作者本人/);
  assert.deepEqual([...new Set(g.state.historyAt)], [sha(5)]);
  // On a main that stays put the same key is the author's, read at that commit too.
  const still = github({ original, history: addedBy(42), first: 88 });
  assert.equal((await send(still, kv, change(KEY))).json.editKey, 'verified');
  assert.deepEqual([...new Set(still.state.historyAt)], [sha(1)]);
});

for (const [scenario, key, readded, verdict] of [
  ['key belongs only to the later addition', OTHER, true, 'unverified'],
  ['key belongs only to the original addition', KEY, true, 'unverified'],
  ['same addition after main advances', KEY, false, 'verified'],
]) {
  test('retry on an interrupted branch: ' + scenario, async () => {
    const kv = memoryKV(), additions = github();
    await send(additions, kv, newFile(KEY));   // PR #42
    await send(additions, kv, newFile(OTHER)); // PR #43
    const history = addedBy(42);
    const g = github({ original, history, first: 77, interrupt: true });
    const payload = change(key);
    assert.equal((await send(g, kv, payload)).status, 502);
    assert.equal(g.state.prs.size, 0);
    assert.deepEqual(g.state.historyAt, [sha(1)]);

    // The existing branch still has parent 111…; the file at 555… has identical bytes.
    g.state.moved = readded ? [
      { sha: sha('c'), status: 'added', pulls: [{ number: 43, merged_at: '2026-12-02T00:00:00Z' }] },
      { sha: sha('b'), status: 'removed' }, ...history,
    ] : history;
    g.state.historyAt.length = 0;
    const { status, json } = await send(g, kv, payload);
    assert.equal(status, 201);
    assert.equal(json.editKey, verdict);
    assert.equal(g.state.historyAt[0], sha(1), 'verify the key against the recovered branch parent');
    assert.equal(g.last().title.includes('原作者本人'), verdict === 'verified');
    assert.match(g.last().body, verdict === 'verified' ? /编辑钥匙已核对/ : /未能核对/);
  });
}

test('a verdict that could not be stored is not misreported on retry', async () => {
  const kv = memoryKV();
  await send(github(), kv, newFile(KEY));
  const g = github({ original, history: addedBy(42), first: 77 });
  // The check succeeds, but writing down what the PR was told fails.
  const flaky = { get: kv.get, put: async name => { if (name.startsWith('edit-verdict:')) throw new Error('KV down'); } };
  assert.equal((await send(g, flaky, change(KEY))).json.editKey, 'verified');
  assert.match(g.last().title, /原作者本人/);
  assert.equal((await send(g, kv, change(KEY))).json.editKey, 'unknown');
});

test('a record already there is never overwritten: the same key is a retry, another key is not registered', async () => {
  const { keyHash, recordName } = await editkey;
  const kv = memoryKV();
  kv.map.set(recordName(PATH, 42), JSON.stringify({ h: keyHash(OTHER), at: '2026-12-01T00:00:00Z' }));
  assert.equal((await send(github(), kv, newFile(KEY))).json.editKey, 'unavailable');
  assert.equal(JSON.parse(kv.map.get(recordName(PATH, 42))).h, keyHash(OTHER));
  kv.map.set(recordName(PATH, 42), JSON.stringify({ h: keyHash(KEY), at: '2026-12-01T00:00:00Z' }));
  assert.equal((await send(github(), kv, newFile(KEY))).json.editKey, 'registered');
  assert.equal(JSON.parse(kv.map.get(recordName(PATH, 42))).at, '2026-12-01T00:00:00Z');
});
