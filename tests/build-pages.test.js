'use strict';
// Song and author pages (tools/build-pages.js): their addresses, what they list, and how they join the
// site (canonical, sitemap, _headers, social cards). Synthetic libraries only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const P = require('../tools/build-pages');
const T = require('../tools/i18n');
const { buildSite, headersFor, SITE_ORIGIN } = require('../tools/build-site');

const ROOT = path.join(__dirname, '..');

function makeRepo(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-pages-'));
  for (const dir of ['spec', 'site', 'lib', 'i18n']) fs.cpSync(path.join(ROOT, dir), path.join(root, dir), { recursive: true });
  fs.mkdirSync(path.join(root, 'cheers'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), JSON.stringify(content, null, 2) + '\n');
  }
  return root;
}
function chart(song, authors, extra = {}) {
  return {
    format: 'liveglow-cheer', version: 1, song,
    events: [{ start: 1, end: 2, kind: 'note', text: '举灯' }, { start: 3, end: 4, kind: 'note', text: '举灯' }],
    credits: { authors, permission: 'original', ...extra },
  };
}
const read = (out, file) => fs.readFileSync(path.join(out, file), 'utf8');

test('a slug keeps the name readable and safe as one path segment', () => {
  assert.deepEqual(P.slugPart('笑って フラジール'), { slug: '笑って-フラジール', alone: true });
  assert.deepEqual(P.slugPart('  A / B  #1 & 100%  '), { slug: 'A-B-1-100', alone: true });
  assert.deepEqual(P.slugPart('..hidden.'), { slug: 'hidden', alone: true });
  assert.deepEqual(P.slugPart('a​b‮c\u0007d'), { slug: 'abcd', alone: true });
  assert.deepEqual(P.slugPart('Ｃａｆé'.normalize('NFD')), { slug: 'Ｃａｆé', alone: true });
  // Empty, reserved or cut: needs its hash to stand alone.
  assert.equal(P.slugPart('///').alone, false);
  assert.equal(P.slugPart('con').alone, false);
  const long = P.slugPart('🎤'.repeat(64));
  assert.equal(long.alone, false);
  assert.ok(Buffer.byteLength(long.slug) <= P.SLUG_BYTES);
  assert.equal(long.slug, '🎤'.repeat(P.SLUG_BYTES / 4));
});

test('names that would share an address each get their own hash, whatever the order', () => {
  const items = [{ key: 'Alex', parts: ['Alex'] }, { key: 'alex', parts: ['alex'] }, { key: 'a b', parts: ['a b'] }, { key: 'a-b', parts: ['a-b'] }, { key: 'solo', parts: ['solo'] }];
  const one = P.assignSlugs(items), two = P.assignSlugs([...items].reverse());
  for (const { key } of items) assert.deepEqual(one.get(key), two.get(key), key);
  assert.deepEqual(one.get('solo'), ['solo']);
  assert.match(one.get('Alex')[0], /^Alex-[0-9a-f]{8}$/);
  assert.match(one.get('alex')[0], /^alex-[0-9a-f]{8}$/);
  assert.notEqual(one.get('Alex')[0].toLowerCase(), one.get('alex')[0].toLowerCase());
  assert.match(one.get('a b')[0], /^a-b-[0-9a-f]{8}$/);
  assert.equal(P.assignSlugs([{ key: '///', parts: ['///'] }]).get('///')[0].length, 8);
  // Two-part addresses: only the whole address has to be unique; the song part carries the hash.
  const songs = P.assignSlugs([{ key: 'x/a b', parts: ['X', 'a b'] }, { key: 'x/a-b', parts: ['X', 'a-b'] }]);
  assert.equal(songs.get('x/a b')[0], 'X');
  assert.notEqual(songs.get('x/a b')[1], songs.get('x/a-b')[1]);
});

test('songs group by folder regardless of case, authors by exact name, and links are collected once', () => {
  const entry = (file, title = 'Song') => ({ path: file, song: { title, artist: 'Group', duration: 60 }, authors: [], events: 1, permission: 'original', license: 'CC-BY-4.0' });
  const a = entry('cheers/Group/Song/a.cheer.json'), b = entry('cheers/group/song/b.cheer.json'), c = entry('cheers/Group/Other/a.cheer.json', 'Other');
  const files = new Map([
    [a.path, { credits: { authors: [{ name: 'Aki', url: 'https://example.com/aki' }] } }],
    [b.path, { credits: { authors: [{ name: 'Aki', url: 'https://example.com/aki' }, { name: 'aki' }] } }],
    [c.path, { credits: { authors: [{ name: 'Aki', url: 'https://example.com/aki2' }] } }],
  ]);
  const library = P.catalog([c, b, a], files);
  assert.deepEqual(library.songs.map(song => [song.pathname, song.entries.map(e => e.path)]), [
    ['/songs/Group/Other/', [c.path]],
    ['/songs/Group/Song/', [a.path, b.path]],
  ]);
  const aki = library.authors.find(author => author.name === 'Aki');
  // No link is given by every file, so none is the page's own; each stays with its file.
  assert.deepEqual(aki.urls, []);
  assert.deepEqual([...aki.links], [[c.path, ['https://example.com/aki2']], [a.path, ['https://example.com/aki']], [b.path, ['https://example.com/aki']]]);
  assert.equal(aki.entries.length, 3);
  // "Aki" and "aki" are two names, so two pages, whose addresses differ even on a case-insensitive disk.
  assert.equal(library.authors.length, 2);
  assert.match(aki.pathname, /^\/authors\/Aki-[0-9a-f]{8}\/$/);
  assert.deepEqual(P.pagePaths(library), [...library.songs, ...library.authors].map(page => page.pathname));
});

test('the site gets a page per song and per author, linked both ways and into the editor', () => {
  const root = makeRepo({
    'cheers/合成组合/笑って フラジール/甲.cheer.json': chart({ title: '笑って フラジール', artist: '合成组合', duration: 200, album: '合成专辑' },
      [{ name: '甲', url: 'https://example.com/a' }, { name: '<b>乙</b>' }], { note: '合成说明 <i>' }),
    'cheers/合成组合/笑って フラジール/乙.cheer.json': chart({ title: '笑って フラジール', artist: '合成组合', duration: 201 }, [{ name: '<b>乙</b>', url: 'https://example.com/b?x=1&y=2' }]),
    'cheers/합성/노래/甲.cheer.json': chart({ title: '노래', artist: '합성', duration: 90 }, [{ name: '甲', url: 'https://example.com/a' }]),
  });
  const out = path.join(root, '_site');
  buildSite(root, out);
  const songFile = 'songs/合成组合/笑って-フラジール/index.html';
  const song = read(out, songFile);
  const songPath = '/songs/' + encodeURIComponent('合成组合') + '/' + encodeURIComponent('笑って-フラジール') + '/';
  assert.match(song, new RegExp(`<link rel="canonical" href="${SITE_ORIGIN}${songPath}">`));
  assert.match(song, /<html lang="zh-Hans">/);
  assert.match(song, /<h1><bdi translate="no" lang="ja">笑って フラジール<\/bdi><\/h1>/);
  assert.match(song, /<h2 id="versions">2 份应援<\/h2>/);
  assert.equal((song.match(/class="group-row version"/g) || []).length, 2);
  assert.match(song, /&lt;b&gt;乙&lt;\/b&gt;/);
  assert.doesNotMatch(song, /<b>乙/);
  assert.match(song, /<dd data-user-content><bdi>合成说明 &lt;i&gt;<\/bdi><\/dd>/);
  assert.match(song, /<dt>专辑<\/dt><dd><bdi translate="no">合成专辑<\/bdi><\/dd>/);
  assert.match(song, /<a class="button primary" href="\/editor\/\?cheer=%2Fcheers%2F[^"]+">在网页上观看<\/a>/);
  assert.match(song, /<span class="fact">2 处标记<\/span>/);
  // Pages hold no inline script or style (CSP) and load only their stylesheet and /locale.js.
  assert.doesNotMatch(song, /<script(?![^>]*\bsrc=)/);
  assert.doesNotMatch(song, /<style|\sstyle=/);
  assert.deepEqual(song.match(/<script[^>]*>/g), [`<script src="/locale.js?v=${song.match(/locale\.js\?v=([0-9a-f]{10})/)[1]}" data-locale="zh-Hans" data-locales="zh-Hans">`]);
  assert.match(song, /<link rel="stylesheet" href="\/works\.css\?v=[0-9a-f]{10}">/);
  // Social card: this language's picture, the page's own address and words.
  assert.match(song, new RegExp(`<meta property="og:image" content="${SITE_ORIGIN}/og/zh-Hans\\.png">`));
  assert.match(song, new RegExp(`<meta property="og:url" content="${SITE_ORIGIN}${songPath}">`));
  assert.match(song, /<meta property="og:title" content="笑って フラジール（合成组合）的应援 · CheerBook 应援本">/);
  assert.match(song, /<meta name="twitter:card" content="summary_large_image">/);

  const authors = fs.readdirSync(path.join(out, 'authors')).sort();
  assert.deepEqual(authors, ['b-乙-b', '甲']);
  const jia = read(out, 'authors/甲/index.html');
  assert.match(jia, /<h2 id="works">2 份作品<\/h2>/);
  assert.match(jia, /<a href="https:\/\/example\.com\/a" rel="noreferrer ugc" translate="no">example\.com\/a<\/a>/);
  assert.equal((jia.match(/example\.com\/a"/g) || []).length, 1);
  assert.match(jia, /<h3><a href="\/songs\/[^"]+\/"><bdi translate="no" lang="ko">노래<\/bdi><\/a><\/h3>/);
  assert.match(jia, /<dt>合作<\/dt><dd><a href="\/authors\/b-%E4%B9%99-b\/">/);
  const yi = read(out, 'authors/b-乙-b/index.html');
  // Only one of 乙's two files gives this link: shown with that work, not under the name.
  assert.match(yi, /<dt>这份文件写的链接<\/dt><dd><a href="https:\/\/example\.com\/b\?x=1&amp;y=2" rel="noreferrer ugc" translate="no">/);
  assert.doesNotMatch(yi, /<ul class="links">/);
  assert.match(jia, /<ul class="links"><li><a href="https:\/\/example\.com\/a"/);
  assert.match(yi, /<h1><bdi translate="no">&lt;b&gt;乙&lt;\/b&gt;<\/bdi><\/h1>/);

  // Every link on the new pages leads to a page or file the build wrote.
  for (const file of [songFile, 'authors/甲/index.html', 'authors/b-乙-b/index.html']) {
    for (const [, raw] of read(out, file).matchAll(/\shref="([^"]*)"/g)) {
      const link = raw.replace(/&amp;/g, '&');
      if (!link.startsWith('/') || link.startsWith('//')) continue;
      const target = decodeURIComponent(link.split(/[?#]/)[0]);
      assert.ok(fs.existsSync(path.join(out, target.endsWith('/') ? target + 'index.html' : target)), `${file} → ${link}`);
    }
  }
  // The sitemap names every page; _headers gains nothing (the pages take the site's default policy).
  const map = read(out, 'sitemap.xml');
  assert.ok(map.includes(`<loc>${SITE_ORIGIN}${songPath}</loc>`));
  assert.ok(map.includes(`<loc>${SITE_ORIGIN}/authors/${encodeURIComponent('甲')}/</loc>`));
  assert.equal(read(out, '_headers'), headersFor());
  assert.doesNotMatch(read(out, '_headers'), /songs|authors/);
  // One picture per language, PNG of the card's size.
  for (const locale of ['zh-Hans', 'ja', 'en', 'ko']) {
    const png = fs.readFileSync(path.join(out, 'og', locale + '.png'));
    assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG', locale);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [P.OG_SIZE.width, P.OG_SIZE.height], locale);
  }
});

test('in another language the pages sit under its prefix, link within it and name every copy', () => {
  const entry = { path: 'cheers/G/S/a.cheer.json', song: { title: 'S', artist: 'G', duration: 60 }, authors: ['A'], events: 3, permission: 'original', license: 'CC0-1.0' };
  const library = P.catalog([entry], new Map([[entry.path, { credits: { authors: [{ name: 'A' }] } }]]));
  const t = T.buildTranslator(T.loadCatalogs(ROOT), 'zh-Hans');
  const files = new Map(P.pages({ t, locale: 'ja', locales: ['zh-Hans', 'ja'] }, library));
  assert.deepEqual([...files.keys()], ['ja/songs/G/S/index.html', 'ja/authors/A/index.html']);
  const song = files.get('ja/songs/G/S/index.html');
  assert.match(song, /<html lang="ja">/);
  assert.match(song, /<a href="\/ja\/authors\/A\/">/);
  assert.match(song, /href="\/ja\/editor\/\?cheer=/);
  assert.match(song, new RegExp(`<link rel="alternate" hreflang="zh-Hans" href="${SITE_ORIGIN}/songs/G/S/">`));
  assert.match(song, new RegExp(`<link rel="alternate" hreflang="ja" href="${SITE_ORIGIN}/ja/songs/G/S/">`));
  assert.match(song, new RegExp(`<meta property="og:image" content="${SITE_ORIGIN}/og/ja\\.png">`));
  assert.match(song, /<meta property="og:locale" content="ja_JP">/);
  // A Japanese title on a Japanese page needs no lang of its own.
  assert.equal(P.langOf('ノンフィクション'), 'ja');
  assert.equal(P.langOf('合成之歌'), '');
});

test('the repository has a social card for every language, and its words in the pages namespace', () => {
  for (const locale of ['zh-Hans', 'ja', 'en', 'ko']) assert.ok(fs.statSync(path.join(ROOT, 'site', 'og', locale + '.png')).size < 300_000, locale);
  const catalogs = T.loadCatalogs(ROOT);
  assert.ok(catalogs['zh-Hans'].pages.messages['pages.og.tagline']);
  assert.ok(Object.keys(catalogs['zh-Hans'].pages.messages).every(key => key.startsWith('pages.')));
});

test('the command line build writes the pages too', () => {
  const { execFileSync } = require('node:child_process');
  const root = makeRepo({ 'cheers/G/S/A.cheer.json': chart({ title: 'S', artist: 'G', duration: 60 }, [{ name: 'A' }]) });
  const out = path.join(root, 'out');
  execFileSync(process.execPath, [path.join(ROOT, 'tools', 'build-site.js'), '--root', root, out], { stdio: 'pipe' });
  assert.match(read(out, 'songs/G/S/index.html'), /<a href="\/authors\/A\/">/);
  assert.match(read(out, 'authors/A/index.html'), /<a href="\/songs\/G\/S\/">/);
});

test('no name can take or block another page\'s address', () => {
  // A name spelled like another's hashed address is hashed too, instead of stopping the build.
  const first = P.assignSlugs([{ key: 'foo', parts: ['foo'] }, { key: 'Foo', parts: ['Foo'] }]);
  const squatter = first.get('foo')[0];
  const items = [{ key: 'foo', parts: ['foo'] }, { key: 'Foo', parts: ['Foo'] }, { key: squatter, parts: [squatter] }];
  const all = P.assignSlugs(items);
  assert.deepEqual(all.get('foo'), first.get('foo'));
  assert.notEqual(all.get(squatter)[0], squatter);
  assert.deepEqual(P.assignSlugs([...items].reverse()).get(squatter), all.get(squatter));
  // "ẞ" and "ß" are one name on a case-insensitive Mac disk.
  const eszett = P.assignSlugs([{ key: 'ẞ', parts: ['ẞ'] }, { key: 'ß', parts: ['ß'] }]);
  assert.match(eszett.get('ẞ')[0], /^ẞ-[0-9a-f]{8}$/);
  assert.match(eszett.get('ß')[0], /^ß-[0-9a-f]{8}$/);
  // A name a host would read as a file gets a hash.
  assert.match(P.assignSlugs([{ key: 'index.html', parts: ['index.html'] }]).get('index.html')[0], /^index\.html-[0-9a-f]{8}$/);
  // A cut artist name gets one address segment for all of its songs.
  const artist = '长'.repeat(60);
  const songs = P.assignSlugs([{ key: 'a', parts: [artist, 'One'] }, { key: 'b', parts: [artist, 'Two'] }]);
  assert.equal(songs.get('a')[0], songs.get('b')[0]);
  assert.deepEqual([songs.get('a')[1], songs.get('b')[1]], ['One', 'Two']);
});

test('a link whose address differs from its text is not shown, and a name credited twice in a file shows once', () => {
  const entry = { path: 'cheers/G/S/a.cheer.json', song: { title: 'S', artist: 'G', duration: 60 }, authors: ['A'], events: 3, permission: 'original', license: 'CC0-1.0' };
  const file = { credits: { authors: [{ name: 'A', url: 'https://example.com/\u202Egnp.exe' }, { name: 'A', url: 'HTTPS://example.com/ok' }] } };
  const library = P.catalog([entry], new Map([[entry.path, file]]));
  assert.deepEqual(library.authors[0].urls, ['HTTPS://example.com/ok']);
  const t = T.buildTranslator(T.loadCatalogs(ROOT), 'zh-Hans');
  const song = new Map(P.pages({ t, locale: 'zh-Hans', locales: ['zh-Hans'] }, library)).get('songs/G/S/index.html');
  assert.equal((song.match(/href="\/authors\/A\/"/g) || []).length, 1);
});
