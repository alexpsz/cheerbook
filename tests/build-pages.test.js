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
const { RESERVED } = require('../lib/paths');
const CL = require('../lib/contentlang');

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
const read = (out, file) => fs.readFileSync(path.join(out, file), 'utf8').replace(/ data-cb="\d+"/g, '');

test('a slug keeps the name readable and safe as one path segment', () => {
  assert.deepEqual(P.slugPart('笑って フラジール'), { slug: '笑って-フラジール', cut: false });
  assert.deepEqual(P.slugPart('  A / B  #1 & 100%  '), { slug: 'A-B-1-100', cut: false });
  assert.deepEqual(P.slugPart('..hidden.'), { slug: 'hidden', cut: false });
  assert.deepEqual(P.slugPart('a​b‮c\u0007d'), { slug: 'abcd', cut: false });
  assert.deepEqual(P.slugPart('Ｃａｆé'.normalize('NFD')), { slug: 'Ｃａｆé', cut: false });
  const long = P.slugPart('🎤'.repeat(64));
  assert.equal(long.cut, true);
  assert.equal(long.slug, '🎤'.repeat(P.SLUG_BYTES / 4));
});

test('a segment is the text itself only when nothing else could have the same one', () => {
  const hashed = text => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-[0-9a-f]{8}$`);
  for (const plain of ['aki', '甲', 'nearly-equal-joy', 'いま、月は満ちる', '노래']) assert.equal(P.segment(plain, plain), plain);
  // Capitals, replaced or dropped characters, a cut, a file-like or hash-like ending: slug and own hash.
  assert.match(P.segment('Aki', 'Aki'), hashed('Aki'));
  assert.match(P.segment('笑って フラジール', 'k'), hashed('笑って-フラジール'));
  assert.match(P.segment('a-b-0123abcd', 'a-b-0123abcd'), hashed('a-b-0123abcd'));
  assert.match(P.segment('index.html', 'index.html'), hashed('index.html'));
  assert.match(P.segment('ß', 'ß'), hashed('ß'));
  assert.match(P.segment('ẞ', 'ẞ'), hashed('ẞ'));
  assert.match(P.segment('///', '///'), /^id-[0-9a-f]{8}$/);
  assert.ok(Buffer.byteLength(P.segment('🎤'.repeat(64), 'x')) <= P.SLUG_BYTES + 9);
  // Reserved device names, with or without an extension, never stay reserved.
  for (const name of ['con', 'CON', 'CON.txt', 'LPT1.log', 'nul.tar.gz', 'com1']) {
    const result = P.segment(name, name);
    assert.equal(RESERVED.test(result), false, `${name} → ${result}`);
    assert.match(result, /^_/, name);
  }
  // The segment depends on the key, not on anything else.
  assert.equal(P.segment('Aki', 'Aki'), P.segment('Aki', 'Aki'));
  assert.notEqual(P.fold(P.segment('Aki', 'Aki')), P.fold(P.segment('aki', 'aki')));
});

test('songs group by folder regardless of case, authors by trimmed name, and links stay with their files', () => {
  const entry = (file, title = 'song') => ({ path: file, song: { title, artist: 'group', duration: 60 }, authors: [], events: 1, permission: 'original', license: 'CC-BY-4.0' });
  const a = entry('cheers/Group/Song/a.cheer.json'), b = entry('cheers/group/song/b.cheer.json'), c = entry('cheers/Group/Other/a.cheer.json', 'other');
  const files = new Map([
    [a.path, { credits: { authors: [{ name: 'Aki', url: 'https://example.com/aki' }] } }],
    [b.path, { credits: { authors: [{ name: ' Aki ', url: 'https://example.com/aki' }, { name: 'aki' }] } }],
    [c.path, { credits: { authors: [{ name: 'Aki', url: 'https://example.com/aki2' }] } }],
  ]);
  const library = P.catalog([c, b, a], files);
  assert.deepEqual(library.songs.map(song => [song.pathname, song.entries.map(e => e.path)]), [
    ['/songs/group/other/', [c.path]],
    ['/songs/group/song/', [a.path, b.path]],
  ]);
  // "Aki" and " Aki " are one name, shown as the first file by path writes it; "aki" is another.
  assert.equal(library.authors.length, 2);
  const aki = library.authors.find(author => author.key === 'Aki');
  assert.equal(aki.name, 'Aki');
  assert.equal(aki.entries.length, 3);
  // No link is given by every file, so none is the page's own; each stays with its file.
  assert.deepEqual(aki.urls, []);
  assert.deepEqual([...aki.links], [[c.path, ['https://example.com/aki2']], [a.path, ['https://example.com/aki']], [b.path, ['https://example.com/aki']]]);
  assert.match(aki.pathname, /^\/authors\/Aki-[0-9a-f]{8}\/$/);
  assert.equal(library.authors.find(author => author.key === 'aki').pathname, '/authors/aki/');
  assert.deepEqual(P.pagePaths(library), [...library.songs, ...library.authors].map(page => page.pathname));
});

test('an address once shared keeps leading to the same song or author as the library grows', () => {
  const entry = (file, title, artist) => ({ path: file, song: { title, artist, duration: 60 }, authors: [], events: 1, permission: 'original', license: 'CC-BY-4.0' });
  const first = [entry('cheers/Group/Song/a.cheer.json', 'Song', 'Group'), entry('cheers/x/y/a.cheer.json', 'y', 'x')];
  const firstFiles = new Map([[first[0].path, { credits: { authors: [{ name: 'Aki' }] } }], [first[1].path, { credits: { authors: [{ name: 'aki' }] } }]]);
  const before = P.catalog(first, firstFiles);
  const akiBefore = before.authors.find(author => author.key === 'Aki');
  const added = [entry('cheers/group/song/b.cheer.json', 'song', 'group'), entry('cheers/x/y-2/a.cheer.json', 'y 2', 'x')];
  // Every kind of neighbour that used to move an address: a case twin, a trimmed twin, a name spelled
  // like a hashed address, and a song in the same folder spelled in another case.
  const squatter = akiBefore.segments[0];
  const addedFiles = new Map([
    [added[0].path, { credits: { authors: [{ name: 'AKI' }, { name: ' aki ' }] } }],
    [added[1].path, { credits: { authors: [{ name: squatter }, { name: 'ẞ' }, { name: 'ß' }] } }],
  ]);
  const after = P.catalog([...first, ...added], new Map([...firstFiles, ...addedFiles]));
  for (const page of [...before.songs, ...before.authors]) {
    const now = [...after.songs, ...after.authors].find(other => other.key === page.key);
    assert.equal(now.pathname, page.pathname, page.key);
  }
  // And through real builds: the first build's author page is still there, still about Aki.
  const root = makeRepo({ 'cheers/合成组合/合成之歌/a.cheer.json': chart({ title: '合成之歌', artist: '合成组合', duration: 60 }, [{ name: 'Aki' }]) });
  buildSite(root, path.join(root, 'one'));
  const shared = fs.readdirSync(path.join(root, 'one', 'authors'));
  assert.equal(shared.length, 1);
  const second = chart({ title: '合成之歌', artist: '合成组合', duration: 60 }, [{ name: 'aki' }, { name: shared[0] }]);
  second.events.push({ start: 10, end: 11, kind: 'note', text: '举灯' });
  fs.writeFileSync(path.join(root, 'cheers/合成组合/合成之歌/b.cheer.json'), JSON.stringify(second));
  buildSite(root, path.join(root, 'two'));
  assert.match(read(path.join(root, 'two'), `authors/${shared[0]}/index.html`), /<h1><bdi translate="no">Aki<\/bdi><\/h1>/);
  assert.equal(fs.readdirSync(path.join(root, 'two', 'authors')).length, 3);
  assert.deepEqual(fs.readdirSync(path.join(root, 'two', 'songs')), fs.readdirSync(path.join(root, 'one', 'songs')));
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
  const songSegment = P.segment(P.fold('笑って フラジール'), P.fold('合成组合/笑って フラジール'));
  assert.match(songSegment, /^笑って-フラジール-[0-9a-f]{8}$/);
  const songFile = `songs/合成组合/${songSegment}/index.html`;
  const song = read(out, songFile);
  const songPath = '/songs/' + encodeURIComponent('合成组合') + '/' + encodeURIComponent(songSegment) + '/';
  assert.match(song, new RegExp(`<link rel="canonical" href="${SITE_ORIGIN}${songPath}">`));
  assert.match(song, /<html lang="en">/);
  assert.match(song, /<h1><bdi translate="no" lang="ja">笑って フラジール<\/bdi><\/h1>/);
  assert.match(song, /<h2 id="versions">2 call guides<\/h2>/);
  assert.equal((song.match(/class="group-row version"/g) || []).length, 2);
  assert.match(song, /&lt;b&gt;乙&lt;\/b&gt;/);
  assert.doesNotMatch(song, /<b>乙/);
  assert.match(song, /<dd data-user-content><bdi>合成说明 &lt;i&gt;<\/bdi><\/dd>/);
  assert.match(song, /<dt>Album<\/dt><dd><bdi translate="no">合成专辑<\/bdi><\/dd>/);
  assert.match(song, /<a class="button primary" href="\/editor\/\?cheer=%2Fcheers%2F[^"]+">Watch on the web<\/a>/);
  assert.match(song, /<span class="fact">2 marks<\/span>/);
  // Pages hold no inline script or style (CSP) and load only their stylesheet, /locale.js and the copy-link script.
  assert.doesNotMatch(song, /<script(?![^>]*\bsrc=)/);
  assert.doesNotMatch(song, /<style|\sstyle=/);
  assert.deepEqual([...song.matchAll(/<script[^>]* src="([^"?]+)/g)].map(match => match[1]), ['/locale.js','/locale-ready.js','/share.js']);
  assert.match(song, /<link rel="stylesheet" href="\/works\.css\?v=[0-9a-f]{10}">/);
  // Social card: this language's picture, the page's own address and words.
  assert.match(song, new RegExp(`<meta property="og:image" content="${SITE_ORIGIN}/og/en\\.png">`));
  assert.match(song, new RegExp(`<meta property="og:url" content="${SITE_ORIGIN}${songPath}">`));
  assert.match(song, /<meta property="og:title" content="Calls for 笑って フラジール \(合成组合\) · CheerBook">/);
  assert.match(song, /<meta name="twitter:card" content="summary_large_image">/);

  const yiSegment = P.segment('<b>乙</b>', '<b>乙</b>');
  assert.match(yiSegment, /^b-乙-b-[0-9a-f]{8}$/);
  assert.deepEqual(fs.readdirSync(path.join(out, 'authors')).sort(), [yiSegment, '甲'].sort());
  const jia = read(out, 'authors/甲/index.html');
  assert.match(jia, /<h2 id="works">2 call guides<\/h2>/);
  assert.match(jia, /<a href="https:\/\/example\.com\/a" rel="noreferrer ugc" translate="no">example\.com\/a<\/a>/);
  assert.equal((jia.match(/example\.com\/a"/g) || []).length, 1);
  assert.match(jia, /<h3><a href="\/songs\/[^"]+\/"><bdi translate="no" lang="ko">노래<\/bdi><\/a><\/h3>/);
  assert.ok(jia.includes(`<dt>With</dt><dd><a href="/authors/${encodeURIComponent(yiSegment)}/">`));
  const yi = read(out, `authors/${yiSegment}/index.html`);
  // Only one of 乙's two files gives this link: shown with that work, not under the name.
  assert.match(yi, /<dt>Links in this file<\/dt><dd><a href="https:\/\/example\.com\/b\?x=1&amp;y=2" rel="noreferrer ugc" translate="no">/);
  assert.doesNotMatch(yi, /<ul class="links">/);
  assert.match(jia, /<ul class="links"><li><a href="https:\/\/example\.com\/a"/);
  assert.match(yi, /<h1><bdi translate="no">&lt;b&gt;乙&lt;\/b&gt;<\/bdi><\/h1>/);

  // Every link on the new pages leads to a page or file the build wrote.
  for (const file of [songFile, 'authors/甲/index.html', `authors/${yiSegment}/index.html`]) {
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
  // The languages the repository has catalogs for, each with the same rules as Chinese.
  const built = Object.keys(T.loadCatalogs(ROOT));
  assert.equal(read(out, '_headers'), headersFor(require('../lib/i18n').LOCALES.filter(locale => built.includes(locale))));
  assert.doesNotMatch(read(out, '_headers'), /songs|authors/);
  // One picture per language, PNG of the card's size.
  for (const locale of ['zh-Hans', 'ja', 'en', 'ko']) {
    const png = fs.readFileSync(path.join(out, 'og', locale + '.png'));
    assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG', locale);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [P.OG_SIZE.width, P.OG_SIZE.height], locale);
  }
});

// A pseudo-Japanese catalog: every Chinese word marked, so a page that falls back to Chinese shows it.
function pseudoCatalogs(locale) {
  const catalogs = T.loadCatalogs(ROOT);
  const mark = value => (typeof value === 'string' ? `［${locale}］${value}` : Array.isArray(value) ? value.map(mark) : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mark(v)])));
  catalogs[locale] = Object.fromEntries(Object.entries(catalogs['zh-Hans']).map(([namespace, file]) => [namespace, {
    meta: { locale, status: 'machine' },
    messages: Object.fromEntries(Object.entries(file.messages).map(([key, value]) => [key, { text: mark(value), src: T.sourceHash(value) }])),
  }]));
  return catalogs;
}

test('in another language the pages are in its words, at the shared path', () => {
  const entry = { path: 'cheers/g/s/a.cheer.json', song: { title: 's', artist: 'g', duration: 60 }, authors: ['a'], events: 3, permission: 'original', license: 'CC0-1.0' };
  const library = P.catalog([entry], new Map([[entry.path, { credits: { authors: [{ name: 'a' }] } }]]));
  const catalogs = pseudoCatalogs('ja');
  assert.deepEqual(T.checkCatalogs(catalogs).problems, []);
  const t = T.buildTranslator(catalogs, 'ja');
  const files = new Map(P.pages({ t, locale: 'ja', locales: ['zh-Hans', 'ja'] }, library));
  assert.deepEqual([...files.keys()], ['songs/g/s/index.html', 'authors/a/index.html']);
  const song = files.get('songs/g/s/index.html');
  assert.match(song, /<html lang="ja">/);
  assert.match(song, /<title>［ja］s（g）的应援 · CheerBook 应援本<\/title>/);
  assert.match(song, /<meta property="og:title" content="［ja］s（g）的应援/);
  assert.match(song, /<meta property="og:description" content="［ja］g《s》的 1 份应援/);
  assert.match(song, /<h2 id="versions">［ja］1 份应援<\/h2>/);
  assert.match(song, /<a class="button primary" href="\/editor\/\?cheer=[^"]+">［ja］在网页上观看<\/a>/);
  assert.match(song, /<meta property="og:image:alt" content="［ja］/);
  // Every word of the page body is the Japanese catalog's (all of them marked here).
  const main = song.slice(song.indexOf('<main'), song.indexOf('</main>'));
  for (const text of main.replace(/<[^>]+>/g, '\n').split('\n').map(line => line.trim()).filter(line => /[一-鿿]/.test(line))) {
    assert.match(text, /^［ja］/, text);
  }
  assert.match(song, /<a href="\/authors\/a\/">/);
  assert.match(song, new RegExp(`<link rel="canonical" href="${SITE_ORIGIN}/songs/g/s/">`));
  assert.match(song, new RegExp(`<meta property="og:url" content="${SITE_ORIGIN}/songs/g/s/">`));
  assert.match(song, new RegExp(`<meta property="og:image" content="${SITE_ORIGIN}/og/ja\\.png">`));
  assert.match(song, /<meta property="og:locale" content="ja_JP">/);
  const author = files.get('authors/a/index.html');
  assert.match(author, /<title>［ja］a 的应援/);
  assert.match(author, new RegExp(`<link rel="canonical" href="${SITE_ORIGIN}/authors/a/">`));
  // A submitter's words are tagged by their script, by the one rule of lib/contentlang.js.
  assert.equal(CL.textLang('ノンフィクション'), 'ja');
  assert.equal(CL.textLang('合成之歌'), '');
  // A Chinese title quoting one Japanese word stays Chinese, on the song page as on the home page.
  const quoting = { ...entry, path: 'cheers/g/q/a.cheer.json', song: { ...entry.song, title: '整块三文鱼上传 · 大好きゼ' } };
  const quoted = new Map(P.pages({ t, locale: 'ja', locales: ['zh-Hans', 'ja'] }, P.catalog([quoting], new Map([[quoting.path, { credits: { authors: [{ name: 'a' }] } }]]))));
  assert.match([...quoted.values()][0], /<h1><bdi translate="no">整块三文鱼上传 · 大好きゼ<\/bdi><\/h1>/);
});

test('the repository has a social card for every language, and its words in the pages namespace', () => {
  for (const locale of ['zh-Hans', 'ja', 'en', 'ko']) assert.ok(fs.statSync(path.join(ROOT, 'site', 'og', locale + '.png')).size < 300_000, locale);
  const catalogs = T.loadCatalogs(ROOT);
  assert.ok(catalogs['zh-Hans'].pages.messages['pages.og.tagline']);
  assert.ok(Object.keys(catalogs['zh-Hans'].pages.messages).every(key => key.startsWith('pages.')));
});

test('the social card pictures were made from the cards as they are now', () => {
  const og = require('../tools/make-og.cjs');
  const recorded = JSON.parse(fs.readFileSync(og.RECORD, 'utf8'));
  const current = og.digests();
  for (const locale of Object.keys(current)) {
    assert.equal(recorded[locale], current[locale], `site/og/${locale}.png 的文案、模板或图标变了，图片没有重做：请运行 node tools/make-og.cjs 并提交新图片与 tools/og-cards.json。`);
  }
  // The record follows the words: a changed tagline changes the digest.
  const root = makeRepo({});
  const file = path.join(root, 'i18n', 'zh-Hans', 'pages.json');
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
  catalog.messages['pages.og.tagline'] = '合成标语';
  fs.writeFileSync(file, JSON.stringify(catalog));
  assert.notEqual(og.digests(root)['zh-Hans'], current['zh-Hans']);
  assert.equal(og.digests(root).ja, current.ja);
});

test('the command line build writes the pages too', () => {
  const { execFileSync } = require('node:child_process');
  const root = makeRepo({ 'cheers/g/s/a.cheer.json': chart({ title: 's', artist: 'g', duration: 60 }, [{ name: 'a' }]) });
  const out = path.join(root, 'out');
  execFileSync(process.execPath, [path.join(ROOT, 'tools', 'build-site.js'), '--root', root, out], { stdio: 'pipe' });
  assert.match(read(out, 'songs/g/s/index.html'), /<a href="\/authors\/a\/">/);
  assert.match(read(out, 'authors/a/index.html'), /<a href="\/songs\/g\/s\/">/);
});

test('a link whose address differs from its text is not shown, and a name credited twice in a file shows once', () => {
  const entry = { path: 'cheers/g/s/a.cheer.json', song: { title: 's', artist: 'g', duration: 60 }, authors: ['a'], events: 3, permission: 'original', license: 'CC0-1.0' };
  const file = { credits: { authors: [{ name: 'a', url: 'https://example.com/\u202Egnp.exe' }, { name: 'a', url: 'HTTPS://example.com/ok' }] } };
  const library = P.catalog([entry], new Map([[entry.path, file]]));
  assert.deepEqual(library.authors[0].urls, ['HTTPS://example.com/ok']);
  const t = T.buildTranslator(T.loadCatalogs(ROOT), 'zh-Hans');
  const song = new Map(P.pages({ t, locale: 'zh-Hans', locales: ['zh-Hans'] }, library)).get('songs/g/s/index.html');
  assert.equal((song.match(/href="\/authors\/a\/"/g) || []).length, 1);
});

test('a name with nothing left and a name that looks like a hash each keep their own page', () => {
  const entry = { path: 'cheers/g/s/a.cheer.json', song: { title: 's', artist: 'g', duration: 60 }, authors: [], events: 1, permission: 'original', license: 'CC0-1.0' };
  const empty = P.segment('///', '///');
  const lookalike = empty.slice(3);
  const library = P.catalog([entry], new Map([[entry.path, { credits: { authors: [{ name: '///' }, { name: lookalike }] } }]]));
  assert.deepEqual(library.authors.map(author => author.pathname).sort(), [`/authors/${lookalike}/`, `/authors/${empty}/`].sort());
});

test('songs the library tells apart get pages of their own, even where a disk would not tell them apart', () => {
  // "ß" and "ẞ" are two songs to the community library (nameKey) but one folder name to APFS.
  const entry = (file, title) => ({ path: file, song: { title, artist: 'g', duration: 60 }, authors: ['a'], events: 1, permission: 'original', license: 'CC0-1.0' });
  const sharp = entry('cheers/g/ß/a.cheer.json', 'ß'), capital = entry('cheers/g/ẞ/a.cheer.json', 'ẞ');
  const files = new Map([sharp, capital].map(e => [e.path, { credits: { authors: [{ name: 'a' }] } }]));
  const library = P.catalog([sharp, capital], files);
  assert.equal(library.songs.length, 2);
  const paths = library.songs.map(song => song.pathname);
  assert.equal(new Set(paths.map(P.fold)).size, 2, paths.join(' '));
  const t = T.buildTranslator(T.loadCatalogs(ROOT), 'zh-Hans');
  const pages = new Map(P.pages({ t, locale: 'zh-Hans', locales: ['zh-Hans'] }, library));
  for (const song of library.songs) {
    const html = pages.get(decodeURIComponent(song.pathname).slice(1) + 'index.html');
    assert.ok(html.includes(`<link rel="canonical" href="${SITE_ORIGIN}${song.pathname}">`), song.pathname);
    assert.equal((html.match(/class="group-row version"/g) || []).length, 1, song.pathname);
    assert.ok(html.includes(`<h1><bdi translate="no">${song.entries[0].song.title}</bdi></h1>`));
  }
});

test('an author name padded with the format\'s blank characters is the same author', () => {
  const entry = (file) => ({ path: file, song: { title: 's', artist: 'g', duration: 60 }, authors: [], events: 1, permission: 'original', license: 'CC0-1.0' });
  const a = entry('cheers/g/s/a.cheer.json'), b = entry('cheers/g/s/b.cheer.json'), c = entry('cheers/g/s/c.cheer.json');
  const files = new Map([[a.path, { credits: { authors: [{ name: 'Aki' }] } }], [b.path, { credits: { authors: [{ name: ' Aki ' }] } }], [c.path, { credits: { authors: [{ name: 'Aki​' }] } }]]);
  const library = P.catalog([a, b, c], files);
  assert.equal(library.authors.length, 1);
  assert.equal(library.authors[0].name, 'Aki');
  assert.equal(library.authors[0].entries.length, 3);
  assert.deepEqual([...P.entryPages(library, c).authors], [['Aki​', library.authors[0].pathname]]);
  assert.equal(P.entryPages(library, c).song, library.songs[0].pathname);
});
