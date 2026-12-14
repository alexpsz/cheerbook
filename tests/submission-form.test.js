'use strict';
const { suite, checkEach, assert, expectAll, settled } = require('./helpers.cjs'),
  { compileEditor } = require('./fixtures/editor-script.cjs');
const { controlsIn, Element } = require('./fixtures/dom.cjs'),
  { editorSource, editorMessages: zhWords } = require('./fixtures/editor-words');
const { service, success, rateLimited, accepted, refused } = require('./fixtures/submission.cjs');
const lib = { i18n: require('../lib/i18n'), messages: require('../lib/messages'), paths: require('../lib/paths') };
const html = editorSource('page.html') + '<details id="edit-key" hidden></details>'; // editkey.js adds a panel after form load.
const domScript = compileEditor('dom.js'),
  submissionScript = compileEditor('submission.js', 'setupSubmission, FALLBACK');
const submissionSource = editorSource('submission.js'),
  storageKey = 'cheerbook.editor.submission.v1';
function form({
  configured,
  replies,
  indexes = [],
  lang = 'zh-Hans',
  words = zhWords(),
  stored = new Map(),
  blockStorage = false,
  challengeBlocked = false,
  matchFile = false,
} = {}) {
  const document = controlsIn(html),
    $ = document.getElementById;
  document.documentElement.lang = lang;
  document.head.append = script => queueMicrotask(() => script.onerror());
  const { requests, fetch } = service({ configured, indexes, replies }),
    widgets = [],
    removed = [],
    executed = [];
  let keyOnPage = false;
  for (const id of ['share-submit', 'submission-update-confirm']) {
    // Callers await pending submit and confirmation listeners.
    const button = $(id),
      listen = button.addEventListener.bind(button);
    button.addEventListener = (type, handler, options) =>
      listen(
        type,
        event => {
          button.pending = handler(event);
        },
        options
      );
  }
  const press = id => {
    const button = $(id);
    button.click();
    return button.pending;
  };
  const context = {
    get localStorage() {
      if (blockStorage) throw new DOMException('Storage blocked', 'SecurityError');
      return { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) };
    },
    document,
    Node: Element,
    window: challengeBlocked
      ? {}
      : {
          turnstile: {
            render(_element, options) {
              widgets.push(options);
              return widgets.length - 1;
            },
            execute(container) {
              executed.push(container);
            },
            remove(id) {
              removed.push(id);
            },
          },
        },
    AbortSignal,
    lib,
    console,
    CB_MESSAGES: words,
    setTimeout,
    clearTimeout,
    fetch,
  };
  domScript.runInNewContext(context);
  assert.ok(submissionSource.includes("import lib from '/editor/lib.js';"));
  const { setupSubmission, FALLBACK } = submissionScript.runInNewContext(context),
    prepared = { chart: '{"events":[]}' };
  if (!matchFile) prepared.target = { path: 'cheers/组合/合成曲/署名.cheer.json', sha256: 'a'.repeat(64) };
  const controls = setupSubmission(
      $,
      match => (match ? { ...prepared, target: match } : prepared),
      null,
      () => keyOnPage
    ),
    chart = {};
  let credits = { authors: [], foreign: false },
    last = { original: null, source: null };
  const input = () => $('share-dialog').dispatch('input');
  return {
    get posts() {
      return requests.filter(req => req.options.method === 'POST').map(req => JSON.parse(req.options.body));
    },
    get status() {
      return $('submission-status').textContent;
    },
    get target() {
      return $('submission-update-target').textContent;
    },
    get label() {
      return $('share-submit').textContent;
    },
    get keyVisible() {
      return !$('edit-key').hidden;
    },
    $,
    press,
    requests,
    widgets,
    removed,
    executed,
    prepared,
    FALLBACK,
    focused: () => document.activeElement?.id,
    // Author defaults to the submitter unless the field names others. A foreign file carries community or imported credits.
    open(author, pathFor, original = null, source = original, foreign = false) {
      $('share-dialog').open = true;
      credits = { authors: [author].flat().filter(Boolean), foreign };
      const loading = controls.open(pathFor);
      this.refresh(original, source);
      return loading;
    },
    refresh(original, source = original) {
      last = { original, source };
      controls.refresh(true, credits, original, chart, source);
      return this;
    },
    rename(author) {
      credits = { ...credits, authors: [author] };
      this.refresh(last.original, last.source);
      input();
      return this;
    },
    close() {
      $('share-dialog').open = false;
      controls.close();
      return this;
    },
    keyOnlyOnPage(on) {
      keyOnPage = on;
    }, // Simulate editkey.js pageOnly() after storage refuses the key.
    changeChart() {
      controls.refresh(true, credits, null, {});
    },
    invalidate: input,
    get separation() {
      return [$('submission-separate').checked, !$('submission-name-field').hidden];
    }, // Refresh between input and change.
    separate(on, nickname) {
      $('submission-separate').checked = on;
      input();
      this.refresh(last.original, last.source);
      $('submission-separate').dispatch('change');
      if (nickname !== undefined) $('submission-name').value = nickname;
      return this;
    },
  };
}
const show = async (f, ...args) => {
  await f.open(...args);
  return f;
};
const opened = (author, options, ...args) => show(form(options), author, ...args),
  storage = record => new Map([[storageKey, JSON.stringify(record)]]);
const rememberedAs = nickname => (nickname ? storage({ nickname, contact: '' }) : new Map());
const savedSubmitter = { nickname: '记住的昵称', contact: 'https://example.com/fixture' };
const formValues = f => [f.$('submission-name').value, f.$('submission-contact').value];

suite.from(
  'validates stored nickname and contact independently before prefilling',
  () => '𠮷'.repeat(64),
  maxNickname => {
    const maxContact = 'https://example.com/'.padEnd(300, 'a');
    checkEach(
      [
        [null, ['', '']],
        [{ nickname: false, contact: ['https://example.com'] }, ['', '']],
        [{ nickname: '字'.repeat(65), contact: savedSubmitter.contact }, ['', savedSubmitter.contact]],
        [{ nickname: savedSubmitter.nickname, contact: maxContact + 'a' }, [savedSubmitter.nickname, '']],
        [{ nickname: '   ', contact: 7 }, ['', '']],
        ['记住的昵称', ['', '']],
        [[savedSubmitter.nickname], ['', '']],
        [{ nickname: maxNickname, contact: maxContact }, [maxNickname, maxContact]],
      ],
      ([record, expected]) => form({ stored: storage(record) }),
      (f, [record, expected]) => {
        f.open('作者名');
        assert.deepEqual(formValues(f), expected);
      }
    );
  }
);
const press = async f => {
  await f.press('share-submit');
  return f;
};
const complete = async (f, token = 'fixture-token') => {
  f.widgets.at(-1).callback(token);
  await settled();
  return f;
};
async function submit(f, token, button = 'share-submit') {
  await f.press(button);
  return await complete(f, token);
}
const confirmUpdate = (f, token) => submit(f, token, 'submission-update-confirm');
const interactive = f => {
  f.widgets.at(-1)['before-interactive-callback']();
  return f;
};
// Model another file in the song folder, then two revisions at the same path and a refusal to overwrite from a stale base.
const folder = 'cheers/组合/合成曲/',
  pathFor = name => (name ? folder + name + '.cheer.json' : null),
  path = pathFor('昵称');
const listing = (...cheers) => accepted({ cheers }),
  index = (sha256, file = path) => listing({ path: file, sha256 });
const listed = index('b'.repeat(64), pathFor('另一个昵称')),
  first = '1'.repeat(64),
  latest = '2'.repeat(64);
const wrongReceipt = accepted({ url: 'https://example.com/pull/17' });
const openedForUpdate = (indexes, replies, original = null, source = original) =>
  opened('昵称', { matchFile: true, indexes, replies }, () => path, original, source);
const changed = refused({ code: 'originalChanged', error: '原版本已经变化' });
// Who made it and who sends it are one person unless the box says otherwise, like a billing address.
suite
  .test(
    'the author is the submitter until 不用作者名，换个昵称投稿 is ticked; the remembered nickname waits in its field',
    async () => {
      const stored = storage(savedSubmitter),
        f = await opened('作者名', { stored, replies: [success, success] });
      expectAll
        .deepEqual(f.separation, [false, false])
        .deepEqual(formValues(f), [savedSubmitter.nickname, savedSubmitter.contact]);
      expectAll
        .equal((await submit(f)).posts[0].nickname, '作者名')
        .equal(JSON.parse(stored.get(storageKey)).nickname, '作者名');
      assert.deepEqual((await show(f.close(), '作者名')).separate(true).separation, [true, true]);
      f.$('submission-name').value = '另一个昵称';
      assert.equal((await submit(f)).posts[1].nickname, '另一个昵称');
    }
  )
  .from(
    'the file a new submission would take is named by whoever submits it, following the box',
    () => opened('作者名', { indexes: [listed] }, pathFor),
    async f => {
      expectAll
        .equal(f.label, '投稿')
        .equal(f.separate(true, '另一个昵称').refresh(null).label, '更新已有文件…')
        .equal(f.separate(false).label, '投稿');
      assert.equal(f.rename('另一个昵称').label, '更新已有文件…');
    }
  )
  .from(
    'the edit key shows only when the submission changes a file already in the library',
    () => opened('作者名', { indexes: [listed] }, pathFor),
    async f => {
      assert.equal(f.keyVisible, false, 'a new file needs nothing of the key: it is made and sent by itself');
      assert.equal(
        f.separate(true, '另一个昵称').refresh(null).keyVisible,
        true,
        'a change to a listed file is where a key from another browser is pasted'
      );
      assert.equal(f.separate(false).keyVisible, false);
      const original = { path: folder + '作者名.cheer.json', sha256: 'c'.repeat(64) };
      assert.equal(
        (await show(f.close(), '作者名', () => original.path, original)).keyVisible,
        true,
        'a draft opened from the library changes that file'
      );
      assert.equal(
        (await show(f.close(), '作者名', pathFor)).keyVisible,
        false,
        'Start with the copy panel hidden for a new file'
      );
      f.keyOnlyOnPage(true);
      assert.equal(
        f.refresh(null).keyVisible,
        true,
        'a key living on this page only shows, to be copied before the page closes'
      );
    }
  )
  .rows(
    'a file’s own authors are taken for the visitor only when the one author is the name they last sent under',
    () => [
      [null, [true, true]],
      ['修改者', [true, true]],
      ['原作者', [false, false]],
    ],
    async ([remembered, expected]) => {
      const f = await opened(
        '原作者',
        { stored: rememberedAs(remembered), replies: [success] },
        null,
        null,
        null,
        true
      );
      assert.deepEqual(f.separation, expected, remembered);
      f.separate(!expected[0]); // Ticked or not by the visitor, the box is theirs from then on.
      assert.equal(f.refresh(null).$('submission-separate').checked, !expected[0], remembered);
      f.separate(expected[0]);
      await press(f);
      if (!remembered) {
        expectAll.equal(f.focused(), 'submission-name').deepEqual(f.posts, []);
        return;
      }
      assert.equal((await complete(f)).posts[0].nickname, remembered);
    }
  )
  .from(
    'an author’s name the service would refuse asks for a nickname before verifying',
    () => zhWords().messages['messages.worker.nickname'],
    async worded => {
      for (const [remembered, error] of [
        [null, '请填写投稿昵称'],
        ['记住的昵称', worded],
      ]) {
        const f = await opened('合成👩\u200d🎤', { stored: rememberedAs(remembered), replies: [success] });
        assert.deepEqual(f.separation, [false, false], 'Start with the author and submitter together');
        assert.deepEqual((await press(f)).separation, [true, true], remembered);
        expectAll
          .equal(f.$('submission-name-error').textContent, error)
          .equal(f.focused(), 'submission-name')
          .equal(f.executed.length, 0);
        if (remembered) assert.equal((await submit(f)).posts[0].nickname, remembered);
      }
      const f = await opened('作者名');
      f.separate(true, '两行\n昵称');
      expectAll.equal((await press(f)).$('submission-name-error').textContent, worded).equal(f.executed.length, 0);
    }
  )
  .from(
    'when the nickname field opens for a refused author’s name, the button says what the next press does',
    () => '合成👩\u200d🎤',
    async author => {
      const indexes = [index('c'.repeat(64), pathFor(author))];
      const f = await opened(
        author,
        { stored: rememberedAs('记住的昵称'), indexes, replies: [success], matchFile: true },
        pathFor
      );
      expectAll
        .equal(f.label, '更新已有文件…')
        .equal((await press(f)).label, '投稿')
        .equal(f.$('submission-update-dialog').open, false);
      assert.deepEqual(
        (await submit(f)).posts.map(body => [body.nickname, body.target]),
        [['记住的昵称', undefined]]
      );
    }
  );
suite
  .from(
    'several authors need one submitter: the box stays ticked',
    () => opened(['甲', '乙'], { replies: [success] }),
    async f => {
      expectAll.deepEqual(f.separation, [true, true]).equal(f.$('submission-separate').disabled, true);
      f.$('submission-name').value = '投稿的人';
      expectAll
        .equal((await submit(f)).posts[0].nickname, '投稿的人')
        .equal((await show(f.close(), '甲')).$('submission-separate').disabled, false);
    }
  )
  .test(
    'remembers only the fields sent with a valid receipt and clears the old contact after a successful blank',
    async () => {
      const { promise: pending, resolve: finish } = Promise.withResolvers(),
        stored = storage(savedSubmitter);
      const read = () => JSON.parse(stored.get(storageKey)),
        f = await opened('默认昵称', { stored, replies: [refused({ error: '合成拒绝' }), wrongReceipt, pending] });
      f.separate(true, ' 新昵称 ');
      f.$('submission-contact').value = '';
      assert.deepEqual(read(), savedSubmitter);
      for (let attempt = 0; attempt < 2; attempt++) {
        await submit(f);
        expectAll.deepEqual(read(), savedSubmitter).equal(f.$('share-submit').disabled, false);
      }
      await submit(f);
      f.$('submission-name').value = '发送后输入的昵称';
      f.$('submission-contact').value = 'https://example.com/unsent';
      f.invalidate();
      assert.deepEqual(read(), savedSubmitter);
      finish(success);
      await settled();
      assert.deepEqual(read(), { nickname: '新昵称', contact: '' });
      f.close();
      await f.open('默认昵称');
      assert.deepEqual(formValues(f), ['新昵称', '']);
    }
  )
  .test('blocked local storage still sends under the author’s name and receives a successful receipt', async () => {
    const f = await opened('默认昵称', { blockStorage: true, replies: [success] });
    expectAll.deepEqual(formValues(f), ['', '']).equal((await submit(f)).posts[0].nickname, '默认昵称');
    assert.equal(f.$('submission-receipt').href, 'https://github.com/alexpsz/cheerbook/pull/17');
  })
  .from(
    'configuration is loaded on open, but an unavailable service creates no challenge or PR',
    () => form({ configured: false }),
    async f => {
      expectAll
        .equal(f.requests.length, 0)
        .equal((await show(f, '合成昵称')).widgets.length, 0)
        .match(f.status, /暂时不可用/);
      expectAll.equal(f.$('share-submit').disabled, true).deepEqual(
        (await press(f)).requests.map(r => r.url),
        ['/api/submissions/config']
      );
    }
  )
  .rows(
    'checks an empty nickname in place without executing a challenge',
    () => [
      f => f.open(''),
      f => {
        const loading = f.open('作者名');
        f.separate(true);
        return loading;
      },
    ],
    async open => {
      const f = form(),
        loading = open(f);
      assert.equal(f.$('share-submit').disabled, true);
      await loading;
      await press(f);
      expectAll
        .deepEqual(f.separation, [true, true], 'Show the name field when there is no author')
        .equal(f.focused(), 'submission-name');
      assert.equal(f.$('submission-name-error').hidden, false);
      expectAll
        .equal(f.$('submission-name').getAttribute('aria-invalid'), 'true')
        .equal(f.executed.length, 0)
        .deepEqual(f.posts, []);
      f.$('submission-name').dispatch('input');
      assert.equal(f.$('submission-name-error').hidden, true);
    }
  )
  .from(
    'one click sends the frozen chart, revision and public fields once after verification',
    () => opened('合成昵称', { replies: [success] }),
    async f => {
      assert.equal(f.widgets.length, 0);
      f.$('submission-contact').value = 'https://example.com/test';
      expectAll.equal((await press(f)).widgets[0].action, 'submit_chart').equal(f.widgets[0].execution, 'execute');
      expectAll
        .equal(f.widgets[0].appearance, 'interaction-only')
        .deepEqual(f.executed, [f.$('submission-challenge')])
        .equal(f.$('share-submit').disabled, true);
      await submit(f);
      assert.deepEqual((await complete(f, 'duplicate-token')).posts, [
        {
          ...f.prepared,
          nickname: '合成昵称',
          contact: 'https://example.com/test',
          token: 'fixture-token',
          rightsConfirmed: true,
          locale: 'zh-Hans',
        },
      ]);
      expectAll
        .equal(f.$('submission-receipt').href, 'https://github.com/alexpsz/cheerbook/pull/17')
        .equal(f.$('share-submit').hidden, true);
      expectAll
        .equal(f.$('submission-done').hidden, false)
        .equal(f.$('share-submit').disabled, true)
        .equal(f.requests.length, 2);
    }
  )
  .test('expired, stale and refused challenges require a fresh click; links must identify a CheerBook PR', async () => {
    const f = await opened('昵称', { replies: [refused({ error: '投稿过于频繁' }), wrongReceipt] });
    await press(f);
    f.widgets[0]['expired-callback']();
    expectAll.equal(f.$('share-submit').disabled, false).match(f.status, /过期/);
    await press(f);
    f.widgets[0].callback('stale');
    expectAll
      .deepEqual(f.posts, [])
      .equal(f.$('share-submit').disabled, true)
      .match((await complete(f, 'fresh')).status, /过于频繁/);
    expectAll
      .equal((await submit(f, 'retry')).$('submission-receipt').hidden, true)
      .match(f.status, /链接/)
      .equal(f.close().$('share-submit').disabled, true);
  })
  .rows(
    'name, contact, chart changes and closing invalidate a pending challenge',
    () => [
      f => {
        f.$('submission-name').value = '新昵称';
        f.invalidate();
      },
      f => f.separate(true),
      f => f.rename('改过的作者名'),
      f => {
        f.$('submission-contact').value = 'https://example.com/updated';
        f.invalidate();
      },
      f => f.changeChart(),
      f => f.close(),
    ],
    async change => {
      const f = await opened('昵称');
      await press(f);
      change(f);
      if (f.$('share-dialog').open)
        expectAll.equal(f.status, '资料有改动，请重新提交。').equal(f.$('share-submit').disabled, false);
      expectAll.deepEqual((await complete(f, 'stale')).posts, []).deepEqual(f.removed, [0]);
    }
  )
  .test('a late receipt stays with its original song after closing and reopening the dialog', async () => {
    const { promise: firstResponse, resolve: resolveFirst } = Promise.withResolvers();
    const f = form({ replies: [firstResponse, accepted({ url: 'https://github.com/alexpsz/cheerbook/pull/18' })] });
    f.prepared.chart = JSON.stringify({ song: { title: '第一首', artist: '甲' } });
    await f.open('昵称');
    await submit(f, 'first');
    f.close();
    f.prepared.chart = JSON.stringify({ song: { title: '第二首', artist: '乙' } });
    await f.open('第二位');
    resolveFirst(success);
    await settled();
    expectAll.equal(f.$('submission-receipt').hidden, true).equal(f.$('share-submit').disabled, false);
    assert.equal(f.$('submission-history').firstChild.firstChild.textContent, '甲 · 第一首 · ');
    assert.equal(f.$('submission-history').firstChild.children[0].href, 'https://github.com/alexpsz/cheerbook/pull/17');
    assert.equal(
      (await submit(f, 'second')).$('submission-receipt').href,
      'https://github.com/alexpsz/cheerbook/pull/18'
    );
    assert.equal((await show(f.close(), '新的昵称')).$('submission-receipt').hidden, true);
    expectAll
      .equal(f.$('submission-receipt').hasAttribute('href'), false)
      .equal(f.$('submission-history').childElementCount, 2);
  })
  .rows(
    'the request names the page’s language when it is one of the four, and nothing else',
    () => [
      ['ja', 'ja'],
      ['ko', 'ko'],
      ['fr', undefined],
      ['', undefined],
    ],
    async ([lang, expected]) => {
      const f = await opened('合成昵称', { replies: [success], lang });
      await submit(f);
      const [payload] = f.posts;
      expectAll
        .equal(payload.locale, expected, lang)
        .equal(Object.hasOwn(payload, 'locale'), expected !== undefined, lang);
    }
  );
suite
  .test(
    'the panel speaks the page’s words; a refusal is said by its code, and the challenge in the page’s language',
    async () => {
      let f = form({ replies: [rateLimited] });
      const loading = f.open('合成昵称');
      assert.equal(f.status, '正在检查投稿是否可用…');
      await loading;
      const verifying = press(f);
      assert.equal(f.status, '正在加载人机验证…');
      expectAll
        .equal(interactive(await verifying).$('submission-challenge-hint').textContent, '完成验证后会自动提交。')
        .equal(f.widgets[0].language, 'zh-cn');
      f.widgets[0].callback('fixture-token');
      assert.equal(f.status, '正在创建投稿记录…');
      await settled();
      expectAll
        .equal(f.status, '投稿次数过多，请一分钟后再试。')
        .equal(f.$('submission-history').firstChild.textContent, '合成昵称：投稿次数过多，请一分钟后再试。');

      const words = {
        locale: 'ja',
        messages: {
          ...zhWords().messages,
          'messages.submit.interactive': '合成：認証後に自動で投稿します。',
          'messages.submit.entryResult': '{label} — {reason}',
          'messages.worker.rateLimited': '合成：投稿が多すぎます。',
          'messages.issue.songTitle': '合成：曲名がありません。',
        },
      };
      const issue = { error: '缺少歌名。', code: 'issue', issue: { code: 'songTitle', path: 'song.title' } };
      f = await opened('合成昵称', {
        lang: 'ja',
        words,
        replies: [rateLimited, refused(issue), refused({ error: '合成的新拒绝。', code: 'somethingNew' })],
      });
      expectAll
        .equal(
          interactive(await press(f)).$('submission-challenge-hint').textContent,
          '合成：認証後に自動で投稿します。'
        )
        .equal(f.widgets[0].language, 'ja');
      for (const expected of ['合成：投稿が多すぎます。', '合成：曲名がありません。', '合成的新拒绝。']) {
        expectAll
          .equal((await complete(f)).status, expected)
          .equal(f.$('submission-history').firstChild.textContent, '合成昵称 — ' + expected);
        await press(f);
      }
    }
  )
  .from(
    'without the page’s words the panel still speaks Chinese, and its fallback is the catalog word for word',
    () => zhWords().messages,
    async zh => {
      let f = form({ words: null, replies: [refused({ code: 'somethingNew' }), rateLimited] });
      for (const [key, text] of Object.entries(f.FALLBACK)) assert.equal(text, zh[key], key);
      const otherSurfaces = [
        'messages.submit.challenge',
        'messages.submit.checking',
        'messages.submit.unavailable',
        'messages.submit.verified',
      ];
      assert.deepEqual(
        Object.keys(f.FALLBACK).sort(),
        Object.keys(zh)
          .filter(key => key.startsWith('messages.submit.') && !otherSurfaces.includes(key))
          .sort()
      );
      await f.open('合成昵称');
      const verifying = press(f);
      expectAll
        .equal(f.status, '正在加载人机验证…')
        .equal(interactive(await verifying).$('submission-challenge-hint').textContent, '完成验证后会自动提交。');
      for (const expected of ['投稿失败，请稍后重试。', '投稿次数过多，请一分钟后再试。']) {
        expectAll
          .equal((await complete(f)).status, expected)
          .equal(f.$('submission-history').firstChild.textContent, '合成昵称：' + expected);
        await press(f);
      }
      f = await opened('合成昵称', {
        lang: 'ja',
        words: { locale: 'ja', messages: { 'messages.submit.loading': '合成：読み込み中…' } },
      });
      const translated = press(f);
      expectAll
        .equal(f.status, '合成：読み込み中…')
        .equal(interactive(await translated).$('submission-challenge-hint').textContent, '完成验证后会自动提交。');
    }
  )
  .test('a matched file is confirmed again at its new revision when it changes before sending', async () => {
    const f = form({ indexes: [index(first), index(latest)], replies: [changed, success], matchFile: true });
    f.prepared.chart = JSON.stringify({ song: { artist: '组合', title: '合成曲' }, events: [{ start: 1.375 }] });
    expectAll
      .equal((await show(f, '昵称', () => path)).label, '更新已有文件…')
      .equal((await press(f)).target, path)
      .equal(f.posts.length, 0);
    expectAll
      .equal(f.widgets.length, 0)
      .equal((await confirmUpdate(f, 'first')).status, zhWords().messages['editor.share.retryUpdate']);
    expectAll.equal((await press(f)).posts.length, 1).equal(f.widgets.length, 1);
    assert.deepEqual(
      (await confirmUpdate(f, 'second')).posts.map(body => body.target),
      [
        { path, sha256: first },
        { path, sha256: latest },
      ]
    );
    assert.ok(f.posts.every(body => body.chart === f.prepared.chart));
    assert.equal(f.$('submission-receipt').href, 'https://github.com/alexpsz/cheerbook/pull/17');
  });
suite
  .test('a draft opened from a community file is never sent over a newer revision of that file', async () => {
    // Use the draft's exact revision.
    const f = await openedForUpdate([index(latest), index(latest), index(latest)], [changed, changed], {
      path,
      sha256: first,
    });
    for (const token of ['first', 'second'])
      expectAll
        .equal((await press(f)).target, path)
        .equal((await confirmUpdate(f, token)).status, zhWords().messages['messages.worker.originalChanged']);
    assert.deepEqual(
      f.posts.map(body => body.target),
      [
        { path, sha256: first },
        { path, sha256: first },
      ]
    );
  })
  .test(
    'a new file at the path the draft was opened from is that file edited, never sent over a newer revision',
    async () => {
      const f = await openedForUpdate([index(latest)], [changed], null, { path, sha256: first });
      assert.equal((await press(f)).target, path, 'The first update must still target the selected path');
      assert.equal((await confirmUpdate(f)).status, zhWords().messages['messages.worker.originalChanged']);
      assert.deepEqual(
        f.posts.map(body => body.target),
        [{ path, sha256: first }]
      );
    }
  )
  .test('a refusal is read for the file that was sent, whatever is chosen while it is on its way', async () => {
    const { promise: pending, resolve: refuse } = Promise.withResolvers();
    const f = await openedForUpdate([index(first), index(latest)], [pending]);
    await press(f);
    await f.press('submission-update-confirm');
    f.widgets.at(-1).callback('token');
    f.refresh({ path: 'cheers/组合/合成曲/原作者.cheer.json', sha256: '3'.repeat(64) });
    refuse(changed);
    await settled();
    await settled();
    assert.equal(
      f.status,
      zhWords().messages['editor.share.retryUpdate'],
      'Recheck the file actually submitted after a source change'
    );
  })
  .from(
    'a challenge that cannot load names the other ways to share, and 投稿 can be pressed again',
    () => opened('合成昵称', { challengeBlocked: true }),
    async f => {
      await press(f);
      await settled();
      expectAll
        .equal(f.status, zhWords().messages['messages.submit.editorUnavailable'])
        .equal(f.$('share-submit').disabled, false)
        .deepEqual(f.posts, []);
    }
  )
  .from(
    'a file that appears during verification is confirmed after the index catches up',
    () => ({ path, sha256: 'f'.repeat(64) }),
    async revision => {
      const conflict = refused({ code: 'fileExists', error: '已有文件' }),
        f = await openedForUpdate([listing(), listing(), listing(revision)], [conflict, success]);
      expectAll
        .equal((await submit(f)).posts.length, 1)
        .equal((await press(f)).$('submission-update-dialog').open, true)
        .equal(f.target, path);
      expectAll.equal(f.widgets.length, 1).deepEqual(
        (await confirmUpdate(f)).posts.map(body => body.target),
        [undefined, revision]
      );
    }
  );
