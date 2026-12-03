'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, generateKeyPairSync, verify } = require('node:crypto');

const worker = import('../worker/index.js');
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const key = privateKey.export({ type: 'pkcs1', format: 'pem' });
const env = () => ({
  TURNSTILE_SITE_KEY: 'synthetic-site', TURNSTILE_SECRET: 'synthetic-secret', GITHUB_APP_ID: '12',
  GITHUB_INSTALLATION_ID: '34', GITHUB_PRIVATE_KEY: key, SUBMISSION_RATE_LIMITER: {
    limit: async input => ({ success: input.key === '192.0.2.1' }),
  },
});
const origin = 'https://cheerbook.kozueginko.com';
const recording = { title: '合成星', artist: '合成团', duration: 66 };
function chart(text) {
  return {
    format: 'liveglow-cheer', version: 1, song: recording,
    events: text ? [{ kind: 'call', start: 9, end: 10, text }] : [],
    credits: { authors: [{ name: '时间轴作者' }], permission: 'original', sources: [{ kind: 'self' }] },
  };
}
function input(text) {
  return { chart: JSON.stringify(chart(text)), token: 'synthetic', nickname: '投稿昵称',
    contact: 'https://example.com/profile', rightsConfirmed: true };
}
function request(payload, headers = {}) {
  return new Request(origin + '/api/submissions', { method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, 'CF-Connecting-IP': '192.0.2.1', ...headers },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload) });
}

const resp = (data = {}, status = 200) => Response.json(data, { status });
const sha = n => String(n).repeat(40);
function upstream(options = {}) {
  const state = { calls: [], pr: null, ref: false, content: null, base: sha(1), errors: [] };
  async function fetcher(address, init = {}) {
    const url = new URL(address), api = url.pathname;
    state.calls.push(url.hostname + api);
    try {
      assert.equal(init.redirect, 'manual', 'workerd requires manual redirect handling');
      if (url.hostname === 'challenges.cloudflare.com') {
        assert.equal(api, '/turnstile/v0/siteverify');
        assert.equal(init.body.get('secret'), 'synthetic-secret');
        assert.equal(init.body.get('remoteip'), '192.0.2.1');
        return resp(options.challenge || { success: true, hostname: 'cheerbook.kozueginko.com', action: 'submit_chart' });
      }
      if (url.hostname === 'lrclib.net') {
        assert.deepEqual([...url.searchParams.keys()], ['track_name', 'artist_name', 'duration']);
        return options.lyrics ? resp(options.lyrics) : resp({}, 404);
      }
      assert.equal(url.origin, 'https://api.github.com');
      const body = init.body === undefined ? undefined : JSON.parse(init.body);
      if (api === '/app/installations/34/access_tokens') {
        const [header, payload, signature] = init.headers.Authorization.slice(7).split('.');
        assert.ok(verify('RSA-SHA256', Buffer.from(header + '.' + payload), publicKey, Buffer.from(signature, 'base64url')));
        assert.equal(JSON.parse(Buffer.from(payload, 'base64url')).iss, '12');
        assert.deepEqual(body, { repositories: ['cheerbook'], permissions: { contents: 'write', pull_requests: 'write' } });
        return resp({ token: 'temporary' }, 201);
      }
      assert.equal(init.headers.Authorization, 'Bearer temporary');
      assert.ok(api.startsWith('/repos/alexpsz/cheerbook/'));
      const route = api.slice('/repos/alexpsz/cheerbook'.length);
      if (route === '/pulls' && !body) return resp(state.pr ? [state.pr] : []);
      if (route === '/branches/main') return resp({ commit: { sha: state.base, commit: { tree: { sha: sha(2) } } } });
      if (route.startsWith('/contents/')) {
        assert.equal(url.searchParams.get('ref'), state.base);
        return options.original ? resp({ type: 'file', encoding: 'base64', content: Buffer.from(options.original).toString('base64') }) : resp({}, 404);
      }
      if (route === '/git/trees') {
        assert.equal(body.tree.length, 1);
        assert.match(body.tree[0].path, /^cheers\//);
        assert.equal(body.tree[0].mode, '100644');
        state.content = JSON.parse(body.tree[0].content);
        return resp({ sha: sha(3) }, 201);
      }
      if (route === '/git/commits' && body) return resp({ sha: sha(4) }, 201);
      if (route === '/git/refs') {
        assert.match(body.ref, /^refs\/heads\/submission\/[a-f0-9]{64}$/);
        if (state.ref) return resp({}, 422);
        state.ref = true;
        return resp({}, 201);
      }
      if (route.startsWith('/git/ref/heads/submission/')) return resp({ object: { sha: sha(4) } });
      if (route === '/git/commits/' + sha(4)) return resp({ tree: { sha: sha(3) }, parents: [{ sha: sha(1) }] });
      if (route.startsWith('/compare/')) return resp({ merge_base_commit: { sha: sha(1) } });
      if (route === '/git/commits/' + sha(1)) return resp({ tree: { sha: sha(2) } });
      if (route === '/pulls' && body) {
        if (options.interrupt && !state.interrupted) {
          state.interrupted = true; return resp({}, 502);
        }
        assert.equal(body.base, 'main');
        assert.match(body.head, /^submission\/[a-f0-9]{64}$/);
        state.pr = { ...body, head: { ref: body.head, repo: { full_name: 'alexpsz/cheerbook' } },
          base: { ref: body.base }, number: 42 };
        return resp(state.pr, 201);
      }
      assert.fail('unexpected upstream call: ' + api);
    } catch (error) {
      state.errors.push(error);
      throw error;
    }
  }
  return { state, fetcher };
}

test('public config exposes only site key, missing setup fails closed, origin and rate are enforced', async () => {
  const { handle } = await worker;
  const config = new Request(origin + '/api/submissions/config');
  assert.deepEqual(await (await handle(config, env())).json(), { siteKey: 'synthetic-site' });
  assert.equal((await handle(config, {})).status, 503);
  assert.equal((await handle(request(input(), { origin: 'https://example.com' }), env())).status, 403);
  assert.equal((await handle(request(input(), { 'CF-Connecting-IP': '192.0.2.2' }), env())).status, 429);
  const huge = request('x'.repeat(2 * 512 * 1024 + 12 * 1024 + 1));
  assert.equal((await handle(huge, env())).status, 413);
});

test('valid accountless submission uses scoped, signed App token and receives an idempotent PR', async () => {
  const { handle } = await worker;
  const u = upstream();
  const data = input();
  const withReference = chart();
  withReference.credits.references = [{ kind: 'video', url: 'https://example.com/reference' }];
  data.chart = JSON.stringify(withReference);
  for (let i = 0; i < 2; i++) {
    const r = await handle(request(data), env(), u.fetcher);
    assert.deepEqual(u.state.errors, []);
    assert.equal(r.status, 201);
    assert.deepEqual(await r.json(), { url: 'https://github.com/alexpsz/cheerbook/pull/42' });
  }
  assert.equal(u.state.calls.filter(c => c.endsWith('/git/refs')).length, 1);
  assert.equal(u.state.pr.draft, false);
  assert.match(u.state.pr.body, /https:\/\/example.com\/profile/);
  assert.deepEqual(u.state.content.credits.authors, [{ name: '时间轴作者' }]);
  assert.deepEqual(u.state.content.credits.references, withReference.credits.references);
  assert.deepEqual(u.state.content.submittedBy, { name: '投稿昵称', url: data.contact });
  assert.ok(!u.state.calls.some(c => c.startsWith('lrclib.net')));
});

test('human verification checks token presence, successful result, hostname and action before GitHub', async () => {
  const { handle } = await worker;
  for (const challenge of [
    { success: false }, { success: true, action: 'submit_chart', hostname: 'example.com' },
    { success: true, action: 'other', hostname: 'cheerbook.kozueginko.com' },
  ]) {
    const u = upstream({ challenge });
    assert.equal((await handle(request(input()), env(), u.fetcher)).status, 403);
    assert.equal(u.state.calls.length, 1);
  }
  assert.equal((await handle(request({ ...input(), token: '' }), env())).status, 403);
});

test('invalid file, hidden lyric field, unrecognized fields, oversize, unsafe path and metadata stop before GitHub', async () => {
  const { handle } = await worker;
  const c = chart(), valid = input();
  const cases = [
    [{ chart: JSON.stringify({ ...c, version: '1' }) }, 422],
    [{ chart: valid.chart.replace('"version":1', '"version":1,"version":1') }, 422],
    [{ chart: JSON.stringify({ ...c, other: { lines: ['synthetic'] } }) }, 422],
    [{ chart: JSON.stringify({ ...c, fileFromEditor: 'private' }) }, 422],
    [{ chart: JSON.stringify({ ...c, credits: { ...c.credits, references: [{ kind: 'video', localNote: 'private' }] } }) }, 422],
    [{ chart: ' '.repeat(512 * 1024 + 1) }, 413],
    [{ rightsConfirmed: false }, 422], [{ nickname: 'a'.repeat(65) }, 422],
    [{ contact: 'https://example.com/' + 'a'.repeat(301) }, 422], [{ contact: 'test@example.com' }, 422],
    [{ target: { path: 'cheers/../x/y.cheer.json', sha256: '0'.repeat(64) } }, 422],
  ];
  for (const [fields, status] of cases) {
    const u = upstream();
    const r = await handle(request({ ...valid, ...fields }), env(), u.fetcher);
    assert.equal(r.status, status, JSON.stringify(await r.json()));
    assert.ok(!u.state.calls.some(call => call.startsWith('api.github.com')));
  }
});

test('a known lyric match blocks; unmatched recording is draft; verified nonmatch is ready', async () => {
  const { handle } = await worker;
  const rec = { trackName: recording.title, artistName: recording.artist, duration: 66, plainLyrics: '合成原文四个字' };
  for (const [lyrics, text, status, draft] of [
    [rec, '原文四个字', 422, null],
    [null, '合成口号', 201, true],
    [{ ...rec, duration: 99 }, '合成口号', 201, true],
    [rec, '合成口号', 201, false],
  ]) {
    const u = upstream({ lyrics });
    const r = await handle(request(input(text)), env(), u.fetcher);
    assert.deepEqual(u.state.errors, []);
    assert.equal(r.status, status);
    if (draft === null) assert.ok(!u.state.calls.some(c => c.startsWith('api.github.com')));
    else assert.equal(u.state.pr.draft, draft);
  }
});

test('explicit revisions require original digest and keep prior authors, no accidental overwrite or recreation', async () => {
  const { handle } = await worker;
  const original = JSON.stringify({ ...chart(), submittedBy: { name: '第一次投稿者' } });
  const sha256 = createHash('sha256').update(original).digest('hex');
  const target = { path: 'cheers/合成团/合成星/原文件.cheer.json', sha256 };
  for (const [base, override, status] of [
    [original, { chart: original, target, contact: '@Synthetic' }, 201],
    [original, {}, 409], [null, { target }, 409],
    [original, { target: { ...target, sha256: '0'.repeat(64) } }, 409],
  ]) {
    const u = upstream({ original: base });
    const r = await handle(request({ ...input(), ...override }), env(), u.fetcher);
    assert.deepEqual(u.state.errors, []);
    assert.equal(r.status, status, JSON.stringify(await r.json()));
    if (status !== 201) assert.ok(!u.state.ref);
    else {
      // The original credit stays; the one who sent the change is named in the pull request only.
      assert.deepEqual(u.state.content.submittedBy, { name: '第一次投稿者' });
      assert.equal(u.state.content.credits.authors[0].name, '时间轴作者');
      assert.equal(u.state.pr.title, '修改应援时间轴（免账号投稿）');
      const lines = u.state.pr.body.split('\n');
      assert.ok(lines.includes('修改者的公开昵称') && lines.includes('    投稿昵称') && lines.includes('    https://x.com/Synthetic'), u.state.pr.body);
      assert.ok(lines.includes('文件保留的原署名') && lines.includes('    第一次投稿者'), u.state.pr.body);
    }
  }
});

test('a change keeps the original file’s credit exactly, and never takes one from the chart it was sent with', async () => {
  const { handle } = await worker;
  const run = async (original, sent) => {
    const target = { path: 'cheers/合成团/合成星/原文件.cheer.json', sha256: createHash('sha256').update(original).digest('hex') };
    const u = upstream({ original });
    const r = await handle(request({ ...input('合成口号'), chart: JSON.stringify(sent), target }), env(), u.fetcher);
    assert.deepEqual(u.state.errors, []);
    assert.equal(r.status, 201, JSON.stringify(await r.clone().json()));
    return u.state;
  };
  // The original credit, link and all, whatever the sent chart claims.
  const credited = JSON.stringify({ ...chart(), submittedBy: { name: '原投稿者', url: 'https://example.com/original' } });
  let state = await run(credited, { ...chart('合成口号'), submittedBy: { name: '冒名', url: 'https://example.com/forged' } });
  assert.deepEqual(state.content.submittedBy, { name: '原投稿者', url: 'https://example.com/original' });
  assert.deepEqual(state.content.events, [{ kind: 'call', start: 9, end: 10, text: '合成口号' }]);
  assert.doesNotMatch(state.pr.body, /冒名|forged/);
  assert.ok(state.pr.body.split('\n').includes('    原投稿者 https://example.com/original'), state.pr.body);
  // An original sent in by pull request has no credit: the change adds none, neither the sender's nor the chart's.
  state = await run(JSON.stringify(chart()), { ...chart('合成口号'), submittedBy: { name: '冒名' } });
  assert.equal(Object.hasOwn(state.content, 'submittedBy'), false);
  assert.ok(state.pr.body.split('\n').includes('原文件没有投稿署名，修改后也不写入。'), state.pr.body);
  assert.match(state.pr.body, /投稿昵称/);
  // A new file is still credited to its submitter, as before.
  const u = upstream();
  assert.equal((await handle(request({ ...input(), chart: JSON.stringify({ ...chart(), submittedBy: { name: '冒名' } }) }), env(), u.fetcher)).status, 201);
  assert.deepEqual(u.state.content.submittedBy, { name: '投稿昵称', url: 'https://example.com/profile' });
});

test('two people sending the same change each get their own branch and pull request', async () => {
  const { handle } = await worker;
  const original = JSON.stringify({ ...chart(), submittedBy: { name: '原投稿者' } });
  const target = { path: 'cheers/合成团/合成星/原文件.cheer.json', sha256: createHash('sha256').update(original).digest('hex') };
  const branches = [];
  for (const nickname of ['甲投稿者', '乙投稿者', '甲投稿者']) {
    const u = upstream({ original });
    const r = await handle(request({ ...input('合成口号'), nickname, chart: JSON.stringify(chart('合成口号')), target }), env(), u.fetcher);
    assert.deepEqual(u.state.errors, []);
    assert.equal(r.status, 201);
    assert.match(u.state.pr.body, new RegExp(nickname));
    branches.push(u.state.pr.head.ref);
  }
  assert.notEqual(branches[0], branches[1]);
  assert.equal(branches[0], branches[2]);
});

test('a retried change finds the same branch, so it is not sent twice', async () => {
  const { handle } = await worker;
  const original = JSON.stringify({ ...chart(), submittedBy: { name: '原投稿者' } });
  const target = { path: 'cheers/合成团/合成星/原文件.cheer.json', sha256: createHash('sha256').update(original).digest('hex') };
  const u = upstream({ original, interrupt: true });
  const data = { ...input('合成口号'), chart: JSON.stringify(chart('合成口号')), target };
  assert.equal((await handle(request(data), env(), u.fetcher)).status, 502);
  const r = await handle(request(data), env(), u.fetcher);
  assert.deepEqual(u.state.errors, []);
  assert.equal(r.status, 201);
  assert.equal(u.state.calls.filter(call => call.endsWith('/git/refs')).length, 2);
  assert.deepEqual(u.state.content.submittedBy, { name: '原投稿者' });
});

test('ref survives interrupted PR creation and advances on main without duplicate PR', async () => {
  const { handle } = await worker;
  const u = upstream({ interrupt: true });
  const data = input();
  assert.equal((await handle(request(data), env(), u.fetcher)).status, 502);
  u.state.base = sha(5);
  const r = await handle(request(data), env(), u.fetcher);
  assert.deepEqual(u.state.errors, []);
  assert.equal(r.status, 201);
  assert.equal(u.state.pr.number, 42);
});

test('actual Worker schema engine agrees with all published fixture expectations', async () => {
  const { validateSchema } = await import('../worker/chart.js');
  const root = path.join(__dirname, '../spec/samples');
  const suite = JSON.parse(fs.readFileSync(path.join(root, 'expected.json')));
  for (const { file, schema } of suite.samples) {
    if (schema === null) continue;
    const content = fs.readFileSync(path.join(root, file), 'utf8').replace(/^\uFEFF/, '');
    assert.equal(validateSchema(JSON.parse(content)), schema, file);
  }
});

test('a new submission with videos goes through like any other; their content is checked and published as written', async () => {
  const { handle } = await worker;
  const videos = [{ platform: 'youtube', id: 'Synth0Video', start: 2, kind: 'mv' }, { platform: 'bilibili', id: 'BV1Fa4y1z7Qx', page: 2, start: -1.5 }];
  const u = upstream();
  const r = await handle(request({ ...input(), chart: JSON.stringify({ ...chart(), videos }) }), env(), u.fetcher);
  assert.equal(r.status, 201, JSON.stringify(await r.clone().json()));
  assert.deepEqual(u.state.errors, []);
  assert.equal(u.state.pr.draft, false);
  assert.deepEqual(u.state.content.videos, videos);
  const refused = [
    [{ platform: 'youtube', id: 'Synth0Video', title: '自由文字' }],
    [{ platform: 'synthvid', id: 'x' }],
    [{ platform: 'youtube', id: 'short' }],
    [{ platform: 'youtube', id: 'Synth0Video' }, { platform: 'youtube', id: 'Synth0Video', start: 3 }],
  ];
  for (const bad of refused) {
    const v = upstream();
    const response = await handle(request({ ...input(), chart: JSON.stringify({ ...chart(), videos: bad }) }), env(), v.fetcher);
    assert.equal(response.status, 422, JSON.stringify(bad));
    assert.ok(!v.state.calls.some(call => call.startsWith('api.github.com')));
  }
});

test('the page language the submitter used is one line in the pull request, and only a known one', async () => {
  const { handle } = await worker;
  for (const [locale, line] of [['ja', '投稿者语言：ja'], ['fr', null], [undefined, null]]) {
    const u = upstream();
    const r = await handle(request({ ...input(), ...(locale === undefined ? {} : { locale }) }), env(), u.fetcher);
    assert.deepEqual(u.state.errors, []);
    assert.equal(r.status, 201);
    if (line) assert.ok(u.state.pr.body.split('\n').includes(line), locale);
    else assert.doesNotMatch(u.state.pr.body, /投稿者语言/, String(locale));
    assert.equal(u.state.pr.title, '新增应援时间轴（免账号投稿）');
  }
});

test('a submission may name its content language; it is published as written, and a bad tag stops before GitHub', async () => {
  const { handle } = await worker;
  const u = upstream();
  const r = await handle(request({ ...input(), chart: JSON.stringify({ ...chart(), language: 'zh-Hans' }) }), env(), u.fetcher);
  assert.equal(r.status, 201, JSON.stringify(await r.clone().json()));
  assert.equal(u.state.content.language, 'zh-Hans');
  for (const bad of ['zh_Hans', '中文', 7, 'de-1901-1901']) {
    const v = upstream();
    const response = await handle(request({ ...input(), chart: JSON.stringify({ ...chart(), language: bad }) }), env(), v.fetcher);
    assert.equal(response.status, 422, JSON.stringify(bad));
    assert.ok(!v.state.calls.some(call => call.startsWith('api.github.com')));
  }
});

const changeOf = original => ({ path: 'cheers/合成团/合成星/原文件.cheer.json', sha256: createHash('sha256').update(original).digest('hex') });

test('an original credit that is there but cannot be read stops the change; a missing or null one stays missing', async () => {
  const { handle } = await worker;
  for (const [credit, status, code] of [
    [{ url: 'https://example.com/only-link' }, 409, 'originalCreditUnreadable'],
    [{ name: '', url: 'https://example.com/x' }, 409, 'originalCreditUnreadable'],
    [{ name: '原投稿者', note: '多出来的' }, 409, 'originalCreditUnreadable'],
    ['原投稿者', 409, 'originalCreditUnreadable'],
    [{ name: '名'.repeat(65) }, 409, 'originalCreditUnreadable'],
    [null, 201, null],
    [{ name: '原投稿者', url: null }, 201, null],
  ]) {
    const original = JSON.stringify({ ...chart(), submittedBy: credit });
    const u = upstream({ original });
    const r = await handle(request({ ...input('合成口号'), chart: JSON.stringify(chart('合成口号')), target: changeOf(original) }), env(), u.fetcher);
    const reply = await r.json();
    assert.equal(r.status, status, JSON.stringify(credit) + JSON.stringify(reply));
    if (code) {
      assert.equal(reply.code, code);
      assert.equal(reply.error, '原文件的投稿署名无法读取，无法保留，请联系维护者。');
      assert.ok(!u.state.calls.some(call => call.endsWith('/git/trees')), 'nothing is built');
      assert.equal(u.state.pr, null);
    } else if (credit === null) {
      assert.equal(Object.hasOwn(u.state.content, 'submittedBy'), false);
    } else {
      assert.deepEqual(u.state.content.submittedBy, { name: '原投稿者' });
    }
  }
  // An original that is not UTF-8 JSON at all stops the change too.
  const broken = Buffer.from([0xff, 0xfe, 0x7b]);
  const u = upstream({ original: broken });
  const r = await handle(request({ ...input('合成口号'), chart: JSON.stringify(chart('合成口号')), target: changeOf(broken) }), env(), u.fetcher);
  assert.equal(r.status, 409);
  assert.equal((await r.json()).code, 'originalUnreadable');
});

test('a change to the authors the community pages show is listed in the pull request, before and after', async () => {
  const { handle } = await worker;
  const original = JSON.stringify({ ...chart(), submittedBy: { name: '原投稿者' } });
  const changed = chart('合成口号');
  changed.credits.authors = [{ name: '乙作者', url: 'https://example.com/b' }, { name: '丙作者' }];
  const u = upstream({ original });
  assert.equal((await handle(request({ ...input('合成口号'), chart: JSON.stringify(changed), target: changeOf(original) }), env(), u.fetcher)).status, 201);
  assert.deepEqual(u.state.content.credits.authors, changed.credits.authors);
  const lines = u.state.pr.body.split('\n');
  const at = lines.indexOf('作者变化（社区页显示的作者）');
  assert.ok(at > 0, u.state.pr.body);
  assert.deepEqual(lines.slice(at + 2, at + 10), ['原：', '', '    时间轴作者', '', '新：', '', '    乙作者 https://example.com/b', '    丙作者']);
  // The same authors: no such line.
  const v = upstream({ original });
  assert.equal((await handle(request({ ...input('合成口号'), chart: JSON.stringify(chart('合成口号')), target: changeOf(original) }), env(), v.fetcher)).status, 201);
  assert.doesNotMatch(v.state.pr.body, /作者变化/);
});

test('a change an earlier Worker already opened is found under its old branch name, not opened twice', async () => {
  const { handle } = await worker;
  const original = JSON.stringify({ ...chart(), submittedBy: { name: '原投稿者' } });
  const target = changeOf(original);
  const sent = chart('合成口号');
  // The earlier Worker signed the sent chart with its sender and named the branch from that.
  const legacy = JSON.stringify({ ...sent, submittedBy: { name: '投稿昵称', url: 'https://example.com/profile' } }, null, 2) + '\n';
  const legacyBranch = 'submission/' + createHash('sha256').update(JSON.stringify([target.path, target.sha256, legacy])).digest('hex');
  const u = upstream({ original });
  u.state.pr = { head: { ref: legacyBranch, repo: { full_name: 'alexpsz/cheerbook' } }, base: { ref: 'main' }, number: 7 };
  const r = await handle(request({ ...input('合成口号'), chart: JSON.stringify(sent), target }), env(), u.fetcher);
  assert.deepEqual(u.state.errors, []);
  assert.equal(r.status, 201);
  assert.deepEqual(await r.json(), { url: 'https://github.com/alexpsz/cheerbook/pull/7' });
  assert.ok(!u.state.calls.some(call => call.endsWith('/git/refs')));
  // A new file is looked up once, under its one name.
  const v = upstream();
  assert.equal((await handle(request(input()), env(), v.fetcher)).status, 201);
  assert.equal(v.state.calls.filter(call => call.endsWith('/pulls')).length, 2);
});

const treeOf = (base, content) => createHash('sha1').update(base + '\0' + content).digest('hex');

/** `upstream` with trees named by what they hold, and a submission branch already there (`branch`: its commit's
 *  tree content and parent) without a pull request, as a Worker stopped between the branch and the pull request
 *  leaves it. Records ref moves in state.moved and the content of the tree the new commit is made from. */
function strandedBranch(options, branch) {
  const u = upstream(options);
  const stranded = sha(9);
  let head = stranded;
  u.state.moved = [];
  u.state.trees = [];
  const fetcher = async (address, init = {}) => {
    const url = new URL(address);
    if (url.hostname !== 'api.github.com' || !url.pathname.startsWith('/repos/')) return u.fetcher(address, init);
    const api = url.pathname.slice('/repos/alexpsz/cheerbook'.length);
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    if (api === '/git/trees') {
      u.state.calls.push(api);
      u.state.trees.push(JSON.parse(body.tree[0].content));
      return resp({ sha: treeOf(body.base_tree, body.tree[0].content) }, 201);
    }
    if (api === '/git/commits' && body) {
      u.state.calls.push(api);
      u.state.committed = body;
      return resp({ sha: body.parents[0] === stranded ? sha(8) : sha(4) }, 201);
    }
    if (api === '/git/refs') { u.state.calls.push(api); return resp({}, 422); }
    if (api.startsWith('/git/ref/heads/submission/')) { u.state.calls.push(api); return resp({ object: { sha: head } }); }
    if (api === '/git/commits/' + stranded) { u.state.calls.push(api); return resp({ tree: { sha: treeOf(branch.baseTree || sha(2), branch.content) }, parents: [{ sha: branch.parent }] }); }
    if (api === '/git/commits/' + sha(8)) return resp(u.state.adopted);
    if (api.startsWith('/compare/' + stranded + '...')) return resp({ merge_base_commit: { sha: branch.parent } });
    // An older main the branch was made on: in main's history, with a tree of its own.
    if (branch.baseTree && api.startsWith('/compare/')) { u.state.calls.push(api); return resp({ merge_base_commit: { sha: branch.parent } }); }
    if (branch.baseTree && api === '/git/commits/' + branch.parent) { u.state.calls.push(api); return resp({ tree: { sha: branch.baseTree } }); }
    if (api.startsWith('/git/refs/heads/submission/')) {
      u.state.calls.push(api);
      assert.equal(init.method, 'PATCH');
      u.state.moved.push({ ref: api.slice('/git/refs/heads/'.length), ...body });
      if (options.movedAfterCheck) return resp({}, 422);
      head = body.sha;
      u.state.adopted = { tree: { sha: u.state.committed.tree }, parents: u.state.committed.parents.map(sha => ({ sha })) };
      return resp({ object: { sha: body.sha } });
    }
    return u.fetcher(address, init);
  };
  return { state: u.state, fetcher };
}

test('a change whose branch an earlier Worker made under its old name, with no pull request yet, is taken over (only that one)', async () => {
  const { handle } = await worker;
  const original = JSON.stringify({ ...chart(), submittedBy: { name: '原投稿者' } });
  const target = changeOf(original);
  const sent = chart('合成口号');
  // What the earlier Worker wrote on the branch: the change signed by its sender, on the same main.
  const legacy = JSON.stringify({ ...sent, submittedBy: { name: '投稿昵称', url: 'https://example.com/profile' } }, null, 2) + '\n';
  const legacyBranch = 'submission/' + createHash('sha256').update(JSON.stringify([target.path, target.sha256, legacy])).digest('hex');
  const u = strandedBranch({ original }, { content: legacy, parent: sha(1) });
  const r = await handle(request({ ...input('合成口号'), chart: JSON.stringify(sent), target }), env(), u.fetcher);
  assert.deepEqual(u.state.errors, []);
  assert.equal(r.status, 201, JSON.stringify(await r.clone().json()));
  assert.deepEqual(await r.json(), { url: 'https://github.com/alexpsz/cheerbook/pull/42' });
  // The branch moves to this change, which keeps the original credit; the pull request opens from it.
  assert.deepEqual(u.state.moved, [{ ref: legacyBranch, sha: sha(8), force: false }]);
  const own = JSON.stringify({ ...sent, submittedBy: { name: '原投稿者' } }, null, 2) + '\n';
  assert.deepEqual(u.state.committed.parents, [sha(9)]);
  assert.equal(u.state.committed.tree, treeOf(sha(2), own));
  assert.deepEqual(u.state.trees[0].submittedBy, { name: '原投稿者' });
  assert.equal(u.state.pr.head.ref, legacyBranch);
  assert.match(u.state.pr.body, /文件保留的原署名\n\n {4}原投稿者/);
  // Anything else on that branch (edited by hand, another change) still stops, and nothing is moved.
  for (const other of [legacy.replace('合成口号', '别的口号'), JSON.stringify({ ...sent, submittedBy: { name: '别人' } }, null, 2) + '\n']) {
    const v = strandedBranch({ original }, { content: other, parent: sha(1) });
    const refused = await handle(request({ ...input('合成口号'), chart: JSON.stringify(sent), target }), env(), v.fetcher);
    assert.equal(refused.status, 409);
    assert.equal((await refused.json()).code, 'branchDiffers');
    assert.deepEqual(v.state.moved, []);
    assert.equal(v.state.pr, null);
  }
  // Made on an older main: taken over the same way, and fast-forwarded on its original base.
  const older = strandedBranch({ original }, { content: legacy, parent: sha(5), baseTree: sha(6) });
  assert.equal((await handle(request({ ...input('合成口号'), chart: JSON.stringify(sent), target }), env(), older.fetcher)).status, 201);
  assert.deepEqual(older.state.errors, []);
  assert.deepEqual(older.state.moved, [{ ref: legacyBranch, sha: sha(8), force: false }]);
  assert.deepEqual(older.state.committed.parents, [sha(9)]);
  assert.equal(older.state.committed.tree, treeOf(sha(6), own));
  // If opening the PR was interrupted after the fast-forward, a retry reuses both commits.
  older.state.pr = null;
  assert.equal((await handle(request({ ...input('合成口号'), chart: JSON.stringify(sent), target }), env(), older.fetcher)).status, 201);
  assert.equal(older.state.moved.length, 1);
  // …but not when the branch holds it on another base than its own parent's.
  const mismatched = strandedBranch({ original }, { content: legacy, parent: sha(5), baseTree: sha(6) });
  const wrongBase = mismatched.fetcher;
  mismatched.fetcher = (address, init) => (new URL(address).pathname.endsWith('/git/commits/' + sha(5)) ? Promise.resolve(resp({ tree: { sha: sha(7) } })) : wrongBase(address, init));
  assert.equal((await handle(request({ ...input('合成口号'), chart: JSON.stringify(sent), target }), env(), mismatched.fetcher)).status, 409);
  assert.deepEqual(mismatched.state.moved, []);
  // This Worker's own stranded branch (the original credit kept) is reused as before, without moving it.
  const w = strandedBranch({ original }, { content: own, parent: sha(1) });
  assert.equal((await handle(request({ ...input('合成口号'), chart: JSON.stringify(sent), target }), env(), w.fetcher)).status, 201);
  assert.deepEqual(w.state.moved, []);
  // A new file has no earlier way of writing it: a branch that differs stops.
  const fresh = strandedBranch({}, { content: '{}', parent: sha(1) });
  const refusedNew = await handle(request(input()), env(), fresh.fetcher);
  assert.equal(refusedNew.status, 409);
  assert.deepEqual(fresh.state.moved, []);
});

test('a legacy submission branch moved after verification returns a conflict without opening a PR', async () => {
  const { handle } = await worker;
  const original = JSON.stringify({ ...chart(), submittedBy: { name: '原投稿者' } });
  const sent = chart('合成口号');
  const data = { ...input('合成口号'), chart: JSON.stringify(sent), target: changeOf(original) };
  const legacy = JSON.stringify({ ...sent, submittedBy: { name: data.nickname, url: data.contact } }, null, 2) + '\n';
  const u = strandedBranch({ original, movedAfterCheck: true }, { content: legacy, parent: sha(1) });
  const result = await handle(request(data), env(), u.fetcher);
  assert.equal(u.state.moved.length, 1);
  assert.equal(result.status, 409);
  assert.equal((await result.json()).code, 'branchDiffers');
  assert.equal(u.state.pr, null);
});

test('an original that names a key twice cannot say which credit it has, so the change stops', async () => {
  const { handle } = await worker;
  const body = JSON.stringify(chart()).slice(1, -1);
  for (const original of [
    `{${body},"submittedBy":{"name":"甲"},"submittedBy":null}`,
    `{${body},"submittedBy":{"name":"甲","name":"乙"}}`,
    `{${body},"generator":"合成","generator":"合成"}`,
  ]) {
    const u = upstream({ original });
    const r = await handle(request({ ...input('合成口号'), chart: JSON.stringify(chart('合成口号')), target: changeOf(original) }), env(), u.fetcher);
    const reply = await r.json();
    assert.equal(r.status, 409, original);
    assert.deepEqual(reply, { error: '原文件里有重复的项目，无法确定原署名，请联系维护者。', code: 'originalAmbiguous' });
    assert.ok(!u.state.calls.some(call => call.endsWith('/git/trees')));
  }
});

test('a very long link never makes the pull request body too long for GitHub', async () => {
  const { handle } = await worker;
  const long = 'https://example.com/' + 'a'.repeat(70000);
  const original = JSON.stringify({ ...chart(), submittedBy: { name: '原投稿者', url: long } });
  const changed = chart('合成口号');
  changed.credits.authors = [{ name: '乙作者', url: long }];
  const u = upstream({ original });
  const r = await handle(request({ ...input('合成口号'), chart: JSON.stringify(changed), target: changeOf(original) }), env(), u.fetcher);
  assert.deepEqual(u.state.errors, []);
  assert.equal(r.status, 201);
  assert.ok(u.state.pr.body.length < 65536, String(u.state.pr.body.length));
  assert.ok(u.state.pr.body.length < 2000, String(u.state.pr.body.length));
  // The file keeps the links whole; the page shows the start of each and says where the rest is.
  assert.equal(u.state.content.submittedBy.url, long);
  assert.equal(u.state.content.credits.authors[0].url, long);
  assert.equal(u.state.pr.body.split('（链接过长，完整内容见文件差异）').length, 3);
  // The changer's contact is on the page only (the file keeps the original credit): it is never shortened.
  const contact = 'https://example.com/' + 'c'.repeat(240);
  const w = upstream({ original });
  assert.equal((await handle(request({ ...input('合成口号'), contact, chart: JSON.stringify(changed), target: changeOf(original) }), env(), w.fetcher)).status, 201);
  assert.ok(w.state.pr.body.split('\n').includes('    ' + contact), 'changer contact whole');
  // Many long authors: the lists give way to a pointer, and the body stays within the budget.
  const many = chart('合成口号');
  const longish = 'https://example.com/' + 'b'.repeat(10000);
  many.credits.authors = Array.from({ length: 16 }, (_, i) => ({ name: '作者'.repeat(30) + i, url: longish + i }));
  const manyOriginal = JSON.stringify({ ...chart(), credits: { ...chart().credits, authors: Array.from({ length: 20 }, (_, i) => ({ name: '原'.repeat(60) + i, url: longish })) } });
  const v = upstream({ original: manyOriginal });
  assert.equal((await handle(request({ ...input('合成口号'), chart: JSON.stringify(many), target: changeOf(manyOriginal) }), env(), v.fetcher)).status, 201);
  assert.ok(v.state.pr.body.length <= 65536, String(v.state.pr.body.length));
});

test('a change sent to an older and a newer Worker at once meets on one branch, so one pull request', async () => {
  const { handle } = await worker;
  const original = JSON.stringify({ ...chart(), submittedBy: { name: '原投稿者' } });
  const target = changeOf(original);
  const sent = chart('合成口号');
  const named = JSON.stringify({ ...sent, submittedBy: { name: '投稿昵称', url: 'https://example.com/profile' } }, null, 2) + '\n';
  const olderBranch = 'submission/' + createHash('sha256').update(JSON.stringify([target.path, target.sha256, named])).digest('hex');
  // The older Worker creates the branch and its pull request #7 while this request is between its lookup and its ref.
  const u = upstream({ original });
  u.state.ref = true;
  const fetcher = async (address, init = {}) => {
    const route = new URL(address).pathname;
    if (route.endsWith('/git/refs') && init.body) {
      assert.equal(JSON.parse(init.body).ref, 'refs/heads/' + olderBranch);
      u.state.pr = { head: { ref: olderBranch, repo: { full_name: 'alexpsz/cheerbook' } }, base: { ref: 'main' }, number: 7 };
    }
    return u.fetcher(address, init);
  };
  const r = await handle(request({ ...input('合成口号'), chart: JSON.stringify(sent), target }), env(), fetcher);
  assert.deepEqual(u.state.errors, []);
  assert.deepEqual(await r.json(), { url: 'https://github.com/alexpsz/cheerbook/pull/7' });
  assert.equal(r.status, 201);
});

