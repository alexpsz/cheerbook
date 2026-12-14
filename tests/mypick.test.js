'use strict'; // Test MyPick links using CheerBook's built pages alone.
const {
  cue,
  suite,
  assert,
  expectAll,
  catalogMessages,
  repoText,
  builtSite,
  read,
  chart: sampleChart,
  existsAt,
  path,
  filesAt,
} = require('./helpers.cjs');
const M = require('../tools/mypick'),
  G = require('../lib/groups'),
  { buildIndex } = require('../lib/library');
const { SITE_CSP, HOME_CSP, SUBMISSION_CSP, EDITOR_CSP, EMBED_CSP, VIEWER_CSP } = require('../tools/build-site');
const JOY = 'https://mypick-nearly-equal-joy.kozueginko.com';
const chart = song => sampleChart(song, '合成作者'),
  mypickLinks = html => [...html.matchAll(/<a [^>]*href="(https:\/\/mypick[^"]*)"[^>]*>/g)];
suite
  .from(
    'the MyPick addresses are one https origin per built-in group, listed in the groups’ own order',
    () => M.siteList(),
    list => {
      assert.deepEqual(
        Object.keys(M.SITES).sort(),
        ['equal-love', 'nearly-equal-joy', 'not-equal-me'],
        'List only groups with an existing site'
      );
      const linked = G.GROUPS.filter(group => Object.hasOwn(M.SITES, group.id));
      expectAll
        .deepEqual(
          list.map(site => site.id),
          linked.map(group => group.id)
        )
        .deepEqual(
          list.map(site => site.name),
          linked.map(group => group.name)
        );
      assert.deepEqual(
        M.siteList({ 'not-equal-me': 'https://one.example.com' }).map(site => site.id),
        ['not-equal-me']
      );
      for (const site of list)
        expectAll
          .match(site.url, /^https:\/\/[a-z0-9.-]+\.kozueginko\.com\/$/, site.id)
          .equal(new URL(site.url).pathname, '/');
      assert.equal(new Set(list.map(site => site.url)).size, list.length);
      assert.doesNotMatch(
        repoText('lib/groups.js'),
        /https?:\/\/mypick|kozueginko\.com\/songs/,
        'Keep site addresses out of editor member data'
      );
      assert.deepEqual(
        M.siteList({ 'nearly-equal-joy': JOY }),
        [{ id: 'nearly-equal-joy', name: '≒JOY', url: JOY + '/' }],
        'Omit missing sites'
      );
    }
  )
  .test('the address file is refused when it names an unknown group or anything but a bare https origin', () => {
    assert.deepEqual(
      { ...M.checkedSites({ 'equal-love': 'https://example.com' }) },
      { 'equal-love': 'https://example.com' }
    );
    for (const bad of [
      null,
      [],
      'https://example.com',
      { 'no-such-group': 'https://example.com' },
      { 'equal-love': 'http://example.com' },
      { 'equal-love': 'https://example.com/' },
      { 'equal-love': 'https://example.com/songs' },
      { 'equal-love': 'https://example.com?x=1' },
      { 'equal-love': 'javascript:alert(1)' },
      { 'equal-love': 7 },
    ])
      assert.throws(() => M.checkedSites(bad), /tools\/mypick-sites\.json/, JSON.stringify(bad));
  })
  .test(
    'a song links to its group’s MyPick catalogue searched for the title, and only when the artist is that group',
    () => {
      assert.equal(
        M.songSearchURL('nearly-equal-joy', '合成 曲目'),
        JOY + '/songs/?q=%E5%90%88%E6%88%90+%E6%9B%B2%E7%9B%AE'
      );
      // Every way lib/groups.js knows the group by leads to the same site.
      for (const artist of ['≒JOY', 'ニアジョイ', ' Nearly-Equal-Joy '])
        assert.equal(
          M.songSearchURL(artist, '合成曲目'),
          JOY + '/songs/?q=%E5%90%88%E6%88%90%E6%9B%B2%E7%9B%AE',
          artist
        );
      assert.match(M.songSearchURL('=LOVE', '合成曲目'), /^https:\/\/mypick\.kozueginko\.com\/songs\/\?q=/);
      const url = new URL(M.songSearchURL('≠ME', ' a&b=c #d?e/%41 '));
      assert.equal(
        url.origin + url.pathname,
        'https://mypick-not-equal-me.kozueginko.com/songs/',
        'Keep title data out of the origin and path'
      );
      expectAll.deepEqual([...url.searchParams], [['q', 'a&b=c #d?e/%41']]).equal(url.hash, '');
      // Not one of the groups, a joint or solo credit, nothing to search for, or a group without a site: no link, no guess.
      [
        ['合成组合', '合成曲目'],
        ['=LOVE、≠ME', '合成曲目'],
        ['合成成员(≒JOY)', '合成曲目'],
        ['', '合成曲目'],
        [null, '合成曲目'],
        ['≒JOY', ''],
        ['≒JOY', '  '],
        ['≒JOY', null],
      ].forEach(([artist, title]) =>
        assert.equal(M.songSearchURL(artist, title), null, JSON.stringify([artist, title]))
      );
      assert.equal(M.songSearchURL('≒JOY', '合成曲目', { 'equal-love': 'https://example.com' }), null);
    }
  )
  .from(
    'a built site links to MyPick from the home page’s help and from a group’s song page, and from nowhere else',
    () =>
      builtSite({
        'cheers/nearly-equal-joy/合成 曲目/甲.cheer.json': chart(cue.song(120, '合成 曲目', 'nearly-equal-joy')),
        'cheers/合成组合/别的歌/甲.cheer.json': chart(cue.song(90, '别的歌', '合成组合')),
      }),
    ({ out }) => {
      const home = read(out, 'index.html'),
        help = home.match(/<details class="home-help">[\s\S]*?<\/details>/)[0];
      assert.deepEqual(
        mypickLinks(home).map(link => link[1]),
        M.siteList().map(site => site.url),
        'List each site once in homepage help'
      );
      assert.deepEqual(
        mypickLinks(help).map(link => link[1]),
        M.siteList().map(site => site.url)
      );
      for (const [tag] of mypickLinks(help)) assert.match(tag, / target="_blank" rel="noopener noreferrer"/);
      assert.match(
        help,
        /<nav class="help-sister" aria-label="MyPick"><a [^>]*>MyPick ＝LOVE<\/a><a [^>]*>MyPick ≠ME<\/a><a [^>]*>MyPick ≒JOY<\/a><\/nav>/
      );
      assert.match(
        help,
        /<p>MyPick is an unofficial fan site by the same maintainer, with song info for these groups\.<\/p>/
      );

      const songFile = path.join('songs/nearly-equal-joy', filesAt(out, 'songs/nearly-equal-joy')[0], 'index.html');
      const song = read(out, songFile),
        expected = JOY + '/songs/?q=%E5%90%88%E6%88%90+%E6%9B%B2%E7%9B%AE';
      assert.deepEqual(
        mypickLinks(song).map(link => link[1]),
        [expected],
        'Link once to the group’s title search below the heading'
      );
      assert.match(
        song,
        new RegExp(
          `<div class="hero"><h1>[^]*?</h1><p class="byline">[^]*?</p><p class="related"><a href="${expected.replace(/[.?+]/g, '\\$&')}" target="_blank" rel="noopener noreferrer">See this song&#39;s info on MyPick</a><span class="meta">Unofficial fan site</span></p></div>`
        )
      );
      // Another artist's song page, the author page, the fixed pages and the embed pages have none; nor do the cards.
      const others = [
        'songs/合成组合/别的歌/index.html',
        'authors/合成作者/index.html',
        'mix/index.html',
        'privacy/index.html',
        'guide/index.html',
        'takedown/index.html',
        'editor/index.html',
        '404.html',
        'embed/nearly-equal-joy/合成 曲目/甲/index.html',
      ];
      for (const file of others) assert.deepEqual(mypickLinks(read(out, file)), [], file);
      for (const tile of home.match(/<li class="tile"[\s\S]*?<\/li>/g)) assert.doesNotMatch(tile, /mypick/i);
      assert.doesNotMatch(
        read(out, '_headers'),
        /mypick/i,
        'External links need no resource permissions in the site policy'
      );
      for (const csp of [SITE_CSP, HOME_CSP, SUBMISSION_CSP, EDITOR_CSP, EMBED_CSP, VIEWER_CSP])
        assert.doesNotMatch(csp, /kozueginko/);
      ['index.html', songFile].forEach(file =>
        assert.doesNotMatch(read(out, file), /<(?:script|link|img|iframe|source|video|audio)\b[^>]*mypick/i, file)
      );
    }
  )
  .test('the title searched for on MyPick is the title the page shows, without direction controls', () => {
    const { out } = builtSite({
      'cheers/equal-love/合成曲目/甲.cheer.json': chart(cue.song(120, '合成‮曲目', 'equal-love')),
    });
    const song = read(out, path.join('songs/equal-love', filesAt(out, 'songs/equal-love')[0], 'index.html'));
    assert.match(song, /<h1><bdi[^>]*>合成曲目<\/bdi><\/h1>/, 'Remove direction controls from the song heading');
    assert.deepEqual(
      mypickLinks(song).map(link => new URL(link[1]).searchParams.get('q')),
      ['合成曲目']
    );
  })
  .test('the four languages each have the MyPick words, and none calls the sites official', () => {
    const words = locale => ({ ...catalogMessages(locale, 'site'), ...catalogMessages(locale, 'pages') });
    const text = value => (typeof value === 'string' ? value : value.text);
    for (const locale of ['zh-Hans', 'ja', 'en', 'ko'])
      for (const key of ['site.home.mypick', 'pages.song.mypick'])
        assert.ok(text(words(locale)[key]).includes('MyPick'), `${locale} ${key}`);
    for (const [locale, word] of Object.entries({ 'zh-Hans': '非官方', ja: '非公式', en: /unofficial/i, ko: '비공식' }))
      // Unofficial, in each language's own word.
      for (const key of ['site.home.mypick', 'pages.song.mypickNote'])
        assert.match(text(words(locale)[key]), new RegExp(word), `${locale} ${key}`);
    // And "official" appears nowhere in them except inside that word.
    for (const [locale, word] of Object.entries({
      'zh-Hans': /(?<!非)官方/,
      ja: /(?<!非)公式/,
      en: /(?<!un)official/i,
      ko: /(?<!비)공식/,
    })) {
      for (const key of ['site.home.mypick', 'pages.song.mypick', 'pages.song.mypickNote'])
        assert.doesNotMatch(text(words(locale)[key]), word, `${locale} ${key}`);
    }
  })
  .test('index.json gives each cheer the address of its song page, hashed ending and all; the version stays 1', () => {
    const index = buildIndex(
      [{ path: 'cheers/a/b/c.cheer.json' }, { path: 'cheers/a/d/e.cheer.json' }],
      [],
      new Map([
        ['cheers/a/b/c.cheer.json', '/songs/a/b/'],
        ['cheers/a/d/e.cheer.json', null],
      ])
    );
    expectAll
      .equal(index.version, 1, 'Keep the index version when adding page links')
      .equal(index.cheers[0].songPage, '/songs/a/b/');
    assert.ok(!Object.hasOwn(index.cheers[1], 'songPage'));
    assert.ok(
      buildIndex([{ path: 'cheers/a/b/c.cheer.json' }]).cheers.every(entry => !Object.hasOwn(entry, 'songPage'))
    );

    const files = {
      'cheers/合成组合/合成之歌/甲.cheer.json': chart(cue.song(120, '合成之歌', '合成组合')),
      'cheers/合成组合/合成之歌/乙.cheer.json': chart(cue.song(121, '合成之歌', '合成组合')),
      'cheers/合成组合/合成 之歌/甲.cheer.json': chart(cue.song(90, '合成 之歌', '合成组合')),
      'cheers/Synthetic Unit/Lantern/甲.cheer.json': chart(cue.song(60, 'Lantern', 'Synthetic Unit')),
    };
    const { out } = builtSite(files),
      built = JSON.parse(read(out, 'index.json'));
    expectAll.equal(built.format, 'cheerbook-index').equal(built.version, 1);
    const pages = Object.fromEntries(built.cheers.map(entry => [entry.path, entry.songPage]));
    assert.deepEqual(Object.keys(pages).sort(), Object.keys(files).sort());
    // A plain title's page is the title itself; two files of one song share it.
    assert.equal(
      pages['cheers/合成组合/合成之歌/甲.cheer.json'],
      '/songs/' + encodeURIComponent('合成组合') + '/' + encodeURIComponent('合成之歌') + '/'
    );
    assert.equal(pages['cheers/合成组合/合成之歌/乙.cheer.json'], pages['cheers/合成组合/合成之歌/甲.cheer.json']);
    assert.match(
      decodeURIComponent(pages['cheers/合成组合/合成 之歌/甲.cheer.json']),
      /^\/songs\/合成组合\/合成-之歌-[0-9a-f]{8}\/$/,
      'Hash disambiguated titles'
    );
    assert.match(
      decodeURIComponent(pages['cheers/Synthetic Unit/Lantern/甲.cheer.json']),
      /^\/songs\/synthetic-unit-[0-9a-f]{8}\/lantern\/$/
    );
    const sitemap = read(out, 'sitemap.xml'),
      home = read(out, 'index.html'); // The built page, sitemap and home card share one URL.
    for (const [file, page] of Object.entries(pages)) {
      expectAll
        .match(page, /^\/songs\/[^/?#]+\/[^/?#]+\/$/, file)
        .ok(existsAt(out, decodeURIComponent(page).slice(1), 'index.html'), file);
      assert.ok(sitemap.includes(`https://cheerbook.kozueginko.com${page}</loc>`), file);
      assert.ok(home.includes(`<h3><a href="${page}">`), file);
    }
  });
