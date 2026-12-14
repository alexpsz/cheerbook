'use strict'; // Check the key hash against the request that added the current file. Revisions still need maintainer review.
const { suite, assert, expectAll } = require('./helpers.cjs'),
  { createHash } = require('node:crypto'),
  W = require('./fixtures/worker.cjs');
const worker = import('../worker/index.js'),
  editkey = import('../worker/editkey.js');
const KEY = 'cbk1_' + 'A'.repeat(43),
  OTHER = 'cbk1_' + 'B'.repeat(43),
  PATH = 'cheers/合成团/合成星/投稿昵称.cheer.json';
function memoryKV() {
  const map = new Map();
  return {
    map,
    get: async (name, type) => (map.has(name) ? (type === 'json' ? JSON.parse(map.get(name)) : map.get(name)) : null),
    put: async (name, value) => {
      map.set(name, value);
    },
  };
}
const env = kv => W.env(kv ? { SUBMISSION_KV: kv } : {}),
  chart = (note = '') => W.chart(note ? { credits: { ...W.chart().credits, note } } : {});
const base = { token: 'synthetic', nickname: '投稿昵称', rightsConfirmed: true },
  { resp, sha } = W;
function github(options = {}) {
  // One branch per entry. After main moves, only its pinned SHA sees fresh, newest-first history.
  const { history = [], fail, moved = null } = options,
    { state, reply } = W.repository(options, body => createHash('sha1').update(JSON.stringify(body)).digest('hex'));
  Object.assign(state, { historyAt: [], moved });
  async function fetcher(address, init = {}) {
    state.base = state.moved ? sha(5) : sha(1);
    const url = new URL(address),
      api = url.pathname;
    if (url.hostname === 'challenges.cloudflare.com') return resp(W.verified);
    if (url.hostname === 'lrclib.net') return resp({}, 404);
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    if (api === W.token) return resp({ token: 'temporary' }, 201);
    const route = api.slice(W.repo.length);
    if (route === '/commits') {
      if (fail) return resp({}, 503);
      assert.equal(url.searchParams.get('path'), PATH);
      state.historyAt.push(url.searchParams.get('sha'));
      const seen = state.moved && url.searchParams.get('sha') === state.base ? state.moved : history;
      return resp(seen.map(entry => ({ sha: entry.sha })));
    }
    const commit = /^\/commits\/([a-f\d]{40})(\/pulls)?$/.exec(route);
    if (commit) {
      const entry = [...(state.moved || []), ...history].find(item => item.sha === commit[1]);
      if (commit[2]) return resp((entry.pulls || []).map(pr => ({ base: { ref: 'main' }, ...pr })));
      return resp({ files: [{ filename: PATH, status: entry.status }] });
    }
    const result = reply(route, body, url);
    if (result) return result;
    throw new Error('unexpected upstream call: ' + api);
  }
  return { state, fetcher };
}
async function send(g, kv, payload) {
  const { handle } = await worker,
    response = await handle(W.post({ ...base, ...payload }), env(kv), g.fetcher);
  return { status: response.status, json: await response.json() };
}
const newFile = key => ({ chart: JSON.stringify(chart()), ...(key ? { editKey: key } : {}) });
const original = JSON.stringify({ ...chart(), submittedBy: { name: '投稿昵称' } });
const change = (key, note = '改了时间') => ({
  chart: JSON.stringify(chart(note)),
  ...(key ? { editKey: key } : {}),
  target: { path: PATH, sha256: createHash('sha256').update(original).digest('hex') },
});
// main's history when PR `pr` added the file, after any newer commits in `newer`.
const addedBy = (pr, newer = []) => [
  ...newer,
  { sha: sha('a'), status: 'added', pulls: [{ number: pr, merged_at: '2026-12-01T00:00:00Z' }] },
];
const registered = async kv => {
  await send(github(), kv, newFile(KEY));
  return kv;
}; // KEY follows PR #42. Also test an unavailable store.
const down = {
  get: async () => {
    throw new Error('KV down');
  },
  put: async () => {
    throw new Error('KV down');
  },
};
suite
  .from(
    'each keyed new file is recorded once, under its own pull request, as a hash only',
    () => editkey,
    async ({ keyHash, recordName }) => {
      const kv = memoryKV(),
        g = github();
      for (let i = 0; i < 2; i++)
        assert.deepEqual((await send(g, kv, newFile(KEY))).json, {
          url: 'https://github.com/alexpsz/cheerbook/pull/42',
          editKey: 'registered',
        });
      // Another key gets its own branch, so its own PR and its own record; neither touches the other.
      assert.deepEqual((await send(g, kv, newFile(OTHER))).json, {
        url: 'https://github.com/alexpsz/cheerbook/pull/43',
        editKey: 'registered',
      });
      expectAll
        .equal(JSON.parse(kv.map.get(recordName(PATH, 42))).h, keyHash(KEY))
        .equal(JSON.parse(kv.map.get(recordName(PATH, 43))).h, keyHash(OTHER));
      expectAll
        .equal(kv.map.size, 2)
        .ok(
          ![...kv.map.values()].some(value => value.includes(KEY) || value.includes(OTHER)),
          'the key itself is never stored'
        );
    }
  )
  .test(
    "resubmitting someone else's file with another key, or none, opens its own PR and leaves theirs alone",
    async () => {
      const { keyHash, recordName } = await editkey,
        kv = memoryKV(),
        g = github();
      await send(g, kv, newFile(KEY));
      assert.equal((await send(g, kv, newFile(OTHER))).json.url, 'https://github.com/alexpsz/cheerbook/pull/43');
      assert.equal(JSON.parse(kv.map.get(recordName(PATH, 42))).h, keyHash(KEY));
      expectAll
        .equal((await send(g, kv, newFile())).json.url, 'https://github.com/alexpsz/cheerbook/pull/44')
        .equal(kv.map.size, 2);
    }
  )
  .from(
    'many concurrent candidates for one path all keep their records, and an early one can still be the author',
    () => [memoryKV(), github()],
    async ([kv, g]) => {
      const keys = Array.from({ length: 10 }, (_, i) => 'cbk1_' + String.fromCharCode(65 + i).repeat(43));
      const submitAll = () => Promise.all(keys.map(key => send(g, kv, newFile(key)))),
        answers = await submitAll();
      assert.ok(answers.every(answer => answer.json.editKey === 'registered'));
      assert.equal(kv.map.size, 10);
      const firstPR = Number(answers[0].json.url.split('/').pop()); // The maintainer merges the first of the ten.
      assert.equal(
        (await send(github({ original, history: addedBy(firstPR), first: 90 }), kv, change(keys[0]))).json.editKey,
        'verified'
      );
      assert.equal(
        (await send(github({ original, history: addedBy(firstPR), first: 90 }), kv, change(keys[9]))).json.editKey,
        'unverified'
      );
      assert.deepEqual(await submitAll(), answers, 'each retry must find its own original receipt');
    }
  );
const registeredKey = () => registered(memoryKV());
suite
  .from(
    'a change with the key of the PR that added the file on main is marked, and stays a change',
    registeredKey,
    async kv => {
      const g = github({ original, history: addedBy(42, [{ sha: sha('b'), status: 'modified' }]), first: 77 }),
        { status, json } = await send(g, kv, change(KEY));
      expectAll
        .equal(status, 201)
        .deepEqual(json, { url: 'https://github.com/alexpsz/cheerbook/pull/77', editKey: 'verified' });
      expectAll
        .match(g.state.pr.title, /原作者本人/)
        .match(g.state.pr.body, /编辑钥匙已核对/)
        .match(g.state.pr.body, /人工合并/);
    }
  )
  .from(
    "after a takedown, a file added again at the same path without a key is nobody's old key",
    registeredKey,
    async kv => {
      const g = github({
        original,
        history: [
          { sha: sha('c'), status: 'added', pulls: [{ number: 60, merged_at: '2026-12-02T00:00:00Z' }] },
          { sha: sha('b'), status: 'removed' },
          ...addedBy(42),
        ],
        first: 77,
      });
      assert.equal(
        (await send(g, kv, change(KEY))).json.editKey,
        'unverified',
        'Treat #60 as a new submission after the takedown of #42'
      );
      assert.doesNotMatch(g.state.pr.title, /原作者本人/);
    }
  )
  .from(
    'no mark when the origin cannot be told: by hand, renamed in, unmerged, two PRs, history too long',
    registeredKey,
    async kv => {
      for (const history of [
        [{ sha: sha('a'), status: 'added', pulls: [] }],
        [{ sha: sha('a'), status: 'renamed', pulls: [{ number: 42, merged_at: '2026-12-01T00:00:00Z' }] }],
        [{ sha: sha('a'), status: 'added', pulls: [{ number: 42, merged_at: null }] }],
        [
          {
            sha: sha('a'),
            status: 'added',
            pulls: [
              { number: 42, merged_at: '2026-12-01T00:00:00Z' },
              { number: 50, merged_at: '2026-12-01T00:00:00Z' },
            ],
          },
        ],
        Array.from({ length: 3 }, (_, i) => ({ sha: sha(5 + i), status: 'modified' })),
      ])
        assert.equal(
          (await send(github({ original, history, first: 77 }), kv, change(KEY))).json.editKey,
          'unverified',
          JSON.stringify(history)
        );
    }
  )
  .from(
    'a different key, no store, no key, or GitHub failing: the change still goes through unmarked',
    registeredKey,
    async kv => {
      const wrong = github({ original, history: addedBy(42), first: 77 });
      expectAll
        .equal((await send(wrong, kv, change(OTHER))).json.editKey, 'unverified')
        .match(wrong.state.pr.body, /未能核对/);
      const noStore = github({ original, history: addedBy(42), first: 77 });
      expectAll
        .equal((await send(noStore, null, change(KEY))).json.editKey, 'unavailable')
        .doesNotMatch(noStore.state.pr.body, /编辑钥匙/);
      const noKey = github({ original, history: addedBy(42), first: 77 });
      expectAll
        .equal((await send(noKey, kv, change(null))).json.editKey, undefined)
        .doesNotMatch(noKey.state.pr.body, /编辑钥匙/);
      const busy = github({ original, history: addedBy(42), first: 77, fail: true }),
        answer = await send(busy, kv, change(KEY));
      expectAll
        .equal(answer.status, 201)
        .equal(answer.json.editKey, 'unavailable')
        .doesNotMatch(busy.state.pr.title, /原作者本人/);
    }
  )
  .from(
    'a retry answers what the open PR was told when it was opened, even if the store changed since',
    registeredKey,
    async kv => {
      const g = github({ original, history: addedBy(42), first: 77 });
      assert.equal(
        (await send(g, down, change(KEY))).json.editKey,
        'unavailable',
        'Allow a pull request when the key store is unavailable'
      );
      const reads = g.state.historyAt.length;
      assert.equal(
        (await send(g, kv, change(KEY))).json.editKey,
        'unknown',
        'Retry after recovery must preserve the original verification result'
      );
      expectAll
        .equal(g.state.historyAt.length, reads, 'a retry that finds its PR reads no history')
        .doesNotMatch(g.state.pr.title, /原作者本人/);
      assert.equal(g.state.prs.size, 1);
      const h = github({ original, history: addedBy(42), first: 88 });
      assert.equal(
        (await send(h, kv, change(KEY, '另一处修改'))).json.editKey,
        'verified',
        'Keep the original answer for a verified request on retry'
      );
      expectAll
        .equal((await send(h, kv, change(KEY, '另一处修改'))).json.editKey, 'verified')
        .equal(h.state.prs.size, 1);
    }
  )
  .rows(
    'a malformed key is refused before GitHub with its own code',
    () => ['cbk1_short', 'x'.repeat(48), 42, { key: KEY }],
    async editKey => {
      const g = github(),
        { status, json } = await send(g, memoryKV(), { chart: JSON.stringify(chart()), editKey });
      expectAll.equal(status, 422).equal(json.code, 'editKeyInvalid').equal(g.state.prs.size, 0);
    }
  )
  .test('without the store a new file still stands; a failing store says unavailable', async () => {
    assert.deepEqual((await send(github(), null, newFile(KEY))).json, {
      url: 'https://github.com/alexpsz/cheerbook/pull/42',
      editKey: 'unavailable',
    });
    assert.equal((await send(github(), down, newFile(KEY))).json.editKey, 'unavailable');
    assert.deepEqual((await send(github(), memoryKV(), newFile())).json, {
      url: 'https://github.com/alexpsz/cheerbook/pull/42',
    });
  })
  .from('the author check reads main at the very commit the change is built on', registeredKey, async kv => {
    const moved = [
      { sha: sha('d'), status: 'added', pulls: [{ number: 60, merged_at: '2026-12-02T00:00:00Z' }] },
      { sha: sha('e'), status: 'removed' },
      ...addedBy(42),
    ];
    const g = github({ original, history: addedBy(42), moved, first: 77 });
    assert.equal(
      (await send(g, kv, change(KEY))).json.editKey,
      'unverified',
      'Resolve the submission at its commit before a branch moves'
    );
    expectAll.doesNotMatch(g.state.pr.title, /原作者本人/).deepEqual([...new Set(g.state.historyAt)], [sha(5)]);
    const still = github({ original, history: addedBy(42), first: 88 });
    assert.equal(
      (await send(still, kv, change(KEY))).json.editKey,
      'verified',
      'Read the author’s key at the same commit as the file'
    );
    assert.deepEqual([...new Set(still.state.historyAt)], [sha(1)]);
  });
for (const [scenario, key, readded, verdict] of [
  ['key belongs only to the later addition', OTHER, true, 'unverified'],
  ['key belongs only to the original addition', KEY, true, 'unverified'],
  ['same addition after main advances', KEY, false, 'verified'],
]) {
  suite.test('retry on an interrupted branch: ' + scenario, async () => {
    const kv = memoryKV(),
      additions = github();
    await send(additions, kv, newFile(KEY)); // PR #42
    await send(additions, kv, newFile(OTHER)); // PR #43
    const history = addedBy(42),
      g = github({ original, history, first: 77, interrupt: true }),
      payload = change(key);
    expectAll
      .equal((await send(g, kv, payload)).status, 502)
      .equal(g.state.prs.size, 0)
      .deepEqual(g.state.historyAt, [sha(1)]);
    g.state.moved = readded
      ? [
          { sha: sha('c'), status: 'added', pulls: [{ number: 43, merged_at: '2026-12-02T00:00:00Z' }] },
          { sha: sha('b'), status: 'removed' },
          ...history,
        ]
      : history;
    g.state.historyAt.length = 0;
    const { status, json } = await send(g, kv, payload);
    assert.equal(status, 201, 'The old branch still has parent 111… even with identical file bytes at 555…');
    expectAll
      .equal(json.editKey, verdict)
      .equal(g.state.historyAt[0], sha(1), 'verify the key against the recovered branch parent');
    expectAll
      .equal(g.state.pr.title.includes('原作者本人'), verdict === 'verified')
      .match(g.state.pr.body, verdict === 'verified' ? /编辑钥匙已核对/ : /未能核对/);
  });
}
suite
  .from('a verdict that could not be stored is not misreported on retry', registeredKey, async kv => {
    const g = github({ original, history: addedBy(42), first: 77 });
    const flaky = {
      get: kv.get,
      put: async name => {
        if (name.startsWith('edit-verdict:')) throw new Error('KV down');
      },
    };
    assert.equal(
      (await send(g, flaky, change(KEY))).json.editKey,
      'verified',
      'Keep the verified answer even if writing its record fails'
    );
    expectAll.match(g.state.pr.title, /原作者本人/).equal((await send(g, kv, change(KEY))).json.editKey, 'unknown');
  })
  .test(
    'a record already there is never overwritten: the same key is a retry, another key is not registered',
    async () => {
      const { keyHash, recordName } = await editkey,
        kv = memoryKV();
      kv.map.set(recordName(PATH, 42), JSON.stringify({ h: keyHash(OTHER), at: '2026-12-01T00:00:00Z' }));
      expectAll
        .equal((await send(github(), kv, newFile(KEY))).json.editKey, 'unavailable')
        .equal(JSON.parse(kv.map.get(recordName(PATH, 42))).h, keyHash(OTHER));
      kv.map.set(recordName(PATH, 42), JSON.stringify({ h: keyHash(KEY), at: '2026-12-01T00:00:00Z' }));
      assert.equal((await send(github(), kv, newFile(KEY))).json.editKey, 'registered');
      assert.equal(JSON.parse(kv.map.get(recordName(PATH, 42))).at, '2026-12-01T00:00:00Z');
    }
  );
