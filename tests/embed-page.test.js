'use strict'; // The read-only embed pages and the home page's content-language filter, on throw-away libraries.
const {
  cue,
  suite,
  checkEach,
  assert,
  expectAll,
  ROOT,
  builtSite,
  chart,
  read,
  headerPolicies,
  directives,
  repoText,
  bytesAt,
  vm,
} = require('./helpers.cjs');
const S = require('../tools/build-site'),
  E = require('../tools/embed-page'),
  CL = require('../lib/contentlang');
const cheer = require('../lib/cheer'),
  editor = require('../lib/editor'),
  { createDocument } = require('./fixtures/dom.cjs');
const words = {
  t: require('./../tools/i18n').buildTranslator(require('./../tools/i18n').loadCatalogs(ROOT), 'zh-Hans'),
  locale: 'zh-Hans',
};
suite
  .test('an embed page address follows the cheer file path, and nothing else is one', () => {
    assert.equal(E.embedPath('cheers/合成组合/合成曲目/甲.cheer.json'), '/embed/合成组合/合成曲目/甲/');
    assert.equal(E.embedFile('cheers/A/S/f.cheer.json', 'zh-Hans'), 'embed/A/S/f/index.html');
    assert.equal(E.embedFile('cheers/A/S/f.cheer.json', 'ja'), 'embed/A/S/f/index.html');
    assert.equal(
      E.embedHref('cheers/合成 组合/S/f.cheer.json', 'zh-Hans', 'https://example.com'),
      'https://example.com/embed/%E5%90%88%E6%88%90%20%E7%BB%84%E5%90%88/S/f/'
    );
    for (const bad of ['mix/artists/A/x.mix.json', 'cheers/A/f.cheer.json', 'cheers/A/S/f.json'])
      assert.throws(() => E.embedPath(bad));
  })
  .test("only /embed/* may be framed by other sites; every other page keeps frame-ancestors 'none'", () => {
    checkEach(
      [['zh-Hans'], ['zh-Hans', 'ja', 'en', 'ko']],
      locales => headerPolicies(S.headersFor(locales)),
      (found, locales) => {
        const framed = found.filter(([, csp]) => !/frame-ancestors 'none'(;|$)/.test(csp)).map(([route]) => route);
        assert.deepEqual(framed, ['/embed/*'], locales.join());
        for (const [route, csp] of found) if (framed.includes(route)) assert.equal(csp, E.VIEWER_CSP, route);
      }
    );
    const csp = directives(E.VIEWER_CSP);
    assert.deepEqual(csp['frame-ancestors'], ['*'], 'Allow framing on any site');
    for (const [name, values] of Object.entries(csp))
      if (name !== 'frame-ancestors')
        assert.ok(
          values.every(value => value === "'self'" || value === "'none'"),
          name
        );
    expectAll.equal(csp['connect-src'], undefined).equal(csp['frame-src'], undefined);
  })
  .from(
    'a built site has a read-only embed page per cheer file: escaped, offset applied, no site chrome, never listed',
    () =>
      builtSite({
        'cheers/合成组合/合成曲目/甲.cheer.json': chart(cue.song(180, '合成曲目', '合成组合'), '甲', {
          offset: 0.5,
          members: [cue.member('a', '成员甲', '#E05A47')],
          events: [
            cue.call(10.5, 12, '{name}！', { members: ['a'] }),
            cue.echo(20, 21),
            cue.part(30, 40, ['a']),
            cue.mix(50, 55, 'タイガー ファイヤー', { name: '<b>开场</b>' }),
          ],
        }),
        'cheers/X&lt;/Y/甲.cheer.json': chart(cue.song(60, 'Y', 'X&lt;'), '<img src=x onerror=alert(1)>'),
      }),
    ({ out }) => {
      const page = read(out, 'embed/合成组合/合成曲目/甲/index.html');
      // Its own scripts and styles only, versioned (/locale.js shows the visitor's language in place); no inline code.
      assert.deepEqual(
        [...page.matchAll(/<script[^>]* src="([^"?]+)/g)].map(match => match[1]),
        ['/locale.js', '/locale-ready.js', '/viewer.js']
      );
      expectAll.match(page, /href="\/viewer\.css\?v=[0-9a-f]{10}"/).doesNotMatch(page, /<style|\son[a-z]+=/i);
      expectAll
        .doesNotMatch(page.replace(/<textarea[\s\S]*?<\/textarea>/, ''), /\sstyle=/)
        .match(page, /<meta name="robots" content="noindex">/);
      assert.doesNotMatch(page, /hreflang|rel="canonical"|class="site"|<form|\/api\/|<input(?![^>]*type="range")/);
      assert.match(
        page,
        /data-kind="call" data-start="10" data-end="11.5" data-title="名前コール" data-title-lang="ja">/,
        'Offset, names and echo'
      );
      assert.match(
        page,
        /data-start="49.5" data-end="54.5" data-title="&lt;b&gt;开场&lt;\/b&gt;">/,
        'Use the library name for a placeholder chant'
      );
      assert.match(
        page,
        /<a href="\/cheers\/[^"]+" download data-download>/,
        'A framed page can hide downloads when the embed sandbox forbids them'
      );
      expectAll
        .match(page, /<bdi>成员甲！<\/bdi>/)
        .match(page, />Sing-along</)
        .match(page, /data-color="#E05A47"/);
      assert.match(page, /<bdi>&lt;b&gt;开场&lt;\/b&gt;<\/bdi>/);
      const code = page.match(/<textarea[^>]*>([\s\S]*?)<\/textarea>/)[1]; // The snippet: an absolute, encoded address on the site, sandboxed.
      assert.ok(
        code.startsWith('&lt;iframe src=&quot;' + S.SITE_ORIGIN + '/embed/%E5%90%88%E6%88%90%E7%BB%84%E5%90%88/'),
        code
      );
      assert.match(code, new RegExp(`sandbox=&quot;${E.SANDBOX}&quot;`));
      assert.match(
        page,
        /<a href="\/editor\/\?cheer=%2Fcheers%2F[^"]+" target="_blank" rel="noopener">/,
        'Open the editor in a separate tab'
      );
      const other = read(out, 'embed/X&lt;/Y/甲/index.html');
      expectAll
        .doesNotMatch(other, /<img src=x/, 'Treat contributor markup as text')
        .match(other, /&lt;img src=x onerror=alert\(1\)&gt;/);
      assert.doesNotMatch(read(out, 'sitemap.xml'), /embed/, 'Keep embedded pages outside the sitemap');
      assert.match(
        read(out, 'index.html'),
        /<a href="\/embed\/%E5%90%88%E6%88%90%E7%BB%84%E5%90%88\/%E5%90%88%E6%88%90%E6%9B%B2%E7%9B%AE\/%E7%94%B2\/">Embed<\/a>/
      );
      assert.match(
        read(out, '_headers'),
        /\n\/embed\/\*\n {2}! Content-Security-Policy\n {2}Content-Security-Policy: [^\n]*frame-ancestors \*\n/
      );
    }
  )
  .test('content-language groups: primary subtag, unlabeled for missing or undetermined, never guessed', () => {
    expectAll
      .equal(CL.languageGroup('ja'), 'ja')
      .equal(CL.languageGroup('zh-Hant-TW'), 'zh')
      .equal(CL.languageGroup('ZH-hans'), 'zh');
    expectAll.equal(CL.languageGroup('x-Fan-Chant'), 'x-fan-chant').equal(CL.languageGroup('mul'), 'mul');
    // Only what the content-language reader accepts (lib/cheer.js isLanguageTag) forms a group.
    for (const none of [
      undefined,
      null,
      '',
      'und',
      'und-Latn',
      'ja_JP',
      ' ',
      'ja\n',
      42,
      '1a',
      'en-a',
      'en-123456789',
      'x',
      'i-klingon',
    ])
      assert.equal(CL.languageGroup(none), CL.UNLABELED, String(none));
    const groups = CL.languageGroups([
      { language: 'ko' },
      { language: 'ja' },
      {},
      { language: 'zh-Hans' },
      { language: 'ja-JP' },
      { language: 'zh-Hant' },
      { language: 'und' },
    ]);
    assert.deepEqual(groups, {
      total: 7,
      unlabeled: 2,
      groups: [
        { code: 'ja', count: 2 },
        { code: 'zh', count: 2 },
        { code: 'ko', count: 1 },
      ],
    });
    assert.deepEqual(CL.languageGroups([{}, {}]).groups, []);
    expectAll
      .equal(CL.ALL, '*', 'The language wildcard must be distinct from the valid tag “all”')
      .equal(cheer.isLanguageTag(CL.ALL), false);
    expectAll
      .equal(CL.languageGroup('all'), 'all')
      .ok(CL.shownFor('ja', CL.ALL) && CL.shownFor('', '') && CL.shownFor('ja', 'ja'));
    assert.ok(!CL.shownFor('', 'ja') && !CL.shownFor('ja', '') && !CL.shownFor('ja', 'all'));
    expectAll
      .equal(CL.languageName('ja', 'zh-Hans'), '日语')
      .equal(CL.languageName('x-fan-chant', 'zh-Hans'), 'x-fan-chant');
  })
  .from(
    'a file’s language goes through the real reader: index, home filter, embed page, and a save from the editor',
    () => ({
      'cheers/合成组合/甲之歌/甲.cheer.json': chart(cue.song(100, '甲之歌', '合成组合'), '甲', { language: 'ja' }),
      'cheers/合成组合/乙之歌/乙.cheer.json': chart(cue.song(100, '乙之歌', '合成组合'), '乙', { language: 'zh-Hant' }),
      'cheers/合成组合/丙之歌/丙.cheer.json': chart(cue.song(100, '丙之歌', '合成组合'), '丙'),
    }),
    files => {
      const { out } = builtSite(files),
        home = read(out, 'index.html');
      assert.match(
        home,
        /<div class="language-filter" hidden><label for="language-filter">Content language<\/label><select class="field" id="language-filter"><option value="\*">All languages \(3\)<\/option><option value="ja">Japanese \(1\)<\/option><option value="zh">Chinese \(1\)<\/option><option value="">Not labeled \(1\)<\/option><\/select><\/div>/
      );
      assert.match(home, /<script src="\/langfilter\.js\?v=[0-9a-f]{10}" defer>/);
      const tiles = home.match(/<li class="tile"[^>]*>/g);
      expectAll
        .equal(tiles.filter(tag => /data-lang="ja"/.test(tag)).length, 1)
        .equal(tiles.filter(tag => /data-lang="zh"/.test(tag)).length, 1);
      assert.equal(tiles.filter(tag => !/data-lang=/.test(tag)).length, 1);
      assert.deepEqual(
        JSON.parse(read(out, 'index.json'))
          .cheers.map(entry => entry.language ?? null)
          .sort(),
        ['ja', 'zh-Hant', null].sort()
      );
      assert.match(
        read(out, 'embed/合成组合/甲之歌/甲/index.html'),
        /<span class="viewer-text" translate="no" lang="ja"><bdi>举灯<\/bdi><\/span>/
      );
      const embed = read(out, 'embed/合成组合/乙之歌/乙/index.html');
      assert.match(
        embed,
        /<span class="viewer-text" translate="no" lang="zh-Hant"><bdi>举灯<\/bdi><\/span>/,
        'Render the selected published variant'
      );
      const opened = decodeURIComponent(embed.match(/<a href="\/editor\/\?cheer=([^"]+)" target="_blank"/)[1]);
      assert.equal(opened, '/' + encodeURI('cheers/合成组合/乙之歌/乙.cheer.json'));
      const parsed = cheer.parse(bytesAt(out, decodeURI(opened.slice(1))));
      assert.equal(parsed.chart.language, 'zh-Hant');
      const saved = editor.localSave(parsed.chart);
      expectAll.deepEqual(saved.errors, []).equal(JSON.parse(saved.text).language, 'zh-Hant');

      const { out: plain } = builtSite({
        'cheers/合成组合/丙之歌/丙.cheer.json': files['cheers/合成组合/丙之歌/丙.cheer.json'],
      });
      assert.doesNotMatch(
        read(plain, 'index.html'),
        /language-filter|langfilter|data-lang=/,
        'Omit filter and script with no declared language'
      );
    }
  )
  .test(
    'the cheer side in the file’s language, else each line in its script’s (lib/contentlang.js textLang); the title and artist always by their script',
    () => {
      const page = file =>
        E.embedPage(
          words,
          {
            path: 'cheers/A/S/f.cheer.json',
            song: file.song,
            authors: ['合成さくら'],
            permission: 'original',
            license: 'CC-BY-4.0',
          },
          Buffer.from(JSON.stringify(file)),
          'https://example.com'
        );
      const events = [cue.note(1, 2, '举灯'), cue.mix(3, 4, 'タイガー！ファイヤー！', { name: '合成ミックス' })],
        guessed = page(chart(cue.song(30, 'S', 'A'), '甲', { events }));
      assert.match(
        guessed,
        /<li class="viewer-event" data-kind="note" [^>]*data-title="[^"]*举灯"[^>]*>/,
        'Use content language without a file tag'
      );
      assert.doesNotMatch(guessed, /data-kind="note" [^>]*data-title-lang/);
      expectAll
        .match(guessed, /<span class="viewer-text" translate="no"><bdi>举灯<\/bdi><\/span>/)
        .match(guessed, /data-title="合成ミックス" data-title-lang="ja"/);
      assert.match(guessed, /<span class="viewer-name" translate="no" lang="ja"><bdi>合成ミックス<\/bdi><\/span>/);
      assert.match(
        guessed,
        /<span class="viewer-text" translate="no" lang="ja"><bdi>タイガー！ファイヤー！<\/bdi><\/span>/
      );
      assert.match(
        guessed,
        /<span class="viewer-cue-text" data-cue-text translate="no"><\/span>/,
        'Let the current content set the line language'
      );
      assert.match(guessed, /<ol class="viewer-events" data-events>/);
      const named = page(chart(cue.song(30, 'スイートな合成曲', '합성그룹'), '甲', { events, language: 'zh-Hans' }));
      assert.match(
        named,
        /<span class="viewer-text" translate="no" lang="zh-Hans"><bdi>タイガー！ファイヤー！<\/bdi><\/span>/,
        'Apply language to cheers only'
      );
      assert.match(named, /<span class="viewer-text" translate="no" lang="zh-Hans"><bdi>举灯<\/bdi><\/span>/);
      assert.match(named, /<h1 translate="no"><bdi lang="ja">スイートな合成曲<\/bdi><\/h1>/);
      expectAll
        .match(named, /<span translate="no"><bdi lang="ko">합성그룹<\/bdi><\/span>/)
        .match(named, /<bdi lang="ja">合成さくら<\/bdi>/);
    }
  )
  .test(
    'times are whole seconds rounded down, and rows a negative offset puts past the end cannot be jumped to',
    () => {
      const file = chart(cue.song(201.5, 'S', 'A'), '甲', {
        offset: -5,
        events: [cue.note(5.6, 6, '举灯'), cue.note(196.9, 198, '最后')],
      });
      const page = E.embedPage(
        words,
        {
          path: 'cheers/A/S/f.cheer.json',
          song: file.song,
          authors: ['甲'],
          permission: 'original',
          license: 'CC-BY-4.0',
        },
        Buffer.from(JSON.stringify(file)),
        'https://example.com'
      );
      expectAll.match(page, /data-duration="201.5"/).match(page, /<span data-clock>0:00<\/span> \/ 3:21</);
      assert.match(
        page,
        /data-start="10.6"[^>]*>\n<button type="button" class="viewer-at" aria-label="跳到 0:10">0:10<\/button>/,
        'Show 10.6 s as 0:10'
      );
      // 196.9 + 5 = 201.9 s: past the 201.5 s song. Listed, not reachable.
      assert.match(
        page,
        /data-start="201.9"[^>]*data-unreachable>\n<button type="button" class="viewer-at" aria-label="跳到 3:21" disabled>/
      );
    }
  )
  .test(
    'the embed page shows a built-in group by its name, as the home and song pages do, never by its folder id',
    () => {
      const page = artist => {
        const file = chart({ title: '合成曲目', artist, duration: 60 }, '甲');
        return E.embedPage(
          words,
          {
            path: 'cheers/x/y/f.cheer.json',
            song: file.song,
            authors: ['甲'],
            permission: 'original',
            license: 'CC-BY-4.0',
          },
          Buffer.from(JSON.stringify(file)),
          'https://example.com'
        );
      };
      const group = page('nearly-equal-joy');
      assert.match(group, /<p class="viewer-byline"><span translate="no"><bdi>≒JOY<\/bdi><\/span> · /);
      assert.match(group, /<title>合成曲目 · ≒JOY 的应援 · CheerBook 应援本<\/title>/);
      assert.match(
        group,
        /title=&quot;合成曲目（≒JOY）的应援 · CheerBook&quot;/,
        'Use the same group name in the accessible frame title'
      );
      assert.doesNotMatch(
        group,
        /nearly-equal-joy/,
        'Keep internal group IDs out of page titles, bylines and snippets'
      );
      const other = page('合成组合');
      assert.match(
        other,
        /<p class="viewer-byline"><span translate="no"><bdi>合成组合<\/bdi><\/span> · /,
        'Keep unlisted artists as written'
      );
      assert.match(other, /<title>合成曲目 · 合成组合 的应援 · CheerBook 应援本<\/title>/);
    }
  )
  .test('a home card links to the embed page in the home page’s own language', () => {
    const { t, rich } = S.pageWords(require('../tools/i18n').loadCatalogs(ROOT), 'zh-Hans');
    const entry = {
      path: 'cheers/A/S/f.cheer.json',
      song: cue.song(60, 'S', 'A'),
      authors: ['甲'],
      permission: 'original',
      license: 'CC-BY-4.0',
      events: 1,
    };
    const site = locale => ({ t, rich, locale, to: target => target });
    assert.match(S.tileHTML({ ...site('ja'), embedLocale: 'ja' }, entry), /<a href="\/embed\/A\/S\/f\/">嵌入<\/a>/);
    assert.match(
      S.tileHTML({ ...site('ja'), embedLocale: 'zh-Hans' }, entry),
      /<a href="\/embed\/A\/S\/f\/">嵌入<\/a>/,
      'Fall back to Chinese'
    );
    assert.match(S.tileHTML(site('zh-Hans'), entry), /<a href="\/embed\/A\/S\/f\/">嵌入<\/a>/);
  });
function viewerPage(rows, duration, framed = false) {
  // Play the viewer shared by embeds and standalone pages.
  const document = createDocument(),
    main = document.documentElement.appendChild(document.createElement('main'));
  main.className = 'viewer-main';
  main.dataset.duration = String(duration);
  const el = {};
  for (const name of [
    'player',
    'play',
    'seek',
    'clock',
    'cue',
    'cue-label',
    'cue-text',
    'events',
    'share',
    'download',
  ]) {
    el[name] = main.appendChild(document.createElement('div'));
    el[name].setAttribute('data-' + name, '');
  }
  el.player.hidden = el.cue.hidden = true;
  Object.assign(el.play.dataset, { playLabel: 'play', pauseLabel: 'pause' });
  Object.assign(el['cue-label'].dataset, { nowLabel: 'now', nextLabel: 'next' });
  Object.assign(el.events, {
    offsetTop: 0,
    scrollTop: 0,
    clientHeight: 100,
    scrollTo({ top }) {
      this.scrollTop = top;
    },
  });
  const elements = rows.map(({ start, end, kind, title, unreachable, titleLang, text, textLang }) => {
    const row = Object.assign(el.events.appendChild(document.createElement('li')), {
      className: 'viewer-event',
      offsetTop: 0,
      offsetHeight: 10,
    });
    Object.assign(row.dataset, { start: String(start), end: String(end), kind, title, titleLang });
    if (unreachable) row.setAttribute('data-unreachable', '');
    row.appendChild(document.createElement('button')).className = 'viewer-at';
    if (text) {
      const shout = Object.assign(row.appendChild(document.createElement('span')), {
        className: 'viewer-text',
        textContent: text,
      });
      if (textLang) shout.setAttribute('lang', textLang);
    }
    return row;
  });
  const frames = new Map();
  let nextFrame = 1,
    now = 0;
  const top = {},
    window = framed ? { top, self: {} } : { top, self: top };
  vm.runInNewContext(repoText('site/viewer.js'), {
    document,
    window,
    navigator: {},
    matchMedia: () => ({ matches: true }),
    performance: { now: () => now },
    requestAnimationFrame: callback => {
      const id = nextFrame++;
      frames.set(id, callback);
      return id;
    },
    cancelAnimationFrame: id => frames.delete(id),
  });
  return {
    el,
    rows: elements,
    frames,
    document,
    /** Runs the pending frames at `ms`, as a browser would. */
    advance(ms) {
      now = ms;
      const pending = [...frames];
      frames.clear();
      for (const [, callback] of pending) callback(now);
    },
  };
}
suite
  .test('viewer: one frame is pending while playing, through hiding and showing the page, and none after pause', () => {
    const page = viewerPage([{ start: 1, end: 2, kind: 'call', title: 'Call：A', text: 'A!' }], 60);
    assert.equal(page.el.player.hidden, false);
    page.el.play.click();
    assert.equal(page.frames.size, 1);
    for (let i = 0; i < 3; i++) {
      page.document.dispatchEvent(new Event('visibilitychange'));
      assert.equal(page.frames.size, 1, 'The browser retains the pending callback while hidden');
    }
    page.advance(1500);
    expectAll
      .equal(page.frames.size, 1)
      .equal(page.el.clock.textContent, '0:01')
      .equal(page.el['cue-label'].textContent, 'now');
    assert.equal(page.el['cue-text'].textContent, 'A!');
    page.el.play.click();
    expectAll.equal(page.frames.size, 0).equal(page.el.play.getAttribute('aria-pressed'), 'false');
  })
  .from(
    'viewer: "next" names the line by its title; rows past the end are never next and never jumped to',
    () =>
      viewerPage(
        [
          { start: 5, end: 6, kind: 'mix', title: '开场', text: 'タイガー！ファイヤー！' },
          { start: 64, end: 65, kind: 'call', title: 'Call：Z', text: 'Z!', unreachable: true },
        ],
        60
      ),
    page => {
      expectAll.equal(page.el['cue-label'].textContent, 'next').equal(page.el['cue-text'].textContent, '开场');
      page.el.seek.value = '30';
      page.el.seek.dispatch('input');
      expectAll.equal(page.el['cue-label'].textContent, '').equal(page.el['cue-text'].textContent, '');
      page.rows[1].querySelector('.viewer-at').click();
      assert.equal(page.el.clock.textContent, '0:30');
      page.rows[0].querySelector('.viewer-at').click();
      expectAll
        .equal(page.el.clock.textContent, '0:05')
        .equal(page.el['cue-text'].textContent, 'タイガー！ファイヤー！');
      page.el.seek.value = '999';
      page.el.seek.dispatch('input');
      assert.equal(page.el.clock.textContent, '1:00', 'Keep the seek bar within the song');
    }
  )
  .from(
    'viewer: the line above the list takes the language of what it shows, and drops it for a line that has none',
    () =>
      viewerPage(
        [
          {
            start: 5,
            end: 6,
            kind: 'mix',
            title: '合成ミックス',
            titleLang: 'ja',
            text: 'タイガー！ファイヤー！',
            textLang: 'ko',
          },
          { start: 10, end: 11, kind: 'note', title: '提示：举灯', text: '举灯' },
        ],
        60
      ),
    page => {
      const at = time => {
        page.el.seek.value = String(time);
        page.el.seek.dispatch('input');
      };
      const shown = () => [page.el['cue-text'].textContent, page.el['cue-text'].getAttribute('lang')];
      assert.deepEqual(shown(), ['合成ミックス', 'ja']);
      at(5);
      assert.deepEqual(shown(), ['タイガー！ファイヤー！', 'ko']);
      at(7);
      assert.deepEqual(shown(), ['提示：举灯', null]);
      at(10);
      assert.deepEqual(shown(), ['举灯', null]);
    }
  )
  .from(
    'viewer: inside a frame the embed code and the download link are hidden; on its own they stay',
    () => viewerPage([], 60, true),
    framed => {
      expectAll.equal(framed.el.share.hidden, true).equal(framed.el.download.hidden, true);
      const alone = viewerPage([], 60, false);
      expectAll.equal(alone.el.share.hidden, false).equal(alone.el.download.hidden, false);
    }
  )
  .from(
    'cue titles follow lib/editor.js eventTitle, with the system words from the catalogs',
    () => require('../tools/i18n'),
    T => {
      const zh = T.buildTranslator(T.loadCatalogs(ROOT), 'zh-Hans');
      const library = require('../spec/mix-library.json');
      const chartFor = { members: [cue.member('a', '甲', '#000000')] };
      const events = [
        { kind: 'call', echo: true },
        { kind: 'note', text: '举灯举灯举灯举灯举灯' },
        { kind: 'note', text: '跳' },
        { kind: 'call', text: '{name}！', members: ['a'] },
        { kind: 'mix', text: 'タイガー ファイヤー サイバー ファイバー' },
        { kind: 'mix', text: 'ア イ ウ エ' },
        { kind: 'call', text: 'x', name: ' 名称 ' },
        { kind: 'part', members: ['a'] },
      ];
      const titles = [
        '跟唱',
        '提示：举灯举灯举灯举灯…',
        '提示：跳',
        '名前コール',
        events[4].text,
        events[5].text,
        '名称',
        '演唱',
      ];
      checkEach(
        events.entries(),
        ([i, event]) => E.cueTitle(zh, event, chartFor, library),
        (shown, [i, event]) =>
          expectAll
            .equal(shown, editor.eventTitle(event, chartFor, library), JSON.stringify(event))
            .equal(shown, titles[i])
      );
      const ja = (key, params) =>
        ({
          'editor.kind.echo': 'コール返し',
          'editor.kind.note': 'ヒント',
          'editor.kind.part': 'パート',
          'embed.cueTitle': `${params?.label}: ${params?.text}`,
        })[key];
      assert.equal(
        E.cueTitle(ja, events[0], chartFor, library),
        'コール返し',
        'Use Japanese labels on the Japanese page'
      );
      expectAll
        .equal(E.cueTitle(ja, events[1], chartFor, library), 'ヒント: 举灯举灯举灯举灯…')
        .equal(E.cueTitle(ja, events[7], chartFor, library), 'パート');
    }
  )
  .test(
    'viewer: a row starting at the song’s end is never "now", whether the clock runs out or is dragged there',
    () => {
      const rows = [
        { start: 50, end: 55, kind: 'call', title: 'Call：A', text: 'A!' },
        { start: 60, end: 61, kind: 'call', title: 'Call：Z', text: 'Z!', unreachable: true },
      ];
      const played = viewerPage(rows, 60);
      played.el.seek.value = '59';
      played.el.seek.dispatch('input');
      played.el.play.click();
      played.advance(0);
      played.advance(5000);
      expectAll
        .equal(played.el.clock.textContent, '1:00')
        .equal(played.frames.size, 0)
        .equal(played.el.play.getAttribute('aria-pressed'), 'false');
      expectAll
        .equal(played.el['cue-label'].textContent, '')
        .equal(played.el['cue-text'].textContent, '')
        .equal(played.rows[1].hasAttribute('aria-current'), false);
      const dragged = viewerPage(rows, 60);
      dragged.el.seek.value = '60';
      dragged.el.seek.dispatch('input');
      expectAll.equal(dragged.el['cue-label'].textContent, '').equal(dragged.el['cue-text'].textContent, '');
    }
  );
