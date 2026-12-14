'use strict'; // Use synthetic libraries for the website output and policy checks.
const {
  cue,
  suite,
  checkEach,
  assert,
  expectAll,
  ROOT,
  repoText,
  catalogMessages,
  makeRepo,
  builtSite,
  chart,
  read,
  headerPolicies,
  directives,
  scriptsAt,
  textAt,
  existsAt,
  jsonAt,
  bytesAt,
  editorFiles: builtEditorAppFiles,
  fs,
  path,
} = require('./helpers.cjs');
const { pageLinks } = require('./site-links.cjs'),
  { buildSite, escapeHTML, href, clock } = require('../tools/build-site');
const builtEditorApp = out =>
    builtEditorAppFiles(out)
      .map(n => textAt(out, 'editor', n))
      .join('\n'),
  { flat } = require('./fixtures/source.cjs');
/** Read-only checks share the built files for their library. A test that edits sources builds its own. */
function testsOnSite(files) {
  let output;
  return () => (output ??= builtSite(files).out);
}
const emptySiteCases = testsOnSite({}),
  builtFile =
    (...parts) =>
    () =>
      textAt(emptySiteCases(), ...parts);
const firstEdition = () => chart(cue.song(180, '合成曲目', '合成组合'), '甲');
const songSiteCases = testsOnSite({ 'cheers/合成组合/合成曲目/a.cheer.json': firstEdition() });
const twoEditions = first =>
  builtSite({
    'cheers/合成组合/合成曲目/a.cheer.json': first,
    'cheers/合成组合/合成曲目/b.cheer.json': chart({ ...first.song, duration: 181 }, '乙'),
  }).out;
/** Each searchable record is a complete library entry, independently of its presentation. */
const entryRows = home => home.match(/<li\b(?=[^>]*\bdata-search=)[^>]*>[\s\S]*?<\/li>/g) || [];
const emptyRepo = () => makeRepo({});
suite
  .from(
    'an empty library builds a home page that invites the first contribution',
    () => builtSite(),
    ({ out, result }) => {
      assert.deepEqual(result, { entries: 0, mixes: 0 });
      const home = read(out, 'index.html');
      expectAll.match(home, /No submissions yet/).doesNotMatch(home, /id="filter"/);
      [
        'mix/index.html',
        '404.html',
        '_headers',
        'index.json',
        'spec/cheer.schema.json',
        'spec/mix-library.json',
        'components.css',
        'app.js',
        'favicon.svg',
      ].forEach(file => assert.ok(existsAt(out, file), file));
      assert.equal(jsonAt(out, 'index.json').count, 0);
    }
  )
  .from(
    'contributors’ text is escaped and their files are published under their paths',
    () => '<script>alert(1)</script>"\'&',
    evil => {
      const file = 'cheers/' + evil.replace(/[<>"/\\:*?|]/g, '_') + '/曲/作者.cheer.json';
      const { out, result } = builtSite({
        [file]: chart({ title: '曲', artist: evil, duration: 200 }, '<img src=x onerror=1>'),
      });
      assert.deepEqual(result, { entries: 1, mixes: 0 });
      const home = read(out, 'index.html');
      expectAll
        .doesNotMatch(home, /<script>alert|<img src=x/)
        .match(home, /&lt;script&gt;alert\(1\)&lt;\/script&gt;&quot;&#39;&amp;/);
      assert.match(home, new RegExp(`href="${href(file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" download`));
      const nativeLink = new URL(home.match(/href="(liveglow:[^"]+)"/)[1]);
      expectAll
        .equal(nativeLink.host, 'cheer')
        .equal(nativeLink.pathname, '/import')
        .deepEqual([...nativeLink.searchParams], [['path', file]]);
      assert.ok(existsAt(out, file));
    }
  )
  .test('a group folder id keeps its address and is searchable by id, display name and aliases', t => {
    const file = 'cheers/nearly-equal-joy/synthetic/chart.cheer.json',
      { out } = builtSite({ [file]: chart(cue.song(90, 'synthetic', 'nearly-equal-joy'), '合成作者') }, { t });
    const [card] = entryRows(textAt(out, 'index.html')),
      search = card.match(/data-search="([^"]+)"/)[1];
    for (const query of ['ニアジョイ', 'nearly', '≒JOY']) assert.ok(search.includes(query), query);
    assert.match(card, /class="byline"[^>]*><bdi[^>]*>≒JOY<\/bdi>/);
    const page = textAt(out, 'songs/nearly-equal-joy/synthetic/index.html');
    expectAll.match(page, /<title\b[^>]*>[^<]*≒JOY/).match(page, /property="og:description" content="[^"]*≒JOY/);
    expectAll
      .match(page, /class="byline"[^>]*><bdi[^>]*>≒JOY<\/bdi>/)
      .equal(JSON.parse(bytesAt(out, file)).song.artist, 'nearly-equal-joy');
  })
  .from('the home page escapes the production note on its own cheer entry', firstEdition, withNote => {
    withNote.credits.note = '合成<甲> & 乙';
    const home = read(twoEditions(withNote), 'index.html'),
      entries = entryRows(home);
    assert.equal(entries.length, 2);
    const escaped = '合成&lt;甲&gt; &amp; 乙',
      owner = entries.find(entry => entry.includes('<bdi translate="no">甲</bdi>'));
    assert.ok(owner?.includes(escaped), 'the escaped note belongs to its submitting author');
    expectAll.equal(home.split(escaped).length - 1, 1).ok(!home.includes(withNote.credits.note));
  })
  .from(
    'a card with videos names their sites and plays one, with no address or request of a video site in the page',
    firstEdition,
    withVideos => {
      withVideos.videos = [
        { platform: 'bilibili', id: 'BV1Fa4y1z7Qx', page: 2, start: -1 },
        cue.youtube('Synth0Video', 2, 'mv'),
      ];
      const out = twoEditions(withVideos),
        home = read(out, 'index.html'),
        tiles = entryRows(home);
      assert.equal(tiles.length, 2);
      const link = '/editor/?cheer=' + encodeURIComponent(href('cheers/合成组合/合成曲目/a.cheer.json'));
      const videoLinks = [...tiles[0].matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].filter(([, attributes]) =>
        /\bdata-video=/.test(attributes)
      );
      assert.deepEqual(
        videoLinks.map(([, attributes]) => ({
          video: Number(attributes.match(/\bdata-video="(\d+)"/)[1]),
          href: attributes.match(/\bhref="([^"]+)"/)[1],
          hidden: /\shidden\b/.test(attributes),
        })),
        [
          { video: 0, href: link, hidden: false }, // Cover action.
          { video: 0, href: link, hidden: true }, // Available in the alternatives when the cover changes.
          { video: 1, href: link, hidden: false },
        ],
        'Play the first video and keep the others available'
      );
      const disclosure = tiles[0].match(/<details\b[^>]*>([\s\S]*?)<\/details>/)[0];
      const videoIndices = markup =>
        [...markup.matchAll(/<a\b[^>]*\bdata-video="(\d+)"/g)].map(match => Number(match[1]));
      assert.deepEqual(
        videoIndices(tiles[0].replace(disclosure, '')),
        [0],
        'Keep every alternative when viewing history changes the cover'
      );
      assert.deepEqual(videoIndices(disclosure), [0, 1]);
      expectAll
        .match(videoLinks[0][1], /aria-label="合成曲目, play Bilibili P2"/)
        .match(videoLinks[0][2], /\bdata-chip[^>]*>Bilibili P2</);
      assert.equal(videoLinks.find(([, attributes]) => attributes.includes('data-video="1"'))[2], 'YouTube · MV');
      assert.doesNotMatch(
        tiles[0],
        /provided by the submitter|haven't been checked/,
        'Keep unsupported disclaimers off the video card'
      );
      const data = JSON.parse(tiles[0].match(/data-videos="([^"]*)"/)[1].replace(/&quot;/g, '"')); // Only format fields reach the script.
      assert.deepEqual(data, [
        { platform: 'bilibili', id: 'BV1Fa4y1z7Qx', page: 2, start: -1 },
        { platform: 'youtube', id: 'Synth0Video', start: 2, kind: 'mv' },
      ]);
      assert.ok(tiles[1].includes('No video'), 'Show a plain link when a file has no playable video');
      assert.doesNotMatch(tiles[1], /data-video|data-videos/);
      // Listing metadata must not load a player. Only the selected cover may fetch an image.
      for (const text of ['youtube.com/watch', 'youtube.com/embed', 'player.bilibili.com', '<iframe'])
        assert.ok(!home.includes(text), text);
      expectAll
        .doesNotMatch(home, /id="covers"|covers-dialog/)
        .match(home, /href="https:\/\/www\.youtube\.com\/t\/terms"/);
      assert.deepEqual(
        jsonAt(out, 'index.json').cheers.map(entry => entry.videoPlatforms ?? null),
        [['bilibili', 'youtube'], null]
      );
    }
  )
  .from('without a video in the library there is no covers switch, and no link plays a video', songSiteCases, out =>
    assert.doesNotMatch(read(out, 'index.html'), /id="covers"|covers-dialog|data-video/)
  );
suite
  .from(
    'the home page policy lets in cover images from YouTube’s image host and nothing else of another site',
    builtFile('_headers'),
    headers => {
      const browse = require('../lib/browse');
      const policies = headerPolicies(headers).map(([route, value]) => [route, directives(value)]),
        byRoute = Object.fromEntries(policies);
      checkEach(
        ['/', '/index.html'],
        route => byRoute[route],
        (csp, route) => {
          assert.ok(csp, route);
          // Exactly the site's own policy, with one more image source: the host lib/browse.js builds covers on.
          expectAll
            .deepEqual(csp['img-src'], ["'self'", ...browse.COVER_ORIGINS], route)
            .deepEqual(browse.COVER_ORIGINS, ['https://i.ytimg.com']);
          const rest = { ...csp };
          delete rest['img-src'];
          const site = { ...byRoute['/*'] };
          delete site['img-src'];
          expectAll
            .deepEqual(rest, site, route)
            .equal(csp['connect-src'], undefined, route)
            .equal(csp['frame-src'], undefined, route);
        }
      );
      assert.match(
        headers,
        /\n\/\n {2}! Content-Security-Policy\n {2}Content-Security-Policy: /,
        'Replace the shared policy on both home routes'
      );
      assert.match(headers, /\n\/index\.html\n {2}! Content-Security-Policy\n {2}Content-Security-Policy: /);
      const editorRoute = route => /^\/(?:(?:ja|en|ko)\/)?editor\/(?:index\.html)?$/.test(route); // Only the editor redraws the home cover.
      for (const [route, csp] of policies)
        if (route !== '/' && route !== '/index.html')
          assert.deepEqual(
            csp['img-src'] ?? ["'self'"],
            editorRoute(route) ? ["'self'", ...browse.COVER_ORIGINS] : ["'self'"],
            route
          );
    }
  )
  .from('pages load only this site’s own script and style, with no inline code', songSiteCases, out => {
    checkEach(
      ['index.html', 'mix/index.html', '404.html'],
      page => textAt(out, page),
      (html, page) => {
        const [locale, words, formatter, ...scripts] = html.match(/<script[^>]*>/g) || []; // Blocking locale.js, then translations, then page scripts.
        assert.match(locale, /^<script src="\/locale\.js\?v=[0-9a-f]{10}" data-pack-[^>]+>$/, page);
        assert.match(
          words,
          /^<script defer src="\/locale-ready\.js\?v=[0-9a-f]{10}" data-fallback="\/i18n\/site\.en\.js\?v=[0-9a-f]{10}">$/,
          page
        );
        assert.match(formatter, /^<script src="\/i18n-lib\.js\?v=[0-9a-f]{10}" defer>$/, page);
        expectAll
          .equal(scripts.length, page === 'index.html' ? 3 : 1, page)
          .match(scripts[0], /^<script src="\/app\.js\?v=[0-9a-f]{10}" defer>$/, page);
        if (page === 'index.html') assert.match(scripts[1], /^<script src="\/share\.js\?v=[0-9a-f]{10}" defer>$/); // Cards also use /share.js.
        if (page === 'index.html')
          assert.match(scripts[2], /^<script type="module" src="\/browse\.js\?v=[0-9a-f]{10}">$/);
        assert.doesNotMatch(html, /<style|\sstyle=|\son[a-z]+=/i, page);
        assert.doesNotMatch(
          html,
          /(src|href)="\/\/|<link(?![^>]*\brel="(?:canonical|alternate)")[^>]+href="https?:/,
          page
        ); // Metadata loads nothing.
      }
    );
    const headers = textAt(out, '_headers');
    expectAll
      .match(headers, /script-src 'self'; style-src 'self'/)
      .match(headers, /\/index\.json\n {2}Access-Control-Allow-Origin: \*/);
  })
  .from('the MIX page lists every built-in entry with its sources', emptySiteCases, out => {
    const library = JSON.parse(repoText('spec', 'mix-library.json')),
      page = read(out, 'mix/index.html');
    for (const entry of library.entries) assert.match(page, new RegExp(`id="mix-${entry.id}"`));
    assert.equal((page.match(/<article /g) || []).length, library.entries.length);
  })
  .from('it never replaces a folder it did not create', emptyRepo, root => {
    const out = path.join(root, 'precious');
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, 'keep.txt'), 'mine');
    assert.throws(() => buildSite(root, out), /不会覆盖/);
    assert.equal(textAt(out, 'keep.txt'), 'mine');
    const site = path.join(root, '_site');
    buildSite(root, site);
    buildSite(root, site);
    assert.ok(existsAt(site, 'index.html'));
  })
  .test('escaping covers the five HTML-significant characters', () => {
    assert.equal(escapeHTML(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    assert.equal(href('cheers/甲 乙/曲#1/a.cheer.json'), '/cheers/%E7%94%B2%20%E4%B9%99/%E6%9B%B2%231/a.cheer.json');
  })
  .test('song lengths read as m:ss', () => {
    expectAll.equal(clock(241), '4:01').equal(clock(59.6), '1:00').equal(clock(180), '3:00');
  })
  .from(
    'each chart remains searchable and editions in one song folder link to the same song',
    () =>
      builtSite({
        'cheers/BiSH/合成曲目/a.cheer.json': chart(cue.song(180, '合成曲目', 'BiSH'), '甲'),
        'cheers/BiSH/合成曲目/b.cheer.json': chart(cue.song(181, '合成曲目 ', 'BISH'), '乙'),
      }),
    ({ out }) => {
      const home = read(out, 'index.html');
      assert.equal(entryRows(home).length, 2);
      const songs = [...home.matchAll(/<h3><a href="(\/songs\/[^"]+)"/g)].map(link => link[1]);
      expectAll.equal(songs.length, 2).equal(songs[0], songs[1]);
      const downloads = Array.from(home.matchAll(/href="([^"]+)" download/g), ([, url]) => decodeURIComponent(url));
      assert.deepEqual(downloads, ['/cheers/BiSH/合成曲目/a.cheer.json', '/cheers/BiSH/合成曲目/b.cheer.json']);
    }
  )
  .from(
    'the home footer keeps help, publication and data links available without the old manual',
    emptySiteCases,
    out => {
      const home = textAt(out, 'index.html'),
        footer = home.split('<footer class="site">')[1];
      expectAll.match(home, /<h1[^>]* id="browse">/).doesNotMatch(home, /class="stats"|id="use"/);
      for (const url of [
        '/editor/mix/?type=proposal',
        '/editor/mix/?type=artist',
        '/privacy/',
        '/takedown/',
        '/index.json',
        '/spec/cheer.schema.json',
        '/spec/mix-library.json',
        '/mix/artists.json',
      ]) {
        assert.ok(footer.includes(`href="${url}"`), url);
        assert.ok(existsAt(out, url.split('?')[0]), url);
      }
      assert.equal((footer.match(/<details\b/g) || []).length, 1);
      assert.match(
        footer,
        /<details class="home-help"><summary>[^]*?<span translate="no">CheerBook<\/span>[^]*?About and help[^]*?<\/summary>/
      );
      expectAll.doesNotMatch(footer, /<h2\b|<details[^>]* open/).match(footer, /CC BY 4.0/);
      assert.match(footer, /href="https:\/\/github.com\/alexpsz\/cheerbook\/blob\/main\/spec\/README.md"/);
      assert.doesNotMatch(textAt(out, 'privacy/index.html'), /class="home-help"/);
    }
  )
  .from(
    'bidirectional controls are removed from contributors’ text and each piece is isolated',
    () => String.fromCodePoint(0x202e),
    override => {
      const { out } = builtSite({
        'cheers/合成组合/合成曲目/a.cheer.json': chart(cue.song(180, '合成曲目', '合成组合'), 'abc' + override + 'def'),
      });
      const home = read(out, 'index.html');
      assert.ok(!home.includes(override));
      assert.match(home, /<bdi translate="no">abcdef<\/bdi>/);
    }
  )
  .from(
    'the search box is hidden until the script shows it, and the 404 page marks no link as current',
    songSiteCases,
    out => {
      assert.match(read(out, 'index.html'), /<div\b[^>]*\shidden\b[^>]*>\s*<label\b[^>]*for="filter"/);
      expectAll
        .doesNotMatch(read(out, '404.html'), /aria-current/)
        .match(read(out, 'mix/index.html'), /<a href="\/mix\/" aria-current="page">/);
    }
  )
  .from('a symbolic link anywhere among the copied files stops the build', emptyRepo, root => {
    const outside = path.join(root, 'outside.json');
    fs.writeFileSync(outside, '{"secret": true}');
    fs.rmSync(path.join(root, 'spec', 'cheer.schema.json'));
    fs.symlinkSync(outside, path.join(root, 'spec', 'cheer.schema.json'));
    assert.throws(() => buildSite(root, path.join(root, '_site')), /spec\/cheer\.schema\.json 不是普通文件/);
    const second = makeRepo({});
    fs.renameSync(path.join(second, 'site'), path.join(second, 'real-site'));
    fs.symlinkSync(path.join(second, 'real-site'), path.join(second, 'site'));
    assert.throws(() => buildSite(second, path.join(second, '_site')), /site 不是普通文件夹/);
  })
  .from(
    'a library with problems lists them in the build error',
    () => makeRepo({ 'cheers/loose.cheer.json': firstEdition() }),
    root => {
      assert.throws(() => buildSite(root, path.join(root, '_site')), /网站没有生成：\ncheers\/loose\.cheer\.json：/);
    }
  )
  .from('the editor page loads only its own module script and stylesheet, under its own CSP', emptySiteCases, out => {
    const page = textAt(out, 'editor', 'index.html'),
      [locale, cover, words, ...scripts] = page.match(/<script[^>]*>/g);
    assert.match(
      locale,
      /^<script src="\/locale\.js\?v=[0-9a-f]{10}" data-pack-[^>]+>$/,
      'Load locale.js before the dictionary and module'
    );
    assert.match(cover, /^<script src="\/editor\/cover-sync\.js\?v=[0-9a-f]{10}">$/);
    assert.match(
      words,
      /^<script defer src="\/locale-ready\.js\?v=[0-9a-f]{10}" data-fallback="\/i18n\/editor\.en\.js\?v=[0-9a-f]{10}">$/
    );
    expectAll
      .equal(scripts.length, 1)
      .match(scripts[0], /^<script type="module" src="\/editor\/app\.js\?v=[0-9a-f]{10}">$/);
    expectAll
      .match(page, /<link rel="stylesheet" href="\/editor\/editor\.css\?v=[0-9a-f]{10}">/)
      .doesNotMatch(page, /<style|\sstyle=|\son[a-z]+=/i);
    for (const file of ['app.js', 'dom.js', 'submission.js', 'analysis-worker.js', 'editor.css', 'lib.js'])
      assert.ok(existsAt(out, 'editor', file), file);
    assert.ok(!existsAt(out, 'editor', 'page.html'));
    const headers = textAt(out, '_headers');
    assert.match(
      headers,
      /\n\/editor\/\n {2}! Content-Security-Policy\n {2}Content-Security-Policy: [^\n]*media-src blob:; worker-src 'self'; connect-src 'self' https:\/\/lrclib\.net;/
    );
  })
  .from(
    'the browser bundle holds every pure lib module and none that touch the file system',
    builtFile('editor', 'lib.js'),
    async bundle => {
      assert.doesNotMatch(bundle, /require\(['"]node:|require\(['"]fs['"]\)/);
      const names = scriptsAt(ROOT, 'lib')
        .filter(file => !['library.js', 'contributors.js'].includes(file))
        .map(file => file.slice(0, -3));
      for (const name of names)
        assert.match(
          bundle,
          new RegExp(
            `^${JSON.stringify(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: function \\(module, exports, require\\) \\{$`,
            'm'
          ),
          name
        );
      const lib = (await import('data:text/javascript;base64,' + Buffer.from(bundle).toString('base64'))).default;
      expectAll.equal(typeof lib.cheer.parse, 'function').equal(lib.paths.folderName('A/B'), 'A_B');
      assert.match(lib.messages.issueMessage({ code: 'songTitle', path: 'song.title' }), /缺少歌名/);
    }
  )
  .from('a lib module that requires something outside the bundle stops the build', emptyRepo, root => {
    fs.writeFileSync(path.join(root, 'lib', 'leaky.js'), "'use strict';\nmodule.exports = require('node:fs');\n");
    assert.throws(() => buildSite(root, path.join(root, '_site')), /lib\/leaky\.js 引用了包外的模块/);
  })
  .rows(
    'a lib module that requires a file in a subfolder stops the build (catalogs stay outside the bundle)',
    () => ['./i18n/ja.json', './i18n/ja', './sub\\file'],
    request => {
      const root = makeRepo({});
      fs.writeFileSync(
        path.join(root, 'lib', 'nested.js'),
        `'use strict';\nmodule.exports = require(${JSON.stringify(request)});\n`
      );
      assert.throws(() => buildSite(root, path.join(root, '_site')), /lib\/nested\.js 引用了子目录里的文件/, request);
    }
  );
suite
  .from(
    'only the chart editor may load a video player, from exactly the hosts the link reader names',
    builtFile('_headers'),
    headers => {
      const policy = route => {
        const found = new RegExp(
          `\\n${route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n(?: {2}[^\\n]*\\n)*? {2}Content-Security-Policy: ([^\\n]*)\\n`
        ).exec('\n' + headers);
        assert.ok(found, route);
        return directives(found[1]);
      };
      const video = require('../lib/video.js');
      for (const route of ['/editor/', '/editor/index.html']) {
        const csp = policy(route);
        assert.deepEqual(
          csp['script-src'],
          ["'self'", 'https://challenges.cloudflare.com', 'https://www.youtube.com'],
          route
        );
        assert.deepEqual(
          csp['frame-src'],
          [
            'https://challenges.cloudflare.com',
            'https://www.youtube.com',
            'https://player.bilibili.com',
            'https://www.bilibili.com',
            'https://embed.nicovideo.jp',
          ],
          route
        );
        const allowed = new Set([
          ...video.YOUTUBE_FRAME_ORIGINS,
          ...video.BILIBILI_FRAME_ORIGINS,
          video.NICONICO_FRAME_ORIGIN,
        ]); // Only lib/video.js hosts.
        for (const origin of csp['frame-src'].slice(1)) assert.ok(allowed.has(origin), origin);
        expectAll
          .deepEqual(csp['default-src'], ["'none'"])
          .deepEqual(csp['connect-src'], ["'self'", 'https://lrclib.net']);
        assert.deepEqual(csp['frame-ancestors'], ["'none'"]);
      }
      const rest = headers
        .split('\n')
        .filter(line => line.includes('Content-Security-Policy:') && /youtube|bilibili|nicovideo/.test(line));
      assert.equal(rest.length, 2, 'Account for both remaining page policies');
      expectAll
        .doesNotMatch(policy('/*')['script-src'].join(' '), /https:/)
        .equal(policy('/*')['frame-src'], undefined);
    }
  )
  .from(
    'the editor HTML defers platform requests until the chart and video have been selected',
    emptySiteCases,
    out => {
      const page = textAt(out, 'editor', 'index.html');
      assert.doesNotMatch(page, /<iframe|<script[^>]+src="https?:|rel="preconnect"|rel="dns-prefetch"|rel="preload"/i);
      assert.doesNotMatch(page, /youtube\.com\/(?:embed|iframe_api)|player\.bilibili\.com/);
      assert.match(
        textAt(out, 'editor', 'youtube.js'),
        /const API_SRC = 'https:\/\/www\.youtube\.com\/iframe_api';/,
        'Load YouTube on demand only'
      );
      [...builtEditorAppFiles(out), 'timesource.js', 'dom.js', 'submission.js'].forEach(file =>
        assert.doesNotMatch(
          textAt(out, 'editor', file),
          /https:\/\/(?:www\.)?youtube\.com\/(?:embed|iframe_api)|https:\/\/player\.bilibili\.com/,
          file
        )
      );
    }
  )
  .from(
    'a click on a card reaches the editor only through this tab’s session storage, read once, never through the address',
    emptySiteCases,
    out => {
      const browse = flat(textAt(out, 'browse.js')),
        app = builtEditorApp(out);
      assert.match(browse, /sessionStorage\.setItem\(B\.PLAY_KEY, /, 'Keep playback intent in session storage');
      assert.match(
        browse,
        /document\.addEventListener\('click', event => \{ dropIntent\(\);/,
        'Clear the previous video before any other click'
      ); // First in the handler.
      assert.doesNotMatch(
        browse,
        /localStorage\.setItem\(B\.PLAY_KEY|location\.(?:href|assign|replace)|searchParams\.set|history\.(?:push|replace)State/
      );
      const read = app.indexOf('sessionStorage.getItem(lib.browse.PLAY_KEY)'),
        removed = app.indexOf('sessionStorage.removeItem(lib.browse.PLAY_KEY)');
      assert.ok(
        read > 0 && removed > read && removed < app.indexOf('async function start()'),
        'Remove the pending intent before editor startup'
      );
      expectAll
        .match(app, /lib\.browse\.acceptIntent\(playIntent, wanted, fileVideos\(\), arrivedAt\)/)
        .equal((app.match(/browse\.PLAY_KEY/g) || []).length, 2);
    }
  )
  .from(
    'the privacy page says which services are reached and links the terms YouTube asks for',
    emptySiteCases,
    out => {
      const page = textAt(out, 'privacy', 'index.html');
      expectAll.match(page, /YouTube API Services/).match(page, /href="https:\/\/www\.youtube\.com\/t\/terms"/);
      assert.match(page, /href="https:\/\/policies\.google\.com\/privacy"/);
      for (const name of ['LRCLIB', 'Cloudflare', 'Turnstile', 'Bilibili']) assert.ok(page.includes(name), name);
      assert.deepEqual(
        [...page.matchAll(/<script[^>]* src="([^"?]+)/g)].map(match => match[1]),
        ['/locale.js', '/locale-ready.js']
      ); // Locale alone.
      assert.match(
        read(out, 'index.html'),
        /<a href="\/privacy\/">Privacy<\/a>/,
        'Expose privacy information on every page and at video load'
      );
      const editor = textAt(out, 'editor', 'index.html');
      expectAll
        .match(editor, /id="more-menu"[^]*?href="\/privacy\/"/)
        .doesNotMatch(editor, /youtube\.com\/t\/terms|policies\.google\.com/);
      expectAll.match(page, /automatically connects/).match(page, /niconico/);
    }
  )
  .from(
    '隐私说明写明本地音频例外及其他服务的连接时机',
    () => ({
      'zh-Hans': [/本地音频/, /查找歌词/, /人机验证/],
      en: [/local audio/i, /lyric search/i, /verification/i],
      ja: [/音声/, /歌詞検索/, /認証/],
      ko: [/오디오/, /가사 검색/, /인증/],
    }),
    terms => {
      for (const [locale, patterns] of Object.entries(terms)) {
        const entry = catalogMessages(locale, 'site')['site.privacy.intro'];
        for (const pattern of patterns) assert.match(entry.text || entry, pattern, locale);
      }
    }
  )
  .from('隐私页合并托管与验证，公开内容链接到现有投稿说明', emptySiteCases, out => {
    const page = textAt(out, 'privacy/index.html'),
      services = page.split('<section aria-labelledby="privacy-third">')[1].split('</section>')[0];
    expectAll.equal((services.match(/Cloudflare/g) || []).length, 1).match(services, /Cloudflare[^]*Turnstile/);
    expectAll.match(services, /Bilibili’s embedded player/).match(services, /niconico’s embedded player/);
    expectAll
      .match(services, /YouTube’s image servers/)
      .match(services, /CheerBook does not send cheer content to video sites\.<\/p>$/);
    const [route, id] = page.match(/aria-labelledby="privacy-public"[^]*?<a href="([^"]+)"/)[1].split('#');
    assert.equal(route, '/guide/');
    const guide = textAt(out, route, 'index.html');
    assert.ok(id && guide.includes('id="' + id + '"'));
    const section = name => guide.split(`<section aria-labelledby="${name}">`)[1]?.split('</section>')[0] || '';
    assert.equal(id, 'guide-public', 'Link every submission term from the single agreement');
    expectAll
      .match(section('guide-public'), /GitHub[^]*<a href="\/takedown\/"/)
      .equal((section('guide-public').match(/<p>/g) || []).length, 2);
    assert.match(section('guide-review'), /LRCLIB/);
  })
  .from(
    'README 说明打开带视频的应援会直接连接视频网站',
    () => repoText('README.md'),
    readme => {
      expectAll
        .match(readme, /打开带视频的应援.{0,24}直接连接/)
        .doesNotMatch(readme, /点“加载视频”之后才连接视频网站|不贴链接就不会连接它们|别人点“加载视频”/);
    }
  )
  .from(
    'every page and script asks for the scripts and styles of its own build, by one version',
    () => builtSite(),
    ({ root, out }) => {
      const texts = [
        'index.html',
        'mix/index.html',
        '404.html',
        'privacy/index.html',
        'editor/index.html',
        'editor/mix/index.html',
        'submit/index.html',
        ...scriptsAt(out, 'editor').map(file => 'editor/' + file),
        'submit/embed.js',
        'browse.js',
      ].map(file => [file, textAt(out, file)]);
      const versions = new Set();
      let named = 0;
      const dedicated = {
        'index.html': '/home.css',
        'mix/index.html': '/mix-library.css',
        '404.html': '/information.css',
        'privacy/index.html': '/information.css',
        'editor/index.html': '/editor/editor.css',
        'editor/mix/index.html': '/editor/mix.css',
        'submit/index.html': '/submit/embed.css',
      };
      for (const [file, text] of texts) {
        if (file.endsWith('.html')) {
          const sheets = pageLinks(text, 'https://example.com/' + file)
            .filter(link => link.rel.includes('stylesheet'))
            .map(link => link.url);
          assert.deepEqual(
            sheets.map(sheet => sheet.pathname),
            ['/tokens.css', '/components.css', dedicated[file]],
            file
          );
          for (const sheet of sheets) {
            assert.ok(existsAt(out, sheet.pathname), sheet.pathname);
            versions.add(sheet.search);
            expectAll
              .equal(sheet.origin, 'https://example.com', file)
              .match(sheet.searchParams.get('v') || '', /^[0-9a-f]{10}$/, file);
          }
        }
        // The generated scripts can refer to other versioned resources as well.
        for (const [, address, version] of text.matchAll(
          /["'](\/(?:(?:editor|submit)\/[A-Za-z0-9._-]+|tokens|components|home|information|mix-library|app|browse|browse-lib|i18n-lib)\.(?:js|css))(\?v=[0-9a-f]{10})?["']/g
        )) {
          assert.ok(version, `${file} names ${address} without a version`);
          versions.add(version);
          named++;
          assert.ok(existsAt(out, address), address);
        }
      }
      assert.ok(named >= 12, String(named));
      assert.equal(versions.size, 1);
      const app = builtEditorApp(out),
        [version] = versions; // Version both module imports and the analysis worker.
      for (const name of ['lib', 'dom', 'submission', 'timesource', 'youtube'])
        assert.ok(app.includes(`from '/editor/${name}.js${version}'`), name);
      assert.ok(app.includes(`new Worker('/editor/analysis-worker.js${version}'`));
      const again = path.join(root, '_again'); // A change to any of them is a new version; the same sources always give the same one.
      buildSite(root, again, {
        onVersion() {
          fs.appendFileSync(path.join(root, 'site/editor/dom.js'), '\n// changed\n');
        },
      });
      assert.ok(
        bytesAt(out, 'editor/dom.js').equals(bytesAt(again, 'editor/dom.js')),
        'a published script contains the bytes used for its version, even when the source is edited during the build'
      );
      assert.ok(textAt(again, 'editor', 'index.html').includes(version));
      const changed = path.join(root, '_changed');
      buildSite(root, changed);
      assert.ok(!textAt(changed, 'editor', 'index.html').includes(version));
      const readVersions = () =>
        texts
          .filter(([file]) => file.endsWith('.html'))
          .flatMap(([file]) =>
            // Include home-only styles in version checks.
            pageLinks(textAt(changed, file), 'https://example.com/' + file)
              .filter(link => link.rel.includes('stylesheet'))
              .map(link => link.url.searchParams.get('v'))
          );
      for (const stylesheet of [
        'tokens.css',
        'components.css',
        'home.css',
        'information.css',
        'mix-library.css',
        'editor/mix.css',
        'submit/embed.css',
      ]) {
        const previousVersions = new Set(readVersions());
        fs.appendFileSync(path.join(root, 'site', stylesheet), '\n/* changed */\n');
        buildSite(root, changed);
        const updatedVersions = new Set(readVersions());
        assert.equal(updatedVersions.size, 1, stylesheet);
        for (const hash of updatedVersions) assert.ok(hash && !previousVersions.has(hash), stylesheet);
      }
    }
  );
