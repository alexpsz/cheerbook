'use strict'; // Build song and author pages from a synthetic library.
const {
  cue,
  suite,
  score,
  checkEach,
  assert,
  expectAll,
  within,
  changeChineseWord,
  ROOT,
  makeRepo,
  builtSite,
  read,
  existsAt,
  bytesAt,
  fs,
  path,
  filesAt,
  jsonAt,
} = require('./helpers.cjs');
const P = require('../tools/build-pages'),
  T = require('../tools/i18n');
const { buildSite, headersFor, SITE_ORIGIN } = require('../tools/build-site'),
  { RESERVED } = require('../lib/paths');
// One file of one song by one author, as the index lists it; and the Chinese words.
const edition = (path, title = 's', { artist = 'g', authors = [], events = 1, license = 'CC0-1.0' } = {}) => ({
  path,
  song: cue.song(60, title, artist),
  authors,
  events,
  permission: 'original',
  license,
});
const attributed = (path, title = 'song', artist = 'group') => edition(path, title, { artist, license: 'CC-BY-4.0' });
const entry = edition('cheers/g/s/a.cheer.json', 's', { authors: ['a'], events: 3 }),
  zh = T.buildTranslator(T.loadCatalogs(ROOT), 'zh-Hans');
const chinesePages = library => new Map(P.pages({ t: zh, locale: 'zh-Hans', locales: ['zh-Hans'] }, library));
const chart = (song, authors, extra) =>
  score(song, authors, { events: [cue.note(1, 2, '举灯'), cue.note(3, 4, '举灯')] }, extra);
suite
  .test('a slug keeps the name readable and safe as one path segment', () => {
    assert.deepEqual(P.slugPart('笑って フラジール'), { slug: '笑って-フラジール', cut: false });
    expectAll
      .deepEqual(P.slugPart('  A / B  #1 & 100%  '), { slug: 'A-B-1-100', cut: false })
      .deepEqual(P.slugPart('..hidden.'), { slug: 'hidden', cut: false });
    expectAll
      .deepEqual(P.slugPart('a​b‮c\u0007d'), { slug: 'abcd', cut: false })
      .deepEqual(P.slugPart('Ｃａｆé'.normalize('NFD')), { slug: 'Ｃａｆé', cut: false });
    const long = P.slugPart('🎤'.repeat(64));
    expectAll.equal(long.cut, true).equal(long.slug, '🎤'.repeat(P.SLUG_BYTES / 4));
  })
  .rows(
    'slug trimming scans internal dot runs once and strips only the edges',
    () => [1, P.SLUG_BYTES - 2, P.SLUG_BYTES, 120000],
    n => {
      const input = '..a' + '.'.repeat(n) + 'b..',
        result = within(1000, P.slugPart, input);
      assert.deepEqual(
        result,
        n + 2 > P.SLUG_BYTES ? { slug: 'a', cut: true } : { slug: input.slice(2, -2), cut: false }
      );
    }
  )
  .test('a segment is the text itself only when nothing else could have the same one', () => {
    const hashed = text => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-[0-9a-f]{8}$`);
    for (const plain of ['aki', '甲', 'nearly-equal-joy', 'いま、月は満ちる', '노래'])
      assert.equal(P.segment(plain, plain), plain);
    assert.match(P.segment('Aki', 'Aki'), hashed('Aki'), 'Unsafe or ambiguous segments need a hash of their own key');
    expectAll
      .match(P.segment('笑って フラジール', 'k'), hashed('笑って-フラジール'))
      .match(P.segment('a-b-0123abcd', 'a-b-0123abcd'), hashed('a-b-0123abcd'));
    expectAll
      .match(P.segment('index.html', 'index.html'), hashed('index.html'))
      .match(P.segment('ß', 'ß'), hashed('ß'))
      .match(P.segment('ẞ', 'ẞ'), hashed('ẞ'));
    expectAll
      .match(P.segment('///', '///'), /^id-[0-9a-f]{8}$/)
      .ok(Buffer.byteLength(P.segment('🎤'.repeat(64), 'x')) <= P.SLUG_BYTES + 9);
    // Reserved device names, with or without an extension, never stay reserved.
    checkEach(
      ['con', 'CON', 'CON.txt', 'LPT1.log', 'nul.tar.gz', 'com1'],
      name => P.segment(name, name),
      (result, name) => expectAll.equal(RESERVED.test(result), false, `${name} → ${result}`).match(result, /^_/, name)
    );
    assert.equal(P.segment('Aki', 'Aki'), P.segment('Aki', 'Aki'), 'Repeating a lookup must give a stable address');
    assert.notEqual(P.fold(P.segment('Aki', 'Aki')), P.fold(P.segment('aki', 'aki')));
  })
  .rows(
    'song suffixes use the normalized artist and title together',
    () => ['合成甲', '合成乙', 'Alpha', 'Beta', 'A\u030a'],
    artist => {
      const group = artist.normalize('NFC').toLowerCase(),
        suffix = require('node:crypto')
          .hash('sha256', group + '/story time')
          .slice(0, 8);
      const { songs } = P.catalog([{ ...entry, path: 'cheers/' + artist + '/Story Time/a.cheer.json' }], new Map());
      assert.equal(songs[0].pathname, '/songs/' + encodeURIComponent(group) + '/story-time-' + suffix + '/');
    }
  )
  .test('songs group by folder regardless of case, authors by trimmed name, and links stay with their files', () => {
    const a = attributed('cheers/Group/Song/a.cheer.json'),
      b = attributed('cheers/group/song/b.cheer.json'),
      c = attributed('cheers/Group/Other/a.cheer.json', 'other');
    const library = P.catalog(
      [c, b, a],
      new Map([
        [a.path, { credits: { authors: [{ name: 'Aki', url: 'https://example.com/aki' }] } }],
        [b.path, { credits: { authors: [{ name: ' Aki ', url: 'https://example.com/aki' }, { name: 'aki' }] } }],
        [c.path, { credits: { authors: [{ name: 'Aki', url: 'https://example.com/aki2' }] } }],
      ])
    );
    assert.deepEqual(
      library.songs.map(song => [song.pathname, song.entries.map(e => e.path)]),
      [
        ['/songs/group/other/', [c.path]],
        ['/songs/group/song/', [a.path, b.path]],
      ]
    );
    assert.equal(library.authors.length, 2, 'Trim author names, preserve case and keep the first spelling');
    const aki = library.authors.find(author => author.key === 'Aki');
    expectAll
      .equal(aki.name, 'Aki')
      .equal(aki.entries.length, 3)
      .deepEqual(aki.urls, [], 'Only links shared by all files belong to the page');
    assert.deepEqual(
      [...aki.links],
      [
        [c.path, ['https://example.com/aki2']],
        [a.path, ['https://example.com/aki']],
        [b.path, ['https://example.com/aki']],
      ]
    );
    assert.match(aki.pathname, /^\/authors\/Aki-[0-9a-f]{8}\/$/);
    assert.equal(library.authors.find(author => author.key === 'aki').pathname, '/authors/aki/');
    assert.deepEqual(
      P.pagePaths(library),
      [...library.songs, ...library.authors].map(page => page.pathname)
    );
  })
  .test('shared links keep the first file’s order and each edition keeps only its own extras', () => {
    const second = edition('cheers/g/s/b.cheer.json'),
      url = key => 'https://example.com/' + key;
    const credit = (row, keys) => [
      row.path,
      { credits: { authors: [...keys].map(key => ({ name: 'a', url: url(key) })) } },
    ];
    const library = P.catalog([second, entry], new Map([credit(second, 'azrr'), credit(entry, 'zpqaaz')]));
    const pages = chinesePages(library),
      sections = pages.get('authors/a/index.html').split('<li class="group-row work">');
    const captures = (html, pattern) => Array.from(html.matchAll(pattern), match => match[1]);
    assert.deepEqual([...library.authors[0].links.values()], [['z', 'p', 'q', 'a'].map(url), ['a', 'z', 'r'].map(url)]);
    assert.deepEqual(
      sections.map(section => captures(section, /href="https:\/\/example\.com\/(\w)"/g)),
      [['z', 'a'], ['p', 'q'], ['r']]
    );
    assert.deepEqual(captures(pages.get('songs/g/s/index.html'), /class="group-row version" id="(v\d+)"/g), [
      'v1',
      'v2',
    ]);
  })
  .test('an address once shared keeps leading to the same song or author as the library grows', () => {
    const first = [
      attributed('cheers/Group/Song/a.cheer.json', 'Song', 'Group'),
      attributed('cheers/x/y/a.cheer.json', 'y', 'x'),
    ];
    const firstFiles = new Map([
      [first[0].path, { credits: { authors: [{ name: 'Aki' }] } }],
      [first[1].path, { credits: { authors: [{ name: 'aki' }] } }],
    ]);
    const before = P.catalog(first, firstFiles),
      akiBefore = before.authors.find(author => author.key === 'Aki');
    const added = [
      attributed('cheers/group/song/b.cheer.json', 'song', 'group'),
      attributed('cheers/x/y-2/a.cheer.json', 'y 2', 'x'),
    ];
    const squatter = akiBefore.segments[0]; // Check that adding a case, whitespace or hash lookalike cannot move an existing URL.
    const addedFiles = new Map([
      [added[0].path, { credits: { authors: [{ name: 'AKI' }, { name: ' aki ' }] } }],
      [added[1].path, { credits: { authors: [{ name: squatter }, { name: 'ẞ' }, { name: 'ß' }] } }],
    ]);
    const after = P.catalog([...first, ...added], new Map([...firstFiles, ...addedFiles]));
    [...before.songs, ...before.authors].forEach(page =>
      assert.equal(
        [...after.songs, ...after.authors].find(other => other.key === page.key).pathname,
        page.pathname,
        page.key
      )
    );
    const root = makeRepo({
      'cheers/合成组合/合成之歌/a.cheer.json': chart(cue.song(60, '合成之歌', '合成组合'), [{ name: 'Aki' }]),
    });
    buildSite(root, path.join(root, 'one'));
    const shared = filesAt(root, 'one', 'authors');
    assert.equal(shared.length, 1, 'Preserve one author link for Aki across builds');
    const second = chart(cue.song(60, '合成之歌', '合成组合'), [{ name: 'aki' }, { name: shared[0] }]);
    second.events.push(cue.note(10, 11, '举灯'));
    fs.writeFileSync(path.join(root, 'cheers/合成组合/合成之歌/b.cheer.json'), JSON.stringify(second));
    buildSite(root, path.join(root, 'two'));
    assert.match(
      read(path.join(root, 'two'), `authors/${shared[0]}/index.html`),
      /<h1><bdi translate="no">Aki<\/bdi><\/h1>/
    );
    expectAll
      .equal(filesAt(root, 'two', 'authors').length, 3)
      .deepEqual(filesAt(root, 'two', 'songs'), filesAt(root, 'one', 'songs'));
  })
  .from(
    'the site gets a page per song and per author, linked both ways and into the editor',
    () =>
      builtSite({
        'cheers/合成组合/笑って フラジール/甲.cheer.json': chart(
          { title: '笑って フラジール', artist: '合成组合', duration: 200, album: '合成专辑' },
          [{ name: '甲', url: 'https://example.com/a' }, { name: '<b>乙</b>' }],
          { note: '合成说明 <i>' }
        ),
        'cheers/合成组合/笑って フラジール/乙.cheer.json': chart(cue.song(201, '笑って フラジール', '合成组合'), [
          { name: '<b>乙</b>', url: 'https://example.com/b?x=1&y=2' },
        ]),
        'cheers/합성/노래/甲.cheer.json': chart(cue.song(90, '노래', '합성'), [
          { name: '甲', url: 'https://example.com/a' },
        ]),
      }),
    ({ out }) => {
      const songSegment = P.segment(P.fold('笑って フラジール'), P.fold('合成组合/笑って フラジール'));
      assert.match(songSegment, /^笑って-フラジール-[0-9a-f]{8}$/);
      const songFile = `songs/合成组合/${songSegment}/index.html`,
        song = read(out, songFile);
      const songPath = '/songs/' + encodeURIComponent('合成组合') + '/' + encodeURIComponent(songSegment) + '/';
      expectAll
        .match(song, new RegExp(`<link rel="canonical" href="${SITE_ORIGIN}${songPath}">`))
        .match(song, /<html lang="en">/);
      expectAll
        .match(song, /<h1><bdi translate="no" lang="ja">笑って フラジール<\/bdi><\/h1>/)
        .match(song, /<h2 id="versions">2 call guides<\/h2>/);
      expectAll
        .equal((song.match(/class="group-row version"/g) || []).length, 2)
        .match(song, /&lt;b&gt;乙&lt;\/b&gt;/)
        .doesNotMatch(song, /<b>乙/);
      expectAll
        .match(song, /<dd data-user-content><bdi>合成说明 &lt;i&gt;<\/bdi><\/dd>/)
        .match(song, /<dt>Album<\/dt><dd><bdi translate="no">合成专辑<\/bdi><\/dd>/);
      assert.match(song, /<a class="button primary" href="\/editor\/\?cheer=%2Fcheers%2F[^"]+">Watch on the web<\/a>/);
      assert.match(song, /<span class="fact">2 marks<\/span>/);
      expectAll
        .doesNotMatch(
          song,
          /<script(?![^>]*\bsrc=)/,
          'Keep scripts external so the page works under its content policy'
        )
        .doesNotMatch(song, /<style|\sstyle=/);
      assert.deepEqual(
        [...song.matchAll(/<script[^>]* src="([^"?]+)/g)].map(match => match[1]),
        ['/locale.js', '/locale-ready.js', '/share.js']
      );
      assert.match(song, /<link rel="stylesheet" href="\/works\.css\?v=[0-9a-f]{10}">/);
      assert.match(
        song,
        new RegExp(`<meta property="og:image" content="${SITE_ORIGIN}/og/en\\.png">`),
        'Use this language’s social image'
      );
      assert.match(song, new RegExp(`<meta property="og:url" content="${SITE_ORIGIN}${songPath}">`));
      assert.match(song, /<meta property="og:title" content="Calls for 笑って フラジール \(合成组合\) · CheerBook">/);
      assert.match(song, /<meta name="twitter:card" content="summary_large_image">/);
      const yiSegment = P.segment('<b>乙</b>', '<b>乙</b>');
      expectAll
        .match(yiSegment, /^b-乙-b-[0-9a-f]{8}$/)
        .deepEqual(filesAt(out, 'authors').sort(), [yiSegment, '甲'].sort());
      const jia = read(out, 'authors/甲/index.html');
      assert.match(jia, /<h2 id="works">2 call guides<\/h2>/);
      assert.match(jia, /<a href="https:\/\/example\.com\/a" rel="noreferrer ugc" translate="no">example\.com\/a<\/a>/);
      expectAll
        .equal((jia.match(/example\.com\/a"/g) || []).length, 1)
        .match(jia, /<h3><a href="\/songs\/[^"]+\/"><bdi translate="no" lang="ko">노래<\/bdi><\/a><\/h3>/);
      assert.ok(jia.includes(`<dt>With</dt><dd><a href="/authors/${encodeURIComponent(yiSegment)}/">`));
      const yi = read(out, `authors/${yiSegment}/index.html`);
      // Only one of 乙's two files gives this link: shown with that work, not under the name.
      assert.match(
        yi,
        /<dt>Links in this file<\/dt><dd><a href="https:\/\/example\.com\/b\?x=1&amp;y=2" rel="noreferrer ugc" translate="no">/
      );
      expectAll
        .doesNotMatch(yi, /<ul class="links">/)
        .match(jia, /<ul class="links"><li><a href="https:\/\/example\.com\/a"/);
      assert.match(yi, /<h1><bdi translate="no">&lt;b&gt;乙&lt;\/b&gt;<\/bdi><\/h1>/);
      for (const file of [songFile, 'authors/甲/index.html', `authors/${yiSegment}/index.html`]) {
        // All new links must resolve in the build.
        for (const [, raw] of read(out, file).matchAll(/\shref="([^"]*)"/g)) {
          const link = raw.replace(/&amp;/g, '&');
          if (!link.startsWith('/') || link.startsWith('//')) continue;
          const target = decodeURIComponent(link.split(/[?#]/)[0]);
          assert.ok(existsAt(out, target.endsWith('/') ? target + 'index.html' : target), `${file} → ${link}`);
        }
      }
      const map = read(out, 'sitemap.xml');
      assert.ok(map.includes(`<loc>${SITE_ORIGIN}${songPath}</loc>`), 'Include each song URL in the sitemap');
      assert.ok(map.includes(`<loc>${SITE_ORIGIN}/authors/${encodeURIComponent('甲')}/</loc>`));
      const built = Object.keys(T.loadCatalogs(ROOT)); // The languages the repository has catalogs for, each with the same rules as Chinese.
      assert.equal(
        read(out, '_headers'),
        headersFor(require('../lib/i18n').LOCALES.filter(locale => built.includes(locale)))
      );
      assert.doesNotMatch(read(out, '_headers'), /songs|authors/);
      checkEach(
        ['zh-Hans', 'ja', 'en', 'ko'],
        locale => bytesAt(out, 'og', locale + '.png'),
        (png, locale) => {
          // One card-sized PNG per language.
          assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG', locale);
          assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [P.OG_SIZE.width, P.OG_SIZE.height], locale);
        }
      );
    }
  );
function pseudoCatalogs(locale) {
  // Mark every Chinese string to expose fallbacks in the Japanese page.
  const catalogs = T.loadCatalogs(ROOT);
  const mark = value =>
    typeof value === 'string'
      ? `［${locale}］${value}`
      : Array.isArray(value)
        ? value.map(mark)
        : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mark(v)]));
  catalogs[locale] = Object.fromEntries(
    Object.entries(catalogs['zh-Hans']).map(([namespace, file]) => [
      namespace,
      {
        meta: { locale, status: 'machine' },
        messages: Object.fromEntries(
          Object.entries(file.messages).map(([key, value]) => [key, { text: mark(value), src: T.sourceHash(value) }])
        ),
      },
    ])
  );
  return catalogs;
}
suite
  .from(
    'in another language the pages are in its words, at the shared path',
    () => pseudoCatalogs('ja'),
    catalogs => {
      assert.deepEqual(T.checkCatalogs(catalogs).problems, []);
      const t = T.buildTranslator(catalogs, 'ja'),
        pagesFor = song =>
          new Map(
            P.pages(
              { t, locale: 'ja', locales: ['zh-Hans', 'ja'] },
              P.catalog([{ ...entry, song }], new Map([[entry.path, { credits: { authors: [{ name: 'a' }] } }]]))
            )
          );
      const files = pagesFor(entry.song);
      assert.deepEqual([...files.keys()], ['songs/g/s/index.html', 'authors/a/index.html']);
      const song = files.get('songs/g/s/index.html');
      expectAll.match(song, /<html lang="ja">/).match(song, /<title>［ja］s（g）的应援 · CheerBook 应援本<\/title>/);
      expectAll
        .match(song, /<meta property="og:title" content="［ja］s（g）的应援/)
        .match(song, /<meta property="og:description" content="［ja］g《s》的 1 份应援/);
      expectAll
        .match(song, /<h2 id="versions">［ja］1 份应援<\/h2>/)
        .match(song, /<a class="button primary" href="\/editor\/\?cheer=[^"]+">［ja］在网页上观看<\/a>/);
      assert.match(song, /<meta property="og:image:alt" content="［ja］/);
      const main = song.slice(song.indexOf('<main'), song.indexOf('</main>')); // All body text must carry the Japanese catalog marker.
      for (const text of main
        .replace(/<[^>]+>/g, '\n')
        .split('\n')
        .map(line => line.trim())
        .filter(line => /[一-鿿]/.test(line)))
        assert.match(text, /^［ja］/, text);
      expectAll
        .match(song, /<a href="\/authors\/a\/">/)
        .match(song, new RegExp(`<link rel="canonical" href="${SITE_ORIGIN}/songs/g/s/">`));
      assert.match(song, new RegExp(`<meta property="og:url" content="${SITE_ORIGIN}/songs/g/s/">`));
      expectAll
        .match(song, new RegExp(`<meta property="og:image" content="${SITE_ORIGIN}/og/ja\\.png">`))
        .match(song, /<meta property="og:locale" content="ja_JP">/);
      const author = files.get('authors/a/index.html');
      expectAll
        .match(author, /<title>［ja］a 的应援/)
        .match(author, new RegExp(`<link rel="canonical" href="${SITE_ORIGIN}/authors/a/">`));
      const named = pagesFor({
        ...entry.song,
        artist: 'ノンフィクション',
        album: '合成之歌',
        title: '整块三文鱼上传 · 大好きゼ',
      }).get('songs/g/s/index.html');
      assert.match(named, /<p class="byline"><bdi\b[^>]* lang="ja"[^>]*>ノンフィクション<\/bdi><\/p>/);
      expectAll
        .match(named, /<dd><bdi translate="no">合成之歌<\/bdi><\/dd>/)
        .match(named, /<h1><bdi translate="no">整块三文鱼上传 · 大好きゼ<\/bdi><\/h1>/);
    }
  )
  .test('the repository has a social card for every language, and its words in the pages namespace', () => {
    for (const locale of ['zh-Hans', 'ja', 'en', 'ko'])
      assert.ok(fs.statSync(path.join(ROOT, 'site', 'og', locale + '.png')).size < 300_000, locale);
    const catalogs = T.loadCatalogs(ROOT);
    assert.ok(catalogs['zh-Hans'].pages.messages['pages.og.tagline']);
    assert.ok(Object.keys(catalogs['zh-Hans'].pages.messages).every(key => key.startsWith('pages.')));
  })
  .from(
    'the social card pictures were made from the cards as they are now',
    () => require('../tools/make-og.cjs'),
    og => {
      const recorded = jsonAt(og.RECORD),
        current = og.digests();
      for (const locale of Object.keys(current))
        assert.equal(
          recorded[locale],
          current[locale],
          `site/og/${locale}.png 的文案、模板或图标变了，图片没有重做：请运行 node tools/make-og.cjs 并提交新图片与 tools/og-cards.json。`
        );
      const root = makeRepo({});
      changeChineseWord(root, 'pages', 'pages.og.tagline', '合成标语');
      expectAll
        .notEqual(og.digests(root)['zh-Hans'], current['zh-Hans'], 'Changing the tagline must change its digest')
        .equal(og.digests(root).ja, current.ja);
    }
  )
  .from(
    'the command line build writes the pages too',
    () => require('node:child_process'),
    ({ execFileSync }) => {
      const root = makeRepo({ 'cheers/g/s/a.cheer.json': chart(cue.song(60, 's', 'g'), [{ name: 'a' }]) }),
        out = path.join(root, 'out');
      execFileSync(process.execPath, [path.join(ROOT, 'tools', 'build-site.js'), '--root', root, out], {
        stdio: 'pipe',
      });
      expectAll
        .match(read(out, 'songs/g/s/index.html'), /<a href="\/authors\/a\/">/)
        .match(read(out, 'authors/a/index.html'), /<a href="\/songs\/g\/s\/">/);
    }
  )
  .test(
    'a link whose address differs from its text is not shown, and a name credited twice in a file shows once',
    () => {
      const file = {
        credits: {
          authors: [
            { name: 'a', url: 'https://example.com/\u202Egnp.exe' },
            { name: 'a', url: 'HTTPS://example.com/ok' },
          ],
        },
      };
      const library = P.catalog([entry], new Map([[entry.path, file]]));
      assert.deepEqual(library.authors[0].urls, ['HTTPS://example.com/ok']);
      assert.equal(
        (
          chinesePages(library)
            .get('songs/g/s/index.html')
            .match(/href="\/authors\/a\/"/g) || []
        ).length,
        1
      );
    }
  )
  .from(
    'a name with nothing left and a name that looks like a hash each keep their own page',
    () => edition('cheers/g/s/a.cheer.json'),
    entry => {
      const empty = P.segment('///', '///'),
        lookalike = empty.slice(3);
      const library = P.catalog(
        [entry],
        new Map([[entry.path, { credits: { authors: [{ name: '///' }, { name: lookalike }] } }]])
      );
      assert.deepEqual(
        library.authors.map(author => author.pathname).sort(),
        [`/authors/${lookalike}/`, `/authors/${empty}/`].sort()
      );
    }
  )
  .test('songs the library tells apart get pages of their own, even where a disk would not tell them apart', () => {
    const entry = (file, title) => edition(file, title, { authors: ['a'] });
    const sharp = entry('cheers/g/ß/a.cheer.json', 'ß'),
      capital = entry('cheers/g/ẞ/a.cheer.json', 'ẞ');
    const files = new Map([sharp, capital].map(e => [e.path, { credits: { authors: [{ name: 'a' }] } }])),
      library = P.catalog([sharp, capital], files);
    assert.equal(
      library.songs.length,
      2,
      'The song keys for ß and ẞ are distinct even where the filesystem folds them together'
    );
    const paths = library.songs.map(song => song.pathname);
    assert.equal(new Set(paths.map(P.fold)).size, 2, paths.join(' '));
    const pages = chinesePages(library);
    checkEach(
      library.songs,
      song => pages.get(decodeURIComponent(song.pathname).slice(1) + 'index.html'),
      (html, song) => {
        assert.ok(html.includes(`<link rel="canonical" href="${SITE_ORIGIN}${song.pathname}">`), song.pathname);
        assert.equal((html.match(/class="group-row version"/g) || []).length, 1, song.pathname);
        assert.ok(html.includes(`<h1><bdi translate="no">${song.entries[0].song.title}</bdi></h1>`));
      }
    );
  })
  .test("an author name padded with the format's blank characters is the same author", () => {
    const a = edition('cheers/g/s/a.cheer.json'),
      b = edition('cheers/g/s/b.cheer.json'),
      c = edition('cheers/g/s/c.cheer.json');
    const files = new Map([
      [a.path, { credits: { authors: [{ name: 'Aki' }] } }],
      [b.path, { credits: { authors: [{ name: ' Aki ' }] } }],
      [c.path, { credits: { authors: [{ name: 'Aki​' }] } }],
    ]);
    const library = P.catalog([a, b, c], files);
    expectAll
      .equal(library.authors.length, 1)
      .equal(library.authors[0].name, 'Aki')
      .equal(library.authors[0].entries.length, 3);
    assert.deepEqual([...P.entryPages(library, c).authors], [['Aki​', library.authors[0].pathname]]);
    assert.equal(P.entryPages(library, c).song, library.songs[0].pathname);
  });
