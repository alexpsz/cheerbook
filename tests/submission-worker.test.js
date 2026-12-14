'use strict';
const { cue, suite, assert, expectAll, readSample } = require('./helpers.cjs'),
  { createHash, verify } = require('node:crypto'),
  W = require('./fixtures/worker.cjs');
const worker = import('../worker/index.js'),
  handle = async (...args) => (await worker).handle(...args);
const { publicKey, origin, post: request } = W;
const env = () =>
  W.env({ SUBMISSION_RATE_LIMITER: { limit: async input => ({ success: input.key === '192.0.2.1' }) } }); // Allow only the sender's IP.
const chart = text => W.chart({ events: text ? [{ kind: 'call', start: 9, end: 10, text }] : [] }),
  recording = chart().song;
const fileWith = fields => ({ chart: JSON.stringify({ ...chart(), ...fields }) });
const input = text => ({
  chart: JSON.stringify(chart(text)),
  token: 'synthetic',
  nickname: '投稿昵称',
  contact: 'https://example.com/profile',
  rightsConfirmed: true,
});
const submitFile = fields => submit({ ...input(), ...fileWith(fields) });
// The file most changes are made to, credited to its first submitter, and how a change names the file it changes.
const creditedFile = submittedBy => fileWith({ submittedBy }).chart,
  original = creditedFile({ name: '原投稿者' });
const changeOf = original => ({
  path: 'cheers/合成团/合成星/原文件.cheer.json',
  sha256: createHash('sha256').update(original).digest('hex'),
});
const target = changeOf(original);
const sent = chart('合成口号'); // Default change as signed by the older Worker, with the branch derived from its sender.
const editRequest = (target, replacement = sent) => ({
  ...input('合成口号'),
  chart: JSON.stringify(replacement),
  target,
});
const legacy =
  JSON.stringify({ ...sent, submittedBy: { name: '投稿昵称', url: 'https://example.com/profile' } }, null, 2) + '\n';
const legacyBranch =
  'submission/' +
  createHash('sha256')
    .update(JSON.stringify([target.path, target.sha256, legacy]))
    .digest('hex');
const earlierPull = {
    head: { ref: legacyBranch, repo: { full_name: 'alexpsz/cheerbook' } },
    base: { ref: 'main' },
    number: 7,
  },
  { resp, sha } = W;
const send = (service, data) => handle(request(data), env(), service.fetcher);
async function submit(data, options) {
  const service = upstream(options);
  return { state: service.state, response: await send(service, data) };
}
function upstream(options = {}, commitId) {
  const { state, reply } = W.repository(options, commitId);
  Object.assign(state, { calls: [], content: null, errors: [] });
  async function fetcher(address, init = {}) {
    const url = new URL(address),
      api = url.pathname;
    state.calls.push(url.hostname + api);
    try {
      assert.equal(init.redirect, 'manual', 'workerd requires manual redirect handling');
      if (url.hostname === 'challenges.cloudflare.com') {
        expectAll
          .equal(api, '/turnstile/v0/siteverify')
          .equal(init.body.get('secret'), 'synthetic-secret')
          .equal(init.body.get('remoteip'), '192.0.2.1');
        return resp(options.challenge || W.verified);
      }
      if (url.hostname === 'lrclib.net') {
        assert.deepEqual([...url.searchParams.keys()], ['track_name', 'artist_name', 'duration']);
        return options.lyrics ? resp(options.lyrics) : resp({}, 404);
      }
      assert.equal(url.origin, 'https://api.github.com');
      const body = init.body === undefined ? undefined : JSON.parse(init.body);
      if (api === W.token) {
        const [header, payload, signature] = init.headers.Authorization.slice(7).split('.');
        assert.ok(
          verify('RSA-SHA256', Buffer.from(header + '.' + payload), publicKey, Buffer.from(signature, 'base64url'))
        );
        assert.equal(JSON.parse(Buffer.from(payload, 'base64url')).iss, '12');
        assert.deepEqual(body, {
          repositories: ['cheerbook'],
          permissions: { contents: 'write', pull_requests: 'write' },
        });
        return resp({ token: 'temporary' }, 201);
      }
      expectAll.equal(init.headers.Authorization, 'Bearer temporary').ok(api.startsWith('/repos/alexpsz/cheerbook/'));
      const route = api.slice(W.repo.length);
      if (route.startsWith('/contents/')) {
        assert.equal(url.searchParams.get('ref'), state.base);
      } else if (route === '/git/trees') {
        expectAll
          .equal(body.tree.length, 1)
          .match(body.tree[0].path, /^cheers\//)
          .equal(body.tree[0].mode, '100644');
        state.content = JSON.parse(body.tree[0].content);
      } else if (route === '/git/refs') assert.match(body.ref, /^refs\/heads\/submission\/[a-f0-9]{64}$/);
      const result = reply(route, body);
      if (route === '/pulls' && body && result.status === 201)
        expectAll.equal(body.base, 'main').match(body.head, /^submission\/[a-f0-9]{64}$/);
      if (result) return result;
      assert.fail('unexpected upstream call: ' + api);
    } catch (error) {
      state.errors.push(error);
      throw error;
    }
  }
  return { state, fetcher, reply };
}
suite
  .test('public config exposes only site key, missing setup fails closed, origin and rate are enforced', async () => {
    const config = new Request(origin + '/api/submissions/config');
    expectAll
      .deepEqual(await (await handle(config, env())).json(), { siteKey: 'synthetic-site' })
      .equal((await handle(config, {})).status, 503);
    assert.equal((await handle(request(input(), { origin: 'https://example.com' }), env())).status, 403);
    assert.equal((await handle(request(input(), { 'CF-Connecting-IP': '192.0.2.2' }), env())).status, 429);
    assert.equal((await handle(request('x'.repeat(2 * 512 * 1024 + 12 * 1024 + 1)), env())).status, 413);
  })
  .from(
    'valid accountless submission uses scoped, signed App token and receives an idempotent PR',
    () => upstream(),
    async u => {
      const data = input(),
        withReference = chart();
      withReference.credits.references = [{ kind: 'video', url: 'https://example.com/reference' }];
      data.chart = JSON.stringify(withReference);
      for (let i = 0; i < 2; i++) {
        const r = await send(u, data);
        expectAll
          .deepEqual(u.state.errors, [])
          .equal(r.status, 201)
          .deepEqual(await r.json(), { url: 'https://github.com/alexpsz/cheerbook/pull/42' });
      }
      expectAll.equal(u.state.calls.filter(c => c.endsWith('/git/refs')).length, 1).equal(u.state.pr.draft, false);
      expectAll
        .match(u.state.pr.body, /https:\/\/example.com\/profile/)
        .deepEqual(u.state.content.credits.authors, [{ name: '时间轴作者' }]);
      assert.deepEqual(u.state.content.credits.references, withReference.credits.references);
      expectAll
        .deepEqual(u.state.content.submittedBy, { name: '投稿昵称', url: data.contact })
        .ok(!u.state.calls.some(c => c.startsWith('lrclib.net')));
    }
  )
  .test('human verification checks token presence, successful result, hostname and action before GitHub', async () => {
    for (const challenge of [
      { success: false },
      { success: true, action: 'submit_chart', hostname: 'example.com' },
      { success: true, action: 'other', hostname: 'cheerbook.kozueginko.com' },
    ]) {
      const u = upstream({ challenge });
      expectAll.equal((await send(u, input())).status, 403).equal(u.state.calls.length, 1);
    }
    assert.equal((await handle(request({ ...input(), token: '' }), env())).status, 403);
  })
  .from(
    'invalid file, hidden lyric field, unrecognized fields, oversize, unsafe path and metadata stop before GitHub',
    () => input(),
    async valid => {
      for (const [fields, status] of [
        [fileWith({ version: '1' }), 422],
        [{ chart: valid.chart.replace('"version":1', '"version":1,"version":1') }, 422],
        [fileWith({ other: { lines: ['synthetic'] } }), 422],
        [fileWith({ fileFromEditor: 'private' }), 422],
        [fileWith({ credits: { ...chart().credits, references: [{ kind: 'video', localNote: 'private' }] } }), 422],
        [{ chart: ' '.repeat(512 * 1024 + 1) }, 413],
        [{ rightsConfirmed: false }, 422],
        [{ nickname: 'a'.repeat(65) }, 422],
        [{ contact: 'https://example.com/' + 'a'.repeat(301) }, 422],
        [{ contact: 'test@example.com' }, 422],
        [{ target: { path: 'cheers/../x/y.cheer.json', sha256: '0'.repeat(64) } }, 422],
      ]) {
        const { state, response } = await submit({ ...valid, ...fields });
        expectAll
          .equal(response.status, status, JSON.stringify(await response.json()))
          .ok(!state.calls.some(call => call.startsWith('api.github.com')));
      }
    }
  )
  .test('a known lyric match blocks; unmatched recording is draft; verified nonmatch is ready', async () => {
    const rec = {
      trackName: recording.title,
      artistName: recording.artist,
      duration: 66,
      plainLyrics: '合成原文四个字',
    };
    for (const [lyrics, text, status, draft] of [
      [rec, '原文四个字', 422, null],
      [null, '合成口号', 201, true],
      [{ ...rec, duration: 99 }, '合成口号', 201, true],
      [rec, '合成口号', 201, false],
    ]) {
      const { state, response } = await submit(input(text), { lyrics });
      expectAll.deepEqual(state.errors, []).equal(response.status, status);
      if (draft === null) assert.ok(!state.calls.some(c => c.startsWith('api.github.com')));
      else assert.equal(state.pr.draft, draft);
    }
  })
  .test(
    'explicit revisions require original digest and keep prior authors, no accidental overwrite or recreation',
    async () => {
      const original = creditedFile({ name: '第一次投稿者' }),
        target = changeOf(original);
      for (const [base, override, status] of [
        [original, { chart: original, target, contact: '@Synthetic' }, 201],
        [original, {}, 409],
        [null, { target }, 409],
        [original, { target: { ...target, sha256: '0'.repeat(64) } }, 409],
      ]) {
        const { state, response } = await submit({ ...input(), ...override }, { original: base });
        expectAll.deepEqual(state.errors, []).equal(response.status, status, JSON.stringify(await response.json()));
        if (status !== 201) assert.ok(!state.refs.size);
        else {
          assert.deepEqual(
            state.content.submittedBy,
            { name: '第一次投稿者' },
            'Keep the original credit and identify the submitter in the pull request'
          );
          expectAll
            .equal(state.content.credits.authors[0].name, '时间轴作者')
            .equal(state.pr.title, '修改应援时间轴（免账号投稿）');
          const lines = state.pr.body.split('\n');
          assert.ok(
            lines.includes('修改者的公开昵称') &&
              lines.includes('    投稿昵称') &&
              lines.includes('    https://x.com/Synthetic'),
            state.pr.body
          );
          assert.ok(lines.includes('文件保留的原署名') && lines.includes('    第一次投稿者'), state.pr.body);
        }
      }
    }
  );
suite
  .test(
    'a change keeps the original file’s credit exactly, and never takes one from the chart it was sent with',
    async () => {
      const run = async (original, sent) => {
        const { state, response } = await submit(editRequest(changeOf(original), sent), { original });
        expectAll
          .deepEqual(state.errors, [])
          .equal(response.status, 201, JSON.stringify(await response.clone().json()));
        return state;
      };
      const credited = creditedFile({ name: '原投稿者', url: 'https://example.com/original' });
      let state = await run(credited, {
        ...chart('合成口号'),
        submittedBy: { name: '冒名', url: 'https://example.com/forged' },
      });
      assert.deepEqual(
        state.content.submittedBy,
        { name: '原投稿者', url: 'https://example.com/original' },
        'Keep original credit including the link'
      );
      expectAll
        .deepEqual(state.content.events, [{ kind: 'call', start: 9, end: 10, text: '合成口号' }])
        .doesNotMatch(state.pr.body, /冒名|forged/);
      assert.ok(state.pr.body.split('\n').includes('    原投稿者 https://example.com/original'), state.pr.body);
      state = await run(JSON.stringify(chart()), { ...chart('合成口号'), submittedBy: { name: '冒名' } });
      assert.equal(
        Object.hasOwn(state.content, 'submittedBy'),
        false,
        'Updating an uncredited pull request must add no submitter credit'
      );
      assert.ok(state.pr.body.split('\n').includes('原文件没有投稿署名，修改后也不写入。'), state.pr.body);
      assert.match(state.pr.body, /投稿昵称/);
      const fresh = await submitFile({ submittedBy: { name: '冒名' } });
      assert.equal(fresh.response.status, 201, 'Accept a new file with submitter credit');
      assert.deepEqual(fresh.state.content.submittedBy, { name: '投稿昵称', url: 'https://example.com/profile' });
    }
  )
  .from(
    'two people sending the same change each get their own branch and pull request',
    () => [],
    async branches => {
      for (const nickname of ['甲投稿者', '乙投稿者', '甲投稿者']) {
        const { state, response } = await submit({ ...editRequest(target), nickname }, { original });
        expectAll.deepEqual(state.errors, []).equal(response.status, 201).match(state.pr.body, new RegExp(nickname));
        branches.push(state.pr.head.ref);
      }
      expectAll.notEqual(branches[0], branches[1]).equal(branches[0], branches[2]);
    }
  )
  .from(
    'a retried change finds the same branch, so it is not sent twice',
    () => [upstream({ original, interrupt: true }), editRequest(target)],
    async ([u, data]) => {
      assert.equal((await send(u, data)).status, 502);
      const r = await send(u, data);
      expectAll.deepEqual(u.state.errors, []).equal(r.status, 201);
      expectAll
        .equal(u.state.calls.filter(call => call.endsWith('/git/refs')).length, 2)
        .deepEqual(u.state.content.submittedBy, { name: '原投稿者' });
    }
  )
  .from(
    'ref survives interrupted PR creation and advances on main without duplicate PR',
    () => [upstream({ interrupt: true }), input()],
    async ([u, data]) => {
      assert.equal((await send(u, data)).status, 502);
      u.state.base = sha(5);
      const r = await send(u, data);
      expectAll.deepEqual(u.state.errors, []).equal(r.status, 201).equal(u.state.pr.number, 42);
    }
  )
  .from(
    'actual Worker schema engine agrees with all published fixture expectations',
    () => import('../worker/chart.js'),
    async ({ validateSchema }) => {
      for (const { file, schema } of JSON.parse(readSample('expected.json')).samples) {
        if (schema !== null)
          assert.equal(validateSchema(JSON.parse(readSample(file, 'utf8').replace(/^\uFEFF/, ''))), schema, file);
      }
    }
  )
  .test(
    'a new submission with videos goes through like any other; their content is checked and published as written',
    async () => {
      const videos = [
        cue.youtube('Synth0Video', 2, 'mv'),
        { platform: 'bilibili', id: 'BV1Fa4y1z7Qx', page: 2, start: -1.5 },
      ];
      const { state, response } = await submitFile({ videos });
      assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
      expectAll.deepEqual(state.errors, []).equal(state.pr.draft, false).deepEqual(state.content.videos, videos);
      for (const bad of [
        [{ platform: 'youtube', id: 'Synth0Video', title: '自由文字' }],
        [{ platform: 'synthvid', id: 'x' }],
        [cue.youtube('short')],
        [cue.youtube('Synth0Video'), cue.youtube('Synth0Video', 3)],
      ]) {
        const { state, response } = await submitFile({ videos: bad });
        expectAll
          .equal(response.status, 422, JSON.stringify(bad))
          .ok(!state.calls.some(call => call.startsWith('api.github.com')));
      }
    }
  )
  .rows(
    'the page language the submitter used is one line in the pull request, and only a known one',
    () => [
      ['ja', '投稿者语言：ja'],
      ['fr', null],
      [undefined, null],
    ],
    async ([locale, line]) => {
      const { state, response } = await submit({ ...input(), ...(locale === undefined ? {} : { locale }) });
      expectAll.deepEqual(state.errors, []).equal(response.status, 201);
      if (line) assert.ok(state.pr.body.split('\n').includes(line), locale);
      else assert.doesNotMatch(state.pr.body, /投稿者语言/, String(locale));
      assert.equal(state.pr.title, '新增应援时间轴（免账号投稿）');
    }
  )
  .test(
    'a submission may name its content language; it is published as written, and a bad tag stops before GitHub',
    async () => {
      const { state, response } = await submitFile({ language: 'zh-Hans' });
      expectAll
        .equal(response.status, 201, JSON.stringify(await response.clone().json()))
        .equal(state.content.language, 'zh-Hans');
      for (const bad of ['zh_Hans', '中文', 7, 'de-1901-1901']) {
        const { state, response } = await submitFile({ language: bad });
        expectAll
          .equal(response.status, 422, JSON.stringify(bad))
          .ok(!state.calls.some(call => call.startsWith('api.github.com')));
      }
    }
  )
  .test(
    'an original credit that is there but cannot be read stops the change; a missing or null one stays missing',
    async () => {
      const unreadable = [
        { url: 'https://example.com/only-link' },
        { name: '', url: 'https://example.com/x' },
        { name: '原投稿者', note: '多出来的' },
        '原投稿者',
        { name: '名'.repeat(65) },
      ];
      const rejected = unreadable.map(credit => [credit, 409, 'originalCreditUnreadable']);
      for (const [credit, status, code] of [
        ...rejected,
        [null, 201, null],
        [{ name: '原投稿者', url: null }, 201, null],
      ]) {
        const original = creditedFile(credit),
          { state, response } = await submit(editRequest(changeOf(original)), { original }),
          reply = await response.json();
        assert.equal(response.status, status, JSON.stringify(credit) + JSON.stringify(reply));
        if (code) {
          expectAll.equal(reply.code, code).equal(reply.error, '原文件的投稿署名无法读取，无法保留，请联系维护者。');
          assert.ok(!state.calls.some(call => call.endsWith('/git/trees')), 'nothing is built');
          assert.equal(state.pr, null);
        } else if (credit === null) assert.equal(Object.hasOwn(state.content, 'submittedBy'), false);
        else assert.deepEqual(state.content.submittedBy, { name: '原投稿者' });
      }
      const broken = Buffer.from([0xff, 0xfe, 0x7b]),
        { state, response } = await submit(editRequest(changeOf(broken)), { original: broken });
      expectAll
        .equal(response.status, 409, 'Reject changes when the original file is invalid UTF-8 JSON')
        .equal((await response.json()).code, 'originalUnreadable');
    }
  )
  .from(
    'a change to the authors the community pages show is listed in the pull request, before and after',
    () => chart('合成口号'),
    async changed => {
      changed.credits.authors = [{ name: '乙作者', url: 'https://example.com/b' }, { name: '丙作者' }];
      const { response, state } = await submit(editRequest(target, changed), { original });
      expectAll.equal(response.status, 201).deepEqual(state.content.credits.authors, changed.credits.authors);
      const lines = state.pr.body.split('\n'),
        at = lines.indexOf('作者变化（社区页显示的作者）');
      assert.ok(at > 0, state.pr.body);
      assert.deepEqual(lines.slice(at + 2, at + 10), [
        '原：',
        '',
        '    时间轴作者',
        '',
        '新：',
        '',
        '    乙作者 https://example.com/b',
        '    丙作者',
      ]);
      const same = await submit(editRequest(target), { original });
      expectAll
        .equal(same.response.status, 201, 'Accept a change with identical authors')
        .doesNotMatch(same.state.pr.body, /作者变化/);
    }
  )
  .from(
    'a change an earlier Worker already opened is found under its old branch name, not opened twice',
    () => upstream({ original }),
    async u => {
      u.state.prs.set(legacyBranch, earlierPull);
      const r = await send(u, editRequest(target));
      expectAll
        .deepEqual(u.state.errors, [])
        .equal(r.status, 201)
        .deepEqual(await r.json(), { url: 'https://github.com/alexpsz/cheerbook/pull/7' });
      assert.ok(!u.state.calls.some(call => call.endsWith('/git/refs')));
      const v = upstream();
      assert.equal((await send(v, input())).status, 201, 'Accept a new file under its single name');
      assert.equal(v.state.calls.filter(call => call.endsWith('/pulls')).length, 2);
    }
  );
const treeOf = (base, content) =>
  createHash('sha1')
    .update(base + '\0' + content)
    .digest('hex');
/** Simulate a Worker stopping after creating the branch but before opening its pull request. */ function strandedBranch(
  options,
  branch
) {
  const stranded = sha(9),
    { state, fetcher, reply } = upstream(options, body => (body.parents[0] === stranded ? sha(8) : sha(4)));
  Object.assign(state, { moved: [], trees: [] });
  state.commits.set(stranded, {
    tree: { sha: treeOf(branch.baseTree || sha(2), branch.content) },
    parents: [{ sha: branch.parent }],
  });
  if (branch.baseTree) state.commits.set(branch.parent, { tree: { sha: branch.baseTree } });
  async function resume(address, init = {}) {
    const url = new URL(address),
      route = url.pathname.slice(W.repo.length);
    if (
      url.hostname !== 'api.github.com' ||
      !url.pathname.startsWith(W.repo + '/') ||
      !/^\/(git|compare)\//.test(route)
    )
      return fetcher(address, init);
    const body = init.body && JSON.parse(init.body);
    state.calls.push(route);
    if (route === '/git/trees') {
      state.trees.push(JSON.parse(body.tree[0].content));
      return resp({ sha: treeOf(body.base_tree, body.tree[0].content) }, 201);
    }
    if (route.startsWith('/compare/')) return resp({ merge_base_commit: { sha: branch.parent } });
    if (route === '/git/refs' && !state.refs.has(body.ref)) state.refs.set(body.ref, stranded);
    if (route.startsWith('/git/refs/heads/submission/')) {
      assert.equal(init.method, 'PATCH');
      state.moved.push({ ref: route.slice('/git/refs/heads/'.length), ...body });
      if (options.movedAfterCheck) return resp({}, 422);
      state.refs.set(route.slice('/git/'.length), body.sha);
      return resp({ object: { sha: body.sha } });
    }
    return reply(route, body) ?? fetcher(address, init);
  }
  return { state, fetcher: resume };
}
suite
  .test(
    'a change whose branch an earlier Worker made under its old name, with no pull request yet, is taken over (only that one)',
    async () => {
      const u = strandedBranch({ original }, { content: legacy, parent: sha(1) }),
        r = await send(u, editRequest(target));
      expectAll.deepEqual(u.state.errors, []).equal(r.status, 201, JSON.stringify(await r.clone().json()));
      assert.deepEqual(await r.json(), { url: 'https://github.com/alexpsz/cheerbook/pull/42' });
      assert.deepEqual(
        u.state.moved,
        [{ ref: legacyBranch, sha: sha(8), force: false }],
        'Move the existing branch to the revision without force'
      );
      const own = JSON.stringify({ ...sent, submittedBy: { name: '原投稿者' } }, null, 2) + '\n';
      expectAll.deepEqual(u.state.committed.parents, [sha(9)]).equal(u.state.committed.tree, treeOf(sha(2), own));
      expectAll.deepEqual(u.state.trees[0].submittedBy, { name: '原投稿者' }).equal(u.state.pr.head.ref, legacyBranch);
      assert.match(u.state.pr.body, /文件保留的原署名\n\n {4}原投稿者/);
      // Anything else on that branch (edited by hand, another change) still stops, and nothing is moved.
      for (const other of [
        legacy.replace('合成口号', '别的口号'),
        JSON.stringify({ ...sent, submittedBy: { name: '别人' } }, null, 2) + '\n',
      ]) {
        const v = strandedBranch({ original }, { content: other, parent: sha(1) }),
          refused = await send(v, editRequest(target));
        expectAll.equal(refused.status, 409).equal((await refused.json()).code, 'branchDiffers');
        expectAll.deepEqual(v.state.moved, []).equal(v.state.pr, null);
      }
      const older = strandedBranch({ original }, { content: legacy, parent: sha(5), baseTree: sha(6) });
      assert.equal(
        (await send(older, editRequest(target))).status,
        201,
        'Fast-forward an older submission on its original base'
      );
      expectAll
        .deepEqual(older.state.errors, [])
        .deepEqual(older.state.moved, [{ ref: legacyBranch, sha: sha(8), force: false }]);
      expectAll
        .deepEqual(older.state.committed.parents, [sha(9)])
        .equal(older.state.committed.tree, treeOf(sha(6), own));
      older.state.prs.clear();
      assert.equal(
        (await send(older, editRequest(target))).status,
        201,
        'Reuse both commits on retry after an interrupted pull request'
      );
      assert.equal(older.state.moved.length, 1);
      const mismatched = strandedBranch({ original }, { content: legacy, parent: sha(5), baseTree: sha(6) }),
        wrongBase = mismatched.fetcher;
      mismatched.fetcher = (address, init) =>
        new URL(address).pathname.endsWith('/git/commits/' + sha(5))
          ? Promise.resolve(resp({ tree: { sha: sha(7) } }))
          : wrongBase(address, init);
      assert.equal(
        (await send(mismatched, editRequest(target))).status,
        409,
        'Reject the matching change if its branch uses a different base'
      );
      assert.deepEqual(mismatched.state.moved, []);
      const w = strandedBranch({ original }, { content: own, parent: sha(1) });
      assert.equal(
        (await send(w, editRequest(target))).status,
        201,
        'Reuse the stranded branch with the original credit without moving it'
      );
      assert.deepEqual(w.state.moved, []);
      const fresh = strandedBranch({}, { content: '{}', parent: sha(1) });
      expectAll
        .equal((await send(fresh, input())).status, 409, 'A different branch body must block a new file')
        .deepEqual(fresh.state.moved, []);
    }
  )
  .test('a legacy submission branch moved after verification returns a conflict without opening a PR', async () => {
    const u = strandedBranch({ original, movedAfterCheck: true }, { content: legacy, parent: sha(1) }),
      result = await send(u, editRequest(target));
    assert.equal(u.state.moved.length, 1);
    expectAll
      .equal(result.status, 409)
      .equal((await result.json()).code, 'branchDiffers')
      .equal(u.state.pr, null);
  })
  .from(
    'an original that names a key twice cannot say which credit it has, so the change stops',
    () => JSON.stringify(chart()).slice(1, -1),
    async body => {
      for (const original of [
        `{${body},"submittedBy":{"name":"甲"},"submittedBy":null}`,
        `{${body},"submittedBy":{"name":"甲","name":"乙"}}`,
        `{${body},"generator":"合成","generator":"合成"}`,
      ]) {
        const { state, response } = await submit(editRequest(changeOf(original)), { original }),
          reply = await response.json();
        expectAll.equal(response.status, 409, original).deepEqual(reply, {
          error: '原文件里有重复的项目，无法确定原署名，请联系维护者。',
          code: 'originalAmbiguous',
        });
        assert.ok(!state.calls.some(call => call.endsWith('/git/trees')));
      }
    }
  )
  .from(
    'a very long link never makes the pull request body too long for GitHub',
    () => 'https://example.com/' + 'a'.repeat(70000),
    async long => {
      const original = creditedFile({ name: '原投稿者', url: long }),
        changed = chart('合成口号');
      changed.credits.authors = [{ name: '乙作者', url: long }];
      const { state, response } = await submit(editRequest(changeOf(original), changed), { original });
      expectAll
        .deepEqual(state.errors, [])
        .equal(response.status, 201)
        .ok(state.pr.body.length < 65536, String(state.pr.body.length));
      assert.ok(state.pr.body.length < 2000, String(state.pr.body.length));
      assert.equal(
        state.content.submittedBy.url,
        long,
        'Keep full links in the file even when the page abbreviates them'
      );
      expectAll
        .equal(state.content.credits.authors[0].url, long)
        .equal(state.pr.body.split('（链接过长，完整内容见文件差异）').length, 3);
      const contact = 'https://example.com/' + 'c'.repeat(240),
        w = upstream({ original });
      assert.equal(
        (await send(w, { ...editRequest(changeOf(original), changed), contact })).status,
        201,
        'Accept the full contact for the update'
      );
      assert.ok(w.state.pr.body.split('\n').includes('    ' + contact), 'changer contact whole');
      const many = chart('合成口号'),
        longish = 'https://example.com/' + 'b'.repeat(10000);
      many.credits.authors = Array.from({ length: 16 }, (_, i) => ({ name: '作者'.repeat(30) + i, url: longish + i }));
      const manyOriginal = JSON.stringify({
        ...chart(),
        credits: {
          ...chart().credits,
          authors: Array.from({ length: 20 }, (_, i) => ({ name: '原'.repeat(60) + i, url: longish })),
        },
      });
      const v = upstream({ original: manyOriginal });
      assert.equal(
        (await send(v, editRequest(changeOf(manyOriginal), many))).status,
        201,
        'Accept long author lists within the body budget'
      );
      assert.ok(v.state.pr.body.length <= 65536, String(v.state.pr.body.length));
    }
  )
  .test('a change sent to an older and a newer Worker at once meets on one branch, so one pull request', async () => {
    const u = upstream({ original }); // Another Worker creates the branch and PR #7 between lookup and ref creation.
    u.state.refs.set('refs/heads/' + legacyBranch, sha(4));
    const fetcher = async (address, init = {}) => {
      if (new URL(address).pathname.endsWith('/git/refs') && init.body) {
        assert.equal(JSON.parse(init.body).ref, 'refs/heads/' + legacyBranch);
        u.state.prs.set(legacyBranch, earlierPull);
      }
      return u.fetcher(address, init);
    };
    const r = await handle(request(editRequest(target)), env(), fetcher);
    expectAll
      .deepEqual(u.state.errors, [])
      .deepEqual(await r.json(), { url: 'https://github.com/alexpsz/cheerbook/pull/7' })
      .equal(r.status, 201);
  });
