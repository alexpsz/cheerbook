'use strict'; // Use a synthetic host bridge, challenge and submission service to test the embedded page.
const {
    suite,
    assert,
    expectAll,
    builtSite,
    repoText,
    settled,
    textAt,
    existsAt,
    bytesAt,
    vm,
  } = require('./helpers.cjs'),
  { pageLinks } = require('./site-links.cjs');
const { EMBED_CSP, siteAsset } = require('../tools/build-site'),
  { service, success, rateLimited, accepted, refused } = require('./fixtures/submission.cjs');
const confirmed = { chart: '{"events":[]}', nickname: ' 合成昵称 ', contact: '', rightsConfirmed: true },
  source = siteAsset(repoText, 'submit/embed.js');
const embed = new vm.Script(source.replace("import('/editor/lib.js')", "importLib('/editor/lib.js')"), {
  filename: 'embed.js',
});
async function page({ host = true, configured, replies, broken = '', modules = null, words = null } = {}) {
  const messages = [],
    widgets = [],
    removed = [],
    { requests, fetch } = service({ configured, replies });
  const standalone = { hidden: true },
    challenge = {};
  let answer;
  const bridge = {
    postMessage(message) {
      messages.push(JSON.parse(JSON.stringify(message)));
      return message.type === 'payload' ? (answer = Promise.withResolvers()).promise : Promise.resolve(null); // Return payload only after consent.
    },
  };
  const context = {
    AbortSignal,
    setTimeout,
    clearTimeout,
    CB_MESSAGES: words,
    document: {
      getElementById: id => ({ challenge, standalone })[id],
      head: { append() {} },
      createElement: () => ({ remove() {} }),
    },
    window: {
      turnstile: {
        render(element, options) {
          if (broken === 'render') throw new Error('render');
          assert.equal(element, challenge);
          widgets.push(options);
          return widgets.length - 1;
        },
        remove(id) {
          if (broken === 'remove') throw new Error('remove');
          removed.push(id);
        },
      },
      ...(host ? { webkit: { messageHandlers: { cheerbookSubmission: bridge } } } : {}),
    },
    fetch,
  };
  assert.equal(source.split("import('/editor/lib.js')").length, 2); // Pass the editor bundle because the VM cannot resolve imports.
  context.importLib = specifier => (modules ? modules(specifier) : Promise.reject(new Error('no bundle')));
  embed.runInNewContext(context);
  await settled();
  const states = () => messages.filter(message => message.type === 'state').map(message => message.state);
  const solve = () => {
    widgets[0].callback('fixture-token');
    return states();
  };
  return {
    messages,
    requests,
    widgets,
    removed,
    standalone,
    states,
    solve,
    confirm: value => answer.resolve(value),
    close: () => answer.reject(new Error('closed')),
  };
}
/** A page whose challenge was solved and whose host then confirmed `payload`, a beat later. */
async function confirmSubmission(p, payload = confirmed) {
  p.solve();
  p.confirm(payload);
  await settled();
  return p;
}
const answered = async (options, payload) => confirmSubmission(await page(options), payload);
suite
  .from(
    'opened in a browser, the embedded page does nothing but point to the editor',
    () => page({ host: false }),
    p => {
      expectAll.equal(p.standalone.hidden, false).equal(p.requests.length, 0).equal(p.widgets.length, 0);
    }
  )
  .from(
    'an unavailable service is reported to the host and asks for nothing',
    () => page({ configured: false }),
    p => {
      expectAll.deepEqual(p.states(), ['loading', 'unavailable']).deepEqual(
        p.requests.map(request => request.url),
        ['/api/submissions/config']
      );
      expectAll
        .equal(
          p.messages.some(message => message.type === 'payload'),
          false
        )
        .equal(p.standalone.hidden, true);
    }
  )
  .from(
    'the chart is sent once, with the token, only after the challenge and the confirmation in the app',
    () => page({ replies: [success] }),
    async p => {
      expectAll
        .deepEqual(p.states(), ['loading', 'challenge'])
        .equal(p.widgets[0].action, 'submit_chart')
        .equal(p.widgets[0].sitekey, 'test-only');
      assert.equal(p.messages.filter(message => message.type === 'payload').length, 1);
      expectAll
        .equal(p.requests.length, 1, 'nothing is posted while waiting')
        .deepEqual(p.solve(), ['loading', 'challenge', 'verified']);
      await settled();
      assert.equal(p.requests.length, 1, 'a solved challenge alone posts nothing');
      p.confirm(confirmed);
      await settled();
      assert.deepEqual(
        p.requests.map(request => request.url),
        ['/api/submissions/config', '/api/submissions']
      );
      const { options } = p.requests[1];
      expectAll.equal(options.method, 'POST').equal(options.credentials, 'omit').equal(options.redirect, 'error');
      assert.deepEqual(JSON.parse(options.body), {
        chart: '{"events":[]}',
        nickname: '合成昵称',
        contact: '',
        token: 'fixture-token',
        rightsConfirmed: true,
        locale: 'en',
      });
      assert.deepEqual(p.removed, [0], 'the spent challenge is removed');
      expectAll
        .deepEqual(p.messages.at(-1), { type: 'result', url: 'https://github.com/alexpsz/cheerbook/pull/17' })
        .deepEqual(p.states().at(-1), 'sending');
    }
  )
  .test('the host, challenge and submission service receive the selected language', async () => {
    const words = { locale: 'ko', messages: { 'messages.submit.loading': '원고 준비' } },
      p = await page({ words, replies: [success] });
    expectAll
      .equal(p.messages[0].message, words.messages['messages.submit.loading'])
      .equal(p.widgets[0].language, 'ko');
    const { requests } = await confirmSubmission(p);
    assert.equal(JSON.parse(requests[1].options.body).locale, 'ko');
  })
  .test('nothing is posted without rights confirmed, a nickname, a chart, or a live token', async () => {
    for (const payload of [
      { ...confirmed, rightsConfirmed: false },
      { ...confirmed, rightsConfirmed: 'true' },
      { ...confirmed, nickname: '  ' },
      { ...confirmed, chart: '' },
      { ...confirmed, chart: {} },
      { ...confirmed, contact: 3 },
      null,
      'text',
    ]) {
      const p = await answered({ replies: [success] }, payload);
      expectAll.equal(p.requests.length, 1, JSON.stringify(payload)).equal(p.messages.at(-1).type, 'failure');
    }
    const expired = await page({ replies: [success] });
    expired.solve();
    expired.widgets[0]['expired-callback']();
    assert.equal(expired.states().at(-1), 'unavailable', 'Handle challenge expiry during form entry');
    expired.confirm(confirmed);
    await settled();
    expectAll.equal(expired.requests.length, 1).match(expired.messages.at(-1).message, /验证已过期/);
    const closed = await page({ replies: [success] });
    closed.solve();
    const before = closed.messages.length;
    closed.close();
    await settled();
    expectAll
      .equal(closed.requests.length, 1, 'Closing the panel must prevent a submission post')
      .equal(closed.messages.length, before);
  })
  .rows(
    "a refusal shows the service's reason; an unknown outcome and a foreign link are failures",
    () => [
      [refused({ error: '同名文件已经存在。' }), /同名文件已经存在/],
      [refused({}), /投稿失败/],
      [refused({ error: ' \n' }), /投稿失败/],
      [accepted({ url: 'https://github.com/someone/else/pull/1' }), /未收到可核对/],
      [accepted({ url: 'https://github.com/alexpsz/cheerbook/pull/1/files' }), /未收到可核对/],
      [new TypeError('network'), /暂时无法确认/],
      [
        {
          ok: true,
          json: async () => {
            throw new SyntaxError('not json');
          },
        },
        /暂时无法确认/,
      ],
    ],
    async ([reply, expected]) => {
      const p = await answered({ replies: [reply] }),
        last = p.messages.at(-1);
      expectAll
        .equal(last.type, 'failure')
        .match(last.message, expected)
        .equal(p.requests.length, 2, 'one attempt per challenge');
    }
  )
  .test('every way out is reported: a check that cannot be shown, and one that cannot be removed', async () => {
    const hidden = await page({ broken: 'render', replies: [success] });
    assert.deepEqual(hidden.states(), ['loading', 'challenge', 'unavailable']);
    expectAll
      .equal(
        hidden.messages.some(message => message.type === 'payload'),
        false,
        'no chart is asked for without a check'
      )
      .equal(hidden.requests.length, 1);
    const kept = await answered({ broken: 'remove', replies: [success] });
    assert.equal(kept.requests.length, 2, 'A spent challenge still on the page must allow the request and its result');
    assert.deepEqual(kept.messages.at(-1), { type: 'result', url: 'https://github.com/alexpsz/cheerbook/pull/17' });
  });
const { out } = builtSite();
suite.from(
  'the site serves the embedded page bare, with its own policy and no inline code',
  () => textAt(out, 'submit', 'index.html'),
  html => {
    const scripts = html.match(/<script[^>]*>/g);
    expectAll.equal(scripts.length, 3).match(scripts[2], /^<script src="\/submit\/embed\.js\?v=[0-9a-f]{10}" defer>$/);
    const links = pageLinks(html, 'https://example.com/submit/');
    assert.deepEqual(
      links.map(link => link.url.pathname),
      ['/tokens.css', '/components.css', '/submit/embed.css']
    );
    for (const { rel, url } of links) {
      assert.ok(rel.includes('stylesheet'));
      expectAll.equal(url.origin, 'https://example.com').match(url.searchParams.get('v') || '', /^[0-9a-f]{10}$/);
    }
    expectAll
      .doesNotMatch(html, /<style|\sstyle=|\son[a-z]+=|<nav|<header|<footer/i)
      .match(html, /<meta name="robots" content="noindex">/);
    for (const file of ['embed.js', 'embed.css']) assert.ok(existsAt(out, 'submit', file), file);
    const headers = textAt(out, '_headers');
    ['/submit/', '/submit/index.html'].forEach(route =>
      assert.ok(
        headers.includes(`\n${route}\n  ! Content-Security-Policy\n  Content-Security-Policy: ${EMBED_CSP}\n`),
        route
      )
    );
    // Only the challenge may load from elsewhere, and the page talks only to this site.
    assert.match(
      EMBED_CSP,
      /^default-src 'none'; script-src 'self' https:\/\/challenges\.cloudflare\.com; frame-src https:\/\/challenges\.cloudflare\.com; style-src 'self'; connect-src 'self';/
    );
    expectAll.match(EMBED_CSP, /frame-ancestors 'none'$/).doesNotMatch(EMBED_CSP, /unsafe|lrclib|\*/);
  }
);
// Use the same editor bundle that was built alongside the submission page.
const bundleURL = 'data:text/javascript;base64,' + bytesAt(out, 'editor/lib.js').toString('base64'),
  libBundle = () => import(bundleURL);
const failure = async p => {
  for (let i = 0; i < 50 && p.messages.at(-1)?.type !== 'failure'; i++) await settled();
  return p.messages.at(-1);
};
suite
  .test(
    'a format issue is said as the editor says it; other refusals keep the service’s Chinese sentence',
    async () => {
      const issue = {
        error: '格式检查未通过：songTitle，位置 "song.title"。规则见 spec/README.md §7。',
        code: 'issue',
        issue: { code: 'textTooLong', path: 'events[2].text', detail: 60 },
      };
      const imported = [],
        modules = async specifier => {
          imported.push(specifier);
          return libBundle();
        };
      let p = await page({ replies: [refused(issue)], modules });
      assert.equal(p.widgets[0].language, 'en', 'Request the challenge in the page language');
      p.solve();
      p.confirm(confirmed);
      expectAll
        .deepEqual(await failure(p), { type: 'failure', message: '第 3 条应援：文字太长了，最多 60 个字。' })
        .deepEqual(imported, ['/editor/lib.js']);
      p = await answered({ replies: [rateLimited], modules });
      assert.deepEqual(
        await failure(p),
        { type: 'failure', message: '投稿次数过多，请一分钟后再试。' },
        'Pass through the rate-limit message'
      );
      assert.equal(imported.length, 1);
      p = await answered({ replies: [refused(issue)] });
      assert.deepEqual(
        await failure(p),
        { type: 'failure', message: issue.error },
        'Show the service’s own issue text when the bundle fails'
      );
    }
  )
  .test(
    '/submit/ has no catalog (Chinese only): the service’s sentence, a format issue in the editor’s words, else one Chinese fallback',
    async () => {
      const modules = async () => libBundle();
      for (const [reply, expected] of [
        [{ error: '投稿次数过多，请一分钟后再试。', code: 'rateLimited' }, '投稿次数过多，请一分钟后再试。'], // Host shows the service's Chinese error verbatim.
        [{ code: 'rateLimited' }, '投稿失败，请稍后重试。'], // A known code without text uses the page fallback. Never show keys or blanks.
        [{ code: 'rateLimited', error: '' }, '投稿失败，请稍后重试。'],
        [{ code: 'issue', issue: { code: 'songTitle', path: 'song.title' } }, '缺少歌名。'], // Render the issue itself when the sentence is absent.
        [{ code: 'issue', issue: { code: 'textTooLong', path: 'events[0].text' } }, '投稿失败，请稍后重试。'], // Missing details use the same fallback.
      ]) {
        const p = await answered({ replies: [refused(reply)], modules });
        assert.deepEqual(await failure(p), { type: 'failure', message: expected }, JSON.stringify(reply));
      }
    }
  );
