'use strict'; // Require a stable issue code alongside the Worker's Chinese error.
const { suite, assert, expectAll, ROOT, repoText, scriptsAt } = require('./helpers.cjs');
const { origin, env, post, verified, chart: emptyChart } = require('./fixtures/worker.cjs');
const sources = () => scriptsAt(ROOT, 'worker').map(file => [file, repoText('worker', file)]);
suite.from(
  'each reject call names a code: a literal camelCase word, or the code of a library problem',
  () => new Map(),
  codes => {
    let calls = 0;
    for (const [file, source] of sources())
      for (const match of source.matchAll(/\breject\(([^)]*)/g)) {
        if (/function reject\(/.test(source.slice(match.index - 9, match.index + 7))) continue;
        calls++;
        const literal = /^\s*\d{3},\s*'([a-z][A-Za-z]*)',\s*\S/.exec(match[1]),
          library = /^\s*422,\s*problem\.code,/.exec(match[1]);
        assert.ok(literal || library, `${file}: reject(${match[1].slice(0, 60)}…) 没有 code`);
        if (literal) codes.set(literal[1], (codes.get(literal[1]) || []).concat(file));
      }
    assert.ok(calls >= 45, String(calls));
    const libraryCodes = [...repoText('lib/library.js').matchAll(/(?:problem|add)\('([A-Za-z]+)[:']/g)].map(m => m[1]); // Keep library codes distinct.
    for (const code of libraryCodes) assert.ok(!codes.has(code), code);
    assert.ok(!codes.has('unavailable'), 'Reserve unavailable for the fallback reply');
  }
);
const chart = (overrides = {}) =>
  emptyChart({ events: [{ kind: 'note', start: 9, end: 10, text: '合成' }], ...overrides });
const challenge = async () => Response.json(verified);
const body = (overrides = {}) => ({
  chart: JSON.stringify(chart()),
  token: 'synthetic',
  nickname: '投稿昵称',
  rightsConfirmed: true,
  ...overrides,
});
suite
  .test('a leading byte order mark gets the community file error for new submissions and revisions', async () => {
    const { handle } = await import('../worker/index.js'),
      chart = '\uFEFF' + body().chart;
    for (const target of [null, { path: 'cheers/合成团/合成星/合成.cheer.json', sha256: 'a'.repeat(64) }]) {
      const response = await handle(post(body({ chart, target })), env(), challenge);
      expectAll.equal(response.status, 422).equal((await response.json()).code, 'bom');
    }
  })
  .test(
    'an original keeps its credit within the supplied byte range and accepts at most two leading marks',
    async () => {
      const { originalOf } = await import('../worker/chart.js'),
        credit = { name: 'Fixture' };
      const slice = n => {
        const bytes = Buffer.from('x' + '\uFEFF'.repeat(n) + JSON.stringify({ submittedBy: credit }) + 'y');
        return new DataView(bytes.buffer, bytes.byteOffset + 1, bytes.length - 2);
      };
      for (const n of [0, 1, 2]) assert.deepEqual(originalOf(slice(n)).credit, credit);
      const detached = new DataView(new ArrayBuffer(4));
      detached.buffer.transfer();
      for (const input of [null, undefined, detached, slice(3)])
        assert.throws(() => originalOf(input), { status: 409, code: 'originalUnreadable' });
    }
  )
  .test(
    'responses carry { error, code }: refusals, a format issue with its details, a library problem, and the fallback',
    async () => {
      const { handle } = await import('../worker/index.js'),
        read = async response => ({ status: response.status, ...(await response.json()) });
      assert.deepEqual(await read(await handle(new Request(origin + '/api/nothing'), env())), {
        status: 404,
        error: '找不到此接口。',
        code: 'notFound',
      });
      assert.deepEqual(await read(await handle(post(body(), { Origin: 'https://example.com' }), env())), {
        status: 403,
        error: '请从 CheerBook 制作页投稿。',
        code: 'origin',
      });
      assert.equal(
        (await read(await handle(post(body({ rightsConfirmed: false })), env(), challenge))).code,
        'rightsNotConfirmed'
      );
      const broken = await read(
        await handle(
          post(body({ chart: JSON.stringify(chart({ song: { title: '', artist: '合成团', duration: 66 } })) })),
          env(),
          challenge
        )
      );
      assert.equal(broken.status, 422, 'Reject malformed chart data');
      expectAll
        .equal(broken.code, 'issue')
        .deepEqual(broken.issue, { code: 'songTitle', path: 'song.title' })
        .equal(broken.error, '缺少歌名。');
      const shared = await read(
        await handle(
          post(
            body({
              chart: JSON.stringify(chart({ credits: { authors: [{ name: '时间轴作者' }], permission: 'unknown' } })),
            })
          ),
          env(),
          challenge
        )
      );
      expectAll.equal(shared.status, 422, 'Reject a library rule violation').equal(shared.code, 'notShareable');
      const derived = chart({
        credits: {
          authors: [{ name: '时间轴作者' }],
          permission: 'original',
          sources: [{ kind: 'video', url: 'https://example.com/v' }],
        },
      });
      const warned = await read(await handle(post(body({ chart: JSON.stringify(derived) })), env(), challenge));
      expectAll
        .equal(warned.status, 422, 'Refuse a format warning disallowed by library rules')
        .equal(warned.code, 'issue');
      expectAll
        .deepEqual(warned.issue, { code: 'derivedMarkedOriginal', path: 'credits.permission' })
        .match(warned.error, /^格式警告 derivedMarkedOriginal/);
      const failing = async () => {
        throw new Error('network');
      }; // Anything unforeseen: the same sentence as before, and a code.
      assert.deepEqual(await read(await handle(post(body()), env(), failing)), {
        status: 503,
        error: '投稿服务暂时不可用。草稿还在，请稍后重试。',
        code: 'unavailable',
      });
    }
  )
  .test(
    'the submitter’s page language is accepted and only noted in the pull request; anything else is ignored',
    async () => {
      const { submission } = await import('../worker/chart.js');
      expectAll
        .equal(submission(body({ locale: 'ja' })).locale, 'ja')
        .equal(submission(body({ locale: 'fr' })).locale, null);
      expectAll
        .equal(submission(body({ locale: { toString: () => 'ja' } })).locale, null)
        .equal(submission(body()).locale, null);
    }
  )
  .from(
    'a refusal’s extra fields never replace its error or code',
    () => repoText('worker', 'index.js'),
    index => {
      const replies = [...index.matchAll(/reply\(\{([^}]*error\.extra[^}]*)\}/g)].map(match =>
        match[1].replace(/\s+/g, ' ').trim()
      );
      assert.deepEqual(replies, ['...error.extra, error: error.message, code: error.code']);
    }
  );
