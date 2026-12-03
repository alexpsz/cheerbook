'use strict';
// Edit keys (worker/editkey.js): a new accountless submission records the hash of the key the
// editor sent; a later change that brings it is marked on its PR as the original author's own, and is
// still a change for the maintainer to merge. Synthetic songs and keys only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync } = require('node:crypto');

const worker = import('../worker/index.js');
const editkey = import('../worker/editkey.js');
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs1', format: 'pem' });
const origin = 'https://cheerbook.kozueginko.com';
const KEY = 'cbk1_' + 'A'.repeat(43), OTHER = 'cbk1_' + 'B'.repeat(43);

function memoryKV() {
  const map = new Map();
  return { map, get: async (name, type) => (map.has(name) ? (type === 'json' ? JSON.parse(map.get(name)) : map.get(name)) : null),
    put: async (name, value) => { map.set(name, value); } };
}
const env = (extra = {}) => ({
  TURNSTILE_SITE_KEY: 'synthetic-site', TURNSTILE_SECRET: 'synthetic-secret', GITHUB_APP_ID: '12',
  GITHUB_INSTALLATION_ID: '34', GITHUB_PRIVATE_KEY: pem, SUBMISSION_RATE_LIMITER: { limit: async () => ({ success: true }) }, ...extra,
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
const sha = n => String(n).repeat(40);

// GitHub as the submission flow sees it. `pulls` holds the state of earlier PRs, by number.
function upstream({ original = null, pulls = {}, number = 42 } = {}) {
  const state = { pr: null, pullReads: [] };
  async function fetcher(address, init = {}) {
    const url = new URL(address), api = url.pathname;
    if (url.hostname === 'challenges.cloudflare.com') return resp({ success: true, hostname: 'cheerbook.kozueginko.com', action: 'submit_chart' });
    if (url.hostname === 'lrclib.net') return resp({}, 404);
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    if (api === '/app/installations/34/access_tokens') return resp({ token: 'temporary' }, 201);
    const route = api.slice('/repos/alexpsz/cheerbook'.length);
    const read = /^\/pulls\/(\d+)$/.exec(route);
    if (read) {
      state.pullReads.push(Number(read[1]));
      const pr = pulls[read[1]];
      return pr ? resp({ number: Number(read[1]), base: { ref: 'main' }, ...pr }) : resp({}, 404);
    }
    if (route === '/pulls' && !body) return resp(state.pr ? [state.pr] : []);
    if (route === '/branches/main') return resp({ commit: { sha: sha(1), commit: { tree: { sha: sha(2) } } } });
    if (route.startsWith('/contents/')) return original ? resp({ type: 'file', encoding: 'base64', content: Buffer.from(original).toString('base64') }) : resp({}, 404);
    if (route === '/git/trees') return resp({ sha: sha(3) }, 201);
    if (route === '/git/commits' && body) return resp({ sha: sha(4) }, 201);
    if (route === '/git/refs') return resp({}, 201);
    if (route === '/pulls' && body) {
      state.pr = { ...body, head: { ref: body.head, repo: { full_name: 'alexpsz/cheerbook' } }, base: { ref: 'main' }, number };
      return resp(state.pr, 201);
    }
    throw new Error('unexpected upstream call: ' + api);
  }
  return { state, fetcher };
}

async function submitNew(kv, key, number = 42) {
  const { handle } = await worker;
  const u = upstream({ number });
  const response = await handle(request({ ...base, chart: JSON.stringify(chart()), ...(key === undefined ? {} : { editKey: key }) }), env({ SUBMISSION_KV: kv }), u.fetcher);
  return { status: response.status, json: await response.json(), u };
}
const PATH = 'cheers/合成团/合成星/投稿昵称.cheer.json';
async function submitEdit(kv, key, pulls) {
  const { handle } = await worker;
  const original = JSON.stringify({ ...chart(), submittedBy: { name: '投稿昵称' } });
  const target = { path: PATH, sha256: createHash('sha256').update(original).digest('hex') };
  const u = upstream({ original, pulls, number: 77 });
  const response = await handle(request({ ...base, chart: JSON.stringify(chart('改了时间')), target, ...(key ? { editKey: key } : {}) }), env(kv ? { SUBMISSION_KV: kv } : {}), u.fetcher);
  return { status: response.status, json: await response.json(), u };
}

test('a new submission records only the hash of its key, once per pull request', async () => {
  const { keyHash, recordName } = await editkey;
  const kv = memoryKV();
  for (let i = 0; i < 2; i++) {
    const { status, json } = await submitNew(kv, KEY);
    assert.equal(status, 201);
    assert.deepEqual(json, { url: 'https://github.com/alexpsz/cheerbook/pull/42', editKey: 'registered' });
  }
  const stored = kv.map.get(recordName(PATH));
  assert.ok(!stored.includes(KEY), 'the key itself is never stored');
  const { claims } = JSON.parse(stored);
  assert.equal(claims.length, 1);
  assert.equal(claims[0].h, keyHash(KEY));
  assert.equal(claims[0].pr, 42);
});

test('without a key nothing is recorded, and without the store the submission still stands', async () => {
  const kv = memoryKV();
  const plain = await submitNew(kv, undefined);
  assert.deepEqual(plain.json, { url: 'https://github.com/alexpsz/cheerbook/pull/42' });
  assert.equal(kv.map.size, 0);
  const { handle } = await worker;
  const response = await handle(request({ ...base, chart: JSON.stringify(chart()), editKey: KEY }), env(), upstream().fetcher);
  assert.equal(response.status, 201);
  assert.equal((await response.json()).editKey, 'unavailable');
  const broken = { get: async () => { throw new Error('KV down'); }, put: async () => { throw new Error('KV down'); } };
  assert.equal((await submitNew(broken, KEY)).json.editKey, 'unavailable');
});

test('a malformed key is refused before GitHub with its own code', async () => {
  const { handle } = await worker;
  for (const editKey of ['cbk1_short', 'x'.repeat(48), 42, { key: KEY }]) {
    const u = upstream();
    const response = await handle(request({ ...base, chart: JSON.stringify(chart()), editKey }), env({ SUBMISSION_KV: memoryKV() }), u.fetcher);
    assert.equal(response.status, 422);
    const json = await response.json();
    assert.equal(json.code, 'editKeyInvalid');
    assert.equal(typeof json.error, 'string');
    assert.equal(u.state.pr, null);
  }
});

test('a change with the key of the merged claim is marked as the original author, and stays a change', async () => {
  const kv = memoryKV();
  await submitNew(kv, KEY, 42);
  const { status, json, u } = await submitEdit(kv, KEY, { 42: { merged: true, merged_at: '2026-12-01T00:00:00Z' } });
  assert.equal(status, 201);
  assert.deepEqual(json, { url: 'https://github.com/alexpsz/cheerbook/pull/77', editKey: 'verified' });
  assert.match(u.state.pr.title, /原作者本人/);
  assert.match(u.state.pr.body, /编辑钥匙已核对/);
  assert.match(u.state.pr.body, /人工合并/);
});

test('a different key, an unmerged claim or an unknown file gets no mark', async () => {
  const kv = memoryKV();
  await submitNew(kv, KEY, 42);
  const merged = { 42: { merged: true, merged_at: '2026-12-01T00:00:00Z' } };
  const wrong = await submitEdit(kv, OTHER, merged);
  assert.equal(wrong.json.editKey, 'unverified');
  assert.doesNotMatch(wrong.u.state.pr.title, /原作者本人/);
  assert.match(wrong.u.state.pr.body, /未能核对/);
  assert.deepEqual(wrong.u.state.pullReads, [], 'no GitHub read for a key no claim has');
  const open = await submitEdit(kv, KEY, { 42: { merged: false, merged_at: null } });
  assert.equal(open.json.editKey, 'unverified');
  const unknown = await submitEdit(memoryKV(), KEY, {});
  assert.equal(unknown.json.editKey, 'unverified');
  const noStore = await submitEdit(null, KEY, merged);
  assert.equal(noStore.json.editKey, 'unavailable');
  assert.doesNotMatch(noStore.u.state.pr.body, /编辑钥匙/);
  const noKey = await submitEdit(kv, null, merged);
  assert.equal(noKey.json.editKey, undefined);
  assert.doesNotMatch(noKey.u.state.pr.body, /编辑钥匙/);
});

test('when a path was claimed more than once, only the key of the pull request merged last counts', async () => {
  const kv = memoryKV();
  await submitNew(kv, KEY, 42);
  await submitNew(kv, OTHER, 43);
  const pulls = { 42: { merged: true, merged_at: '2026-11-01T00:00:00Z' }, 43: { merged: true, merged_at: '2026-12-01T00:00:00Z' } };
  assert.equal((await submitEdit(kv, KEY, pulls)).json.editKey, 'unverified');
  assert.equal((await submitEdit(kv, OTHER, pulls)).json.editKey, 'verified');
  // A squatter whose pull request was closed unmerged never takes the file from its author.
  const closed = { 42: { merged: true, merged_at: '2026-11-01T00:00:00Z' }, 43: { merged: false } };
  assert.equal((await submitEdit(kv, KEY, closed)).json.editKey, 'verified');
  assert.equal((await submitEdit(kv, OTHER, closed)).json.editKey, 'unverified');
});

test('resubmitting someone else\'s file with another key cannot attach that key to their pull request', async () => {
  const { keyHash, recordName } = await editkey;
  const { handle } = await worker;
  const kv = memoryKV();
  // One GitHub for both: the victim's PR #42 exists when the copy arrives.
  const u = upstream({ number: 42 });
  const send = editKey => handle(request({ ...base, chart: JSON.stringify(chart()), editKey }), env({ SUBMISSION_KV: kv }), u.fetcher);
  assert.equal((await (await send(KEY)).json()).url, 'https://github.com/alexpsz/cheerbook/pull/42');
  const victim = u.state.pr;
  const copy = await (await send(OTHER)).json();
  assert.notEqual(u.state.pr.head.ref, victim.head.ref, 'the copy gets a branch of its own');
  const { claims } = JSON.parse(kv.map.get(recordName(PATH)));
  assert.ok(!claims.some(claim => claim.h === keyHash(OTHER) && claim.pr === 42), JSON.stringify(copy));
  // The same browser retrying still finds its own pull request.
  u.state.pr = victim;
  assert.equal((await (await send(KEY)).json()).url, 'https://github.com/alexpsz/cheerbook/pull/42');
});

test('the branch of a keyed submission differs from the keyless one and from another key', async () => {
  const branches = [];
  for (const key of [undefined, KEY, OTHER]) {
    const { u } = await submitNew(memoryKV(), key);
    branches.push(u.state.pr.head.ref);
  }
  assert.equal(new Set(branches).size, 3);
});

test('a GitHub failure while checking claims leaves the change standing, unmarked', async () => {
  const kv = memoryKV();
  await submitNew(kv, KEY, 42);
  const { handle } = await worker;
  const original = JSON.stringify({ ...chart(), submittedBy: { name: '投稿昵称' } });
  const target = { path: PATH, sha256: createHash('sha256').update(original).digest('hex') };
  const u = upstream({ original, number: 77 });
  const inner = u.fetcher;
  const fetcher = (address, init) => (/\/pulls\/\d+$/.test(new URL(address).pathname) ? Promise.resolve(resp({}, 503)) : inner(address, init));
  const response = await handle(request({ ...base, chart: JSON.stringify(chart('改了时间')), target, editKey: KEY }), env({ SUBMISSION_KV: kv }), fetcher);
  assert.equal(response.status, 201);
  assert.equal((await response.json()).editKey, 'unavailable');
  assert.doesNotMatch(u.state.pr.title, /原作者本人/);
});
