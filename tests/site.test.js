'use strict';
// The website builder (tools/build-site.js) on throw-away libraries: what it writes, that text
// from contributors is escaped, and that pages hold no inline script the CSP would have to allow.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pageLinks } = require('./site-links.cjs');
const { buildSite, escapeHTML, href, clock } = require('../tools/build-site');

const ROOT = path.join(__dirname, '..');
const builtEditorAppFiles = out => ['app.js', ...fs.readdirSync(path.join(out, 'editor')).filter(n => /^app-[a-z0-9-]+\.js$/.test(n)).sort()];
const builtEditorApp = out => builtEditorAppFiles(out).map(n => fs.readFileSync(path.join(out, 'editor', n), 'utf8')).join('\n');

function makeRepo(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-site-'));
  // Chinese only: each test adds the languages it is about, so the repository's own translations change nothing here.
  for (const dir of ['spec', 'site', 'lib', 'i18n']) fs.cpSync(path.join(ROOT, dir), path.join(root, dir), { recursive: true });
  fs.mkdirSync(path.join(root, 'cheers'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), JSON.stringify(content, null, 2) + '\n');
  }
  return root;
}

// Each searchable record is a complete library entry, independently of its presentation.
function entryRows(home) {
  return home.match(/<li\b(?=[^>]*\bdata-search=)[^>]*>[\s\S]*?<\/li>/g) || [];
}

function chart(song, author) {
  return {
    format: 'liveglow-cheer', version: 1, song,
    events: [{ start: 1, end: 2, kind: 'note', text: '举灯' }],
    credits: { authors: [{ name: author }], permission: 'original' },
  };
}

test('an empty library builds a home page that invites the first contribution', () => {
  const root = makeRepo({});
  const out = path.join(root, '_site');
  assert.deepEqual(buildSite(root, out), { entries: 0, mixes: 0 });
  const home = fs.readFileSync(path.join(out, 'index.html'), 'utf8').replace(/ data-cb=\"\d+\"/g, '');
  assert.match(home, /No submissions yet/);
  assert.doesNotMatch(home, /id="filter"/);
  for (const file of ['mix/index.html', '404.html', '_headers', 'index.json', 'spec/cheer.schema.json', 'spec/mix-library.json', 'components.css', 'app.js', 'favicon.svg']) {
    assert.ok(fs.existsSync(path.join(out, file)), file);
  }
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8')).count, 0);
});

test('contributors’ text is escaped and their files are published under their paths', () => {
  const evil = '<script>alert(1)</script>"\'&';
  const file = 'cheers/' + evil.replace(/[<>"/\\:*?|]/g, '_') + '/曲/作者.cheer.json';
  const root = makeRepo({ [file]: chart({ title: '曲', artist: evil, duration: 200 }, '<img src=x onerror=1>') });
  const out = path.join(root, '_site');
  assert.deepEqual(buildSite(root, out), { entries: 1, mixes: 0 });
  const home = fs.readFileSync(path.join(out, 'index.html'), 'utf8').replace(/ data-cb=\"\d+\"/g, '');
  assert.doesNotMatch(home, /<script>alert|<img src=x/);
  assert.match(home, /&lt;script&gt;alert\(1\)&lt;\/script&gt;&quot;&#39;&amp;/);
  assert.match(home, new RegExp(`href="${href(file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" download`));
  const nativeLink = new URL(home.match(/href="(liveglow:[^"]+)"/)[1]);
  assert.equal(nativeLink.host, 'cheer');
  assert.equal(nativeLink.pathname, '/import');
  assert.deepEqual([...nativeLink.searchParams], [['path', file]]);
  assert.ok(fs.existsSync(path.join(out, file)));
});

test('a group folder id keeps its address and is searchable by id, display name and aliases', t => {
  const file = 'cheers/nearly-equal-joy/synthetic/chart.cheer.json';
  const root = makeRepo({ [file]: chart({ title: 'synthetic', artist: 'nearly-equal-joy', duration: 90 }, '合成作者') });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const out = path.join(root, '_site');
  buildSite(root, out);
  const [card] = entryRows(fs.readFileSync(path.join(out, 'index.html'), 'utf8'));
  const search = card.match(/data-search="([^"]+)"/)[1];
  for (const query of ['ニアジョイ', 'nearly', '≒JOY']) assert.ok(search.includes(query), query);
  assert.match(card, /class="byline"[^>]*><bdi[^>]*>≒JOY<\/bdi>/);
  const page = fs.readFileSync(path.join(out, 'songs/nearly-equal-joy/synthetic/index.html'), 'utf8');
  assert.match(page, /<title\b[^>]*>[^<]*≒JOY/);
  assert.match(page, /property="og:description" content="[^"]*≒JOY/);
  assert.match(page, /class="byline"[^>]*><bdi[^>]*>≒JOY<\/bdi>/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, file))).song.artist, 'nearly-equal-joy');
});

test('the home page escapes the production note on its own cheer entry', () => {
  const song = { title: '合成曲目', artist: '合成组合', duration: 180 };
  const withNote = chart(song, '甲');
  withNote.credits.note = '合成<甲> & 乙';
  const root = makeRepo({
    'cheers/合成组合/合成曲目/a.cheer.json': withNote,
    'cheers/合成组合/合成曲目/b.cheer.json': chart({ ...song, duration: 181 }, '乙'),
  });
  const out = path.join(root, '_site');
  buildSite(root, out);
  const home = fs.readFileSync(path.join(out, 'index.html'), 'utf8').replace(/ data-cb=\"\d+\"/g, '');
  const entries = entryRows(home);
  assert.equal(entries.length, 2);
  const escaped = '合成&lt;甲&gt; &amp; 乙';
  const owner = entries.find(entry => entry.includes('<bdi translate="no">甲</bdi>'));
  assert.ok(owner?.includes(escaped), 'the escaped note belongs to its submitting author');
  assert.equal(home.split(escaped).length - 1, 1);
  assert.ok(!home.includes(withNote.credits.note));
});

test('a card with videos names their sites and plays one, with no address or request of a video site in the page', () => {
  const song = { title: '合成曲目', artist: '合成组合', duration: 180 };
  const withVideos = chart(song, '甲');
  withVideos.videos = [{ platform: 'bilibili', id: 'BV1Fa4y1z7Qx', page: 2, start: -1 }, { platform: 'youtube', id: 'Synth0Video', start: 2, kind: 'mv' }];
  const root = makeRepo({ 'cheers/合成组合/合成曲目/a.cheer.json': withVideos, 'cheers/合成组合/合成曲目/b.cheer.json': chart({ ...song, duration: 181 }, '乙') });
  const out = path.join(root, '_site');
  buildSite(root, out);
  const home = fs.readFileSync(path.join(out, 'index.html'), 'utf8').replace(/ data-cb=\"\d+\"/g, '');
  const tiles = entryRows(home);
  assert.equal(tiles.length, 2);
  // The first video in the file is the one a click plays; the others stay a click away.
  const link = '/editor/?cheer=' + encodeURIComponent(href('cheers/合成组合/合成曲目/a.cheer.json'));
  const videoLinks = [...tiles[0].matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)]
    .filter(([, attributes]) => /\bdata-video=/.test(attributes));
  const actions = videoLinks.map(([, attributes]) => ({
    video: Number(attributes.match(/\bdata-video="(\d+)"/)[1]),
    href: attributes.match(/\bhref="([^"]+)"/)[1],
    hidden: /\shidden\b/.test(attributes),
  }));
  assert.deepEqual(actions, [
    { video: 0, href: link, hidden: false }, // Cover action.
    { video: 0, href: link, hidden: true },  // Available in the alternatives when the cover changes.
    { video: 1, href: link, hidden: false },
  ]);
  // Only the cover plays a video before disclosure. Keep every alternate, including the
  // current one, in the native details so a change of playback history can reveal it.
  const disclosure = tiles[0].match(/<details\b[^>]*>([\s\S]*?)<\/details>/)[0];
  const videoIndices = markup => [...markup.matchAll(/<a\b[^>]*\bdata-video="(\d+)"/g)].map(match => Number(match[1]));
  assert.deepEqual(videoIndices(tiles[0].replace(disclosure, '')), [0]);
  assert.deepEqual(videoIndices(disclosure), [0, 1]);
  assert.match(videoLinks[0][1], /aria-label="合成曲目, play Bilibili P2"/);
  assert.match(videoLinks[0][2], /\bdata-chip[^>]*>Bilibili P2</);
  assert.equal(videoLinks.find(([, attributes]) => attributes.includes('data-video="1"'))[2], 'YouTube · MV');
  // No defensive note about who gave the videos.
  assert.doesNotMatch(tiles[0], /provided by the submitter|haven't been checked/);
  // The ids are only data for the page's script, already reduced to the format's fields.
  const data = JSON.parse(tiles[0].match(/data-videos="([^"]*)"/)[1].replace(/&quot;/g, '"'));
  assert.deepEqual(data, [{ platform: 'bilibili', id: 'BV1Fa4y1z7Qx', page: 2, start: -1 }, { platform: 'youtube', id: 'Synth0Video', start: 2, kind: 'mv' }]);
  // A file without videos is listed the same way, as a plain link, with nothing to play.
  assert.ok(tiles[1].includes('No video'));
  assert.doesNotMatch(tiles[1], /data-video|data-videos/);
  // Library metadata alone does not load a player. The home page fetches only the
  // selected video's thumbnail; the browser regression checks the actual image request.
  for (const text of ['youtube.com/watch', 'youtube.com/embed', 'player.bilibili.com', '<iframe']) assert.ok(!home.includes(text), text);
  assert.doesNotMatch(home, /id="covers"|covers-dialog/);
  assert.match(home, /href="https:\/\/www\.youtube\.com\/t\/terms"/);
  const index = JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8'));
  assert.deepEqual(index.cheers.map(entry => entry.videoPlatforms ?? null), [['bilibili', 'youtube'], null]);
});

test('without a video in the library there is no covers switch, and no link plays a video', () => {
  const root = makeRepo({ 'cheers/合成组合/合成曲目/a.cheer.json': chart({ title: '合成曲目', artist: '合成组合', duration: 180 }, '甲') });
  const out = path.join(root, '_site');
  buildSite(root, out);
  const home = fs.readFileSync(path.join(out, 'index.html'), 'utf8').replace(/ data-cb=\"\d+\"/g, '');
  assert.doesNotMatch(home, /id="covers"|covers-dialog|data-video/);
});

test('the home page policy lets in cover images from YouTube’s image host and nothing else of another site', () => {
  const root = makeRepo({});
  const out = path.join(root, '_site');
  buildSite(root, out);
  const headers = fs.readFileSync(path.join(out, '_headers'), 'utf8');
  const browse = require('../lib/browse');
  const policies = [...('\n' + headers).matchAll(/\n(\/[^\n]*)\n(?: {2}[^\n]*\n)*? {2}Content-Security-Policy: ([^\n]*)\n/g)]
    .map(([, route, value]) => [route, Object.fromEntries(value.split(';').map(part => part.trim().split(' ')).map(([name, ...values]) => [name, values]))]);
  const byRoute = Object.fromEntries(policies);
  for (const route of ['/', '/index.html']) {
    const csp = byRoute[route];
    assert.ok(csp, route);
    // Exactly the site's own policy, with one more image source: the host lib/browse.js builds covers on.
    assert.deepEqual(csp['img-src'], ["'self'", ...browse.COVER_ORIGINS], route);
    assert.deepEqual(browse.COVER_ORIGINS, ['https://i.ytimg.com']);
    const rest = { ...csp };
    delete rest['img-src'];
    const site = { ...byRoute['/*'] };
    delete site['img-src'];
    assert.deepEqual(rest, site, route);
    assert.equal(csp['connect-src'], undefined, route);
    assert.equal(csp['frame-src'], undefined, route);
  }
  // Both home routes detach the site-wide policy rather than add a second one.
  assert.match(headers, /\n\/\n {2}! Content-Security-Policy\n {2}Content-Security-Policy: /);
  assert.match(headers, /\n\/index\.html\n {2}! Content-Security-Policy\n {2}Content-Security-Policy: /);
  // No other page may show another site's images.
  // The editor alone may draw again the cover a click on the home page came from (site/editor/cover-sync.js): only from the same host.
  const editorRoute = route => /^\/(?:(?:ja|en|ko)\/)?editor\/(?:index\.html)?$/.test(route);
  for (const [route, csp] of policies) if (route !== '/' && route !== '/index.html') assert.deepEqual(csp['img-src'] ?? ["'self'"], editorRoute(route) ? ["'self'", ...browse.COVER_ORIGINS] : ["'self'"], route);
});

test('pages load only this site’s own script and style, with no inline code', () => {
  const root = makeRepo({ 'cheers/合成组合/合成曲目/a.cheer.json': chart({ title: '合成曲目', artist: '合成组合', duration: 180 }, '甲') });
  const out = path.join(root, '_site');
  buildSite(root, out);
  for (const page of ['index.html', 'mix/index.html', '404.html']) {
    const html = fs.readFileSync(path.join(out, page), 'utf8');
    // /locale.js first, blocking; then the page's words, then its own scripts.
    const [locale, words, formatter, ...scripts] = html.match(/<script[^>]*>/g) || [];
    assert.match(locale, /^<script src="\/locale\.js\?v=[0-9a-f]{10}" data-pack-[^>]+>$/, page);
    assert.match(words, /^<script defer src="\/locale-ready\.js\?v=[0-9a-f]{10}" data-fallback="\/i18n\/site\.en\.js\?v=[0-9a-f]{10}">$/, page);
    assert.match(formatter, /^<script src="\/i18n-lib\.js\?v=[0-9a-f]{10}" defer>$/, page);
    assert.equal(scripts.length, page === 'index.html' ? 3 : 1, page);
    assert.match(scripts[0], /^<script src="\/app\.js\?v=[0-9a-f]{10}" defer>$/, page);
    // The home page's cards also carry "复制链接" (/share.js).
    if (page === 'index.html') assert.match(scripts[1], /^<script src="\/share\.js\?v=[0-9a-f]{10}" defer>$/);
    if (page === 'index.html') assert.match(scripts[2], /^<script type="module" src="\/browse\.js\?v=[0-9a-f]{10}">$/);
    assert.doesNotMatch(html, /<style|\sstyle=|\son[a-z]+=/i, page);
    // Canonical and hreflang links name pages, they load nothing.
    assert.doesNotMatch(html, /(src|href)="\/\/|<link(?![^>]*\brel="(?:canonical|alternate)")[^>]+href="https?:/, page);
  }
  const headers = fs.readFileSync(path.join(out, '_headers'), 'utf8');
  assert.match(headers, /script-src 'self'; style-src 'self'/);
  assert.match(headers, /\/index\.json\n {2}Access-Control-Allow-Origin: \*/);
});

test('the MIX page lists every built-in entry with its sources', () => {
  const root = makeRepo({});
  const out = path.join(root, '_site');
  buildSite(root, out);
  const library = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'mix-library.json'), 'utf8'));
  const page = fs.readFileSync(path.join(out, 'mix/index.html'), 'utf8').replace(/ data-cb=\"\d+\"/g, '');
  for (const entry of library.entries) assert.match(page, new RegExp(`id="mix-${entry.id}"`));
  assert.equal((page.match(/<article /g) || []).length, library.entries.length);
});

test('it never replaces a folder it did not create', () => {
  const root = makeRepo({});
  const out = path.join(root, 'precious');
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, 'keep.txt'), 'mine');
  assert.throws(() => buildSite(root, out), /不会覆盖/);
  assert.equal(fs.readFileSync(path.join(out, 'keep.txt'), 'utf8'), 'mine');
  const site = path.join(root, '_site');
  buildSite(root, site);
  buildSite(root, site);
  assert.ok(fs.existsSync(path.join(site, 'index.html')));
});

test('escaping covers the five HTML-significant characters', () => {
  assert.equal(escapeHTML(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  assert.equal(href('cheers/甲 乙/曲#1/a.cheer.json'), '/cheers/%E7%94%B2%20%E4%B9%99/%E6%9B%B2%231/a.cheer.json');
});

test('song lengths read as m:ss', () => {
  assert.equal(clock(241), '4:01');
  assert.equal(clock(59.6), '1:00');
  assert.equal(clock(180), '3:00');
});

test('each chart remains searchable and editions in one song folder link to the same song', () => {
  const root = makeRepo({
    'cheers/BiSH/合成曲目/a.cheer.json': chart({ title: '合成曲目', artist: 'BiSH', duration: 180 }, '甲'),
    'cheers/BiSH/合成曲目/b.cheer.json': chart({ title: '合成曲目 ', artist: 'BISH', duration: 181 }, '乙'),
  });
  const out = path.join(root, '_site');
  buildSite(root, out);
  const home = fs.readFileSync(path.join(out, 'index.html'), 'utf8').replace(/ data-cb=\"\d+\"/g, '');
  assert.equal(entryRows(home).length, 2);
  const songs = [...home.matchAll(/<h3><a href="(\/songs\/[^"]+)"/g)].map(link => link[1]);
  assert.equal(songs.length, 2);
  assert.equal(songs[0], songs[1]);
});

test('the home footer keeps help, publication and data links available without the old manual', () => {
  const root = makeRepo({});
  const out = path.join(root, '_site');
  buildSite(root, out);
  const home = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  const footer = home.split('<footer class="site">')[1];
  assert.match(home, /<h1[^>]* id="browse">/);
  assert.doesNotMatch(home, /class="stats"|id="use"/);
  for (const url of ['/editor/mix/?type=proposal', '/editor/mix/?type=artist', '/privacy/', '/takedown/', '/index.json', '/spec/cheer.schema.json', '/spec/mix-library.json', '/mix/artists.json']) {
    assert.ok(footer.includes(`href="${url}"`), url);
    assert.ok(fs.existsSync(path.join(out, url.split('?')[0])), url);
  }
  assert.equal((footer.match(/<details\b/g) || []).length, 1);
  assert.match(footer, /<details class="home-help"><summary>[^]*?<span translate="no">CheerBook<\/span>[^]*?About and help[^]*?<\/summary>/);
  assert.doesNotMatch(footer, /<h2\b|<details[^>]* open/);
  assert.match(footer, /CC BY 4.0/);
  assert.match(footer, /href="https:\/\/github.com\/alexpsz\/cheerbook\/blob\/main\/spec\/README.md"/);
  assert.doesNotMatch(fs.readFileSync(path.join(out, 'privacy/index.html'), 'utf8'), /class="home-help"/);
});

test('bidirectional controls are removed from contributors’ text and each piece is isolated', () => {
  const override = String.fromCodePoint(0x202E);
  const root = makeRepo({ 'cheers/合成组合/合成曲目/a.cheer.json': chart({ title: '合成曲目', artist: '合成组合', duration: 180 }, 'abc' + override + 'def') });
  const out = path.join(root, '_site');
  buildSite(root, out);
  const home = fs.readFileSync(path.join(out, 'index.html'), 'utf8').replace(/ data-cb=\"\d+\"/g, '');
  assert.ok(!home.includes(override));
  assert.match(home, /<bdi translate="no">abcdef<\/bdi>/);
});

test('the search box is hidden until the script shows it, and the 404 page marks no link as current', () => {
  const root = makeRepo({ 'cheers/合成组合/合成曲目/a.cheer.json': chart({ title: '合成曲目', artist: '合成组合', duration: 180 }, '甲') });
  const out = path.join(root, '_site');
  buildSite(root, out);
  const home = fs.readFileSync(path.join(out, 'index.html'), 'utf8').replace(/ data-cb=\"\d+\"/g, '');
  assert.match(home, /<div\b[^>]*\shidden\b[^>]*>\s*<label\b[^>]*for="filter"/);
  assert.doesNotMatch(fs.readFileSync(path.join(out, '404.html'), 'utf8').replace(/ data-cb=\"\d+\"/g, ''), /aria-current/);
  assert.match(fs.readFileSync(path.join(out, 'mix/index.html'), 'utf8').replace(/ data-cb=\"\d+\"/g, ''), /<a href="\/mix\/" aria-current="page">/);
});

test('a symbolic link anywhere among the copied files stops the build', () => {
  const root = makeRepo({});
  const outside = path.join(root, 'outside.json');
  fs.writeFileSync(outside, '{"secret": true}');
  fs.rmSync(path.join(root, 'spec', 'cheer.schema.json'));
  fs.symlinkSync(outside, path.join(root, 'spec', 'cheer.schema.json'));
  assert.throws(() => buildSite(root, path.join(root, '_site')), /spec\/cheer\.schema\.json 不是普通文件/);
  const second = makeRepo({});
  fs.renameSync(path.join(second, 'site'), path.join(second, 'real-site'));
  fs.symlinkSync(path.join(second, 'real-site'), path.join(second, 'site'));
  assert.throws(() => buildSite(second, path.join(second, '_site')), /site 不是普通文件夹/);
});

test('a library with problems lists them in the build error', () => {
  const root = makeRepo({ 'cheers/loose.cheer.json': chart({ title: '合成曲目', artist: '合成组合', duration: 180 }, '甲') });
  assert.throws(() => buildSite(root, path.join(root, '_site')), /网站没有生成：\ncheers\/loose\.cheer\.json：/);
});

test('the editor page loads only its own module script and stylesheet, under its own CSP', () => {
  const root = makeRepo({});
  const out = path.join(root, '_site');
  buildSite(root, out);
  const page = fs.readFileSync(path.join(out, 'editor', 'index.html'), 'utf8');
  // /locale.js first, blocking; then the page's words, then its own module.
  // Then the home page's cover, drawn before the first frame (site/editor/cover-sync.js), also blocking.
  const [locale, cover, words, ...scripts] = page.match(/<script[^>]*>/g);
  assert.match(locale, /^<script src="\/locale\.js\?v=[0-9a-f]{10}" data-pack-[^>]+>$/);
  assert.match(cover, /^<script src="\/editor\/cover-sync\.js\?v=[0-9a-f]{10}">$/);
  assert.match(words, /^<script defer src="\/locale-ready\.js\?v=[0-9a-f]{10}" data-fallback="\/i18n\/editor\.en\.js\?v=[0-9a-f]{10}">$/);
  assert.equal(scripts.length, 1);
  assert.match(scripts[0], /^<script type="module" src="\/editor\/app\.js\?v=[0-9a-f]{10}">$/);
  assert.match(page, /<link rel="stylesheet" href="\/editor\/editor\.css\?v=[0-9a-f]{10}">/);
  assert.doesNotMatch(page, /<style|\sstyle=|\son[a-z]+=/i);
  for (const file of ['app.js', 'dom.js', 'submission.js', 'analysis-worker.js', 'editor.css', 'lib.js']) assert.ok(fs.existsSync(path.join(out, 'editor', file)), file);
  assert.ok(!fs.existsSync(path.join(out, 'editor', 'page.html')));
  const headers = fs.readFileSync(path.join(out, '_headers'), 'utf8');
  assert.match(headers, /\n\/editor\/\n {2}! Content-Security-Policy\n {2}Content-Security-Policy: [^\n]*media-src blob:; worker-src 'self'; connect-src 'self' https:\/\/lrclib\.net;/);
});

test('the browser bundle holds every pure lib module and none that touch the file system', async () => {
  const root = makeRepo({});
  const out = path.join(root, '_site');
  buildSite(root, out);
  const bundle = fs.readFileSync(path.join(out, 'editor', 'lib.js'), 'utf8');
  assert.doesNotMatch(bundle, /require\(['"]node:|require\(['"]fs['"]\)/);
  const names = fs.readdirSync(path.join(ROOT, 'lib')).filter(file => file.endsWith('.js') && file !== 'library.js').map(file => file.slice(0, -3));
  for (const name of names) assert.match(bundle, new RegExp(`^${JSON.stringify(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: function \\(module, exports, require\\) \\{$`, 'm'), name);
  const lib = (await import('data:text/javascript;base64,' + Buffer.from(bundle).toString('base64'))).default;
  assert.equal(typeof lib.cheer.parse, 'function');
  assert.equal(lib.paths.folderName('A/B'), 'A_B');
  assert.match(lib.messages.issueMessage({ code: 'songTitle', path: 'song.title' }), /缺少歌名/);
});

test('a lib module that requires something outside the bundle stops the build', () => {
  const root = makeRepo({});
  fs.writeFileSync(path.join(root, 'lib', 'leaky.js'), "'use strict';\nmodule.exports = require('node:fs');\n");
  assert.throws(() => buildSite(root, path.join(root, '_site')), /lib\/leaky\.js 引用了包外的模块/);
});

test('a lib module that requires a file in a subfolder stops the build (catalogs stay outside the bundle)', () => {
  for (const request of ['./i18n/ja.json', './i18n/ja', './sub\\file']) {
    const root = makeRepo({});
    fs.writeFileSync(path.join(root, 'lib', 'nested.js'), `'use strict';\nmodule.exports = require(${JSON.stringify(request)});\n`);
    assert.throws(() => buildSite(root, path.join(root, '_site')), /lib\/nested\.js 引用了子目录里的文件/, request);
  }
});

test('only the chart editor may load a video player, from exactly the hosts the link reader names', () => {
  const root = makeRepo({});
  const out = path.join(root, '_site');
  buildSite(root, out);
  const headers = fs.readFileSync(path.join(out, '_headers'), 'utf8');
  const policy = route => {
    const found = new RegExp(`\\n${route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n(?: {2}[^\\n]*\\n)*? {2}Content-Security-Policy: ([^\\n]*)\\n`).exec('\n' + headers);
    assert.ok(found, route);
    return Object.fromEntries(found[1].split(';').map(part => part.trim().split(' ')).map(([name, ...values]) => [name, values]));
  };
  const video = require('../lib/video.js');
  for (const route of ['/editor/', '/editor/index.html']) {
    const csp = policy(route);
    assert.deepEqual(csp['script-src'], ["'self'", 'https://challenges.cloudflare.com', 'https://www.youtube.com'], route);
    assert.deepEqual(csp['frame-src'], ['https://challenges.cloudflare.com', 'https://www.youtube.com', 'https://player.bilibili.com', 'https://www.bilibili.com', 'https://embed.nicovideo.jp'], route);
    // Every video host allowed is one lib/video.js builds addresses for, and nothing else is.
    const allowed = new Set([...video.YOUTUBE_FRAME_ORIGINS, ...video.BILIBILI_FRAME_ORIGINS, video.NICONICO_FRAME_ORIGIN]);
    for (const origin of csp['frame-src'].slice(1)) assert.ok(allowed.has(origin), origin);
    assert.deepEqual(csp['default-src'], ["'none'"]);
    assert.deepEqual(csp['connect-src'], ["'self'", 'https://lrclib.net']);
    assert.deepEqual(csp['frame-ancestors'], ["'none'"]);
  }
  // Every other page keeps its policy: no video host anywhere else.
  const rest = headers.split('\n').filter(line => line.includes('Content-Security-Policy:') && /youtube|bilibili|nicovideo/.test(line));
  assert.equal(rest.length, 2);
  assert.doesNotMatch(policy('/*')['script-src'].join(' '), /https:/);
  assert.equal(policy('/*')['frame-src'], undefined);
});

test('the editor HTML defers platform requests until the chart and video have been selected', () => {
  const root = makeRepo({});
  const out = path.join(root, '_site');
  buildSite(root, out);
  const page = fs.readFileSync(path.join(out, 'editor', 'index.html'), 'utf8');
  assert.doesNotMatch(page, /<iframe|<script[^>]+src="https?:|rel="preconnect"|rel="dns-prefetch"|rel="preload"/i);
  assert.doesNotMatch(page, /youtube\.com\/(?:embed|iframe_api)|player\.bilibili\.com/);
  // The only address of YouTube's script is in the module that loads it on request.
  const loader = fs.readFileSync(path.join(out, 'editor', 'youtube.js'), 'utf8');
  assert.match(loader, /const API_SRC = 'https:\/\/www\.youtube\.com\/iframe_api';/);
  for (const file of [...builtEditorAppFiles(out), 'timesource.js', 'dom.js', 'submission.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(out, 'editor', file), 'utf8'), /https:\/\/(?:www\.)?youtube\.com\/(?:embed|iframe_api)|https:\/\/player\.bilibili\.com/, file);
  }
});

test('a click on a card reaches the editor only through this tab’s session storage, read once, never through the address', () => {
  const root = makeRepo({});
  const out = path.join(root, '_site');
  buildSite(root, out);
  const browse = fs.readFileSync(path.join(out, 'browse.js'), 'utf8');
  const app = builtEditorApp(out);
  // The home page writes the intent to session storage only, and builds no address of its own.
  assert.match(browse, /sessionStorage\.setItem\(B\.PLAY_KEY, /);
  // Every other click first drops a choice an earlier click left behind.
  assert.match(browse, /document\.addEventListener\('click', event => \{\n\s*dropIntent\(\);/);
  assert.doesNotMatch(browse, /localStorage\.setItem\(B\.PLAY_KEY|location\.(?:href|assign|replace)|searchParams\.set|history\.(?:push|replace)State/);
  // The editor takes it out before anything else and checks it against the file it opened.
  const read = app.indexOf('sessionStorage.getItem(lib.browse.PLAY_KEY)');
  const removed = app.indexOf('sessionStorage.removeItem(lib.browse.PLAY_KEY)');
  assert.ok(read > 0 && removed > read && removed < app.indexOf('async function start()'));
  assert.match(app, /lib\.browse\.acceptIntent\(playIntent, wanted, fileVideos\(\), arrivedAt\)/);
  assert.equal((app.match(/browse\.PLAY_KEY/g) || []).length, 2);
});

test('the privacy page says which services are reached and links the terms YouTube asks for', () => {
  const root = makeRepo({});
  const out = path.join(root, '_site');
  buildSite(root, out);
  const page = fs.readFileSync(path.join(out, 'privacy', 'index.html'), 'utf8');
  assert.match(page, /YouTube API Services/);
  assert.match(page, /href="https:\/\/www\.youtube\.com\/t\/terms"/);
  assert.match(page, /href="https:\/\/policies\.google\.com\/privacy"/);
  for (const name of ['LRCLIB', 'Cloudflare', 'Turnstile', 'Bilibili']) assert.ok(page.includes(name), name);
  // Only the language script, which runs before anything is drawn; no script of the page's own.
  assert.deepEqual([...page.matchAll(/<script[^>]* src="([^"?]+)/g)].map(match => match[1]), ['/locale.js','/locale-ready.js']);
  // Reachable from every page, and from where the video is loaded.
  assert.match(fs.readFileSync(path.join(out, 'index.html'), 'utf8').replace(/ data-cb=\"\d+\"/g, ''), /<a href="\/privacy\/">Privacy<\/a>/);
  const editor = fs.readFileSync(path.join(out, 'editor', 'index.html'), 'utf8');
  assert.match(editor, /id="more-menu"[^]*?href="\/privacy\/"/);
  assert.doesNotMatch(editor, /youtube\.com\/t\/terms|policies\.google\.com/);
  assert.match(page, /automatically connects/);
  assert.match(page, /niconico/);
});

test('隐私说明写明本地音频例外及其他服务的连接时机', () => {
  const terms = {
    'zh-Hans': [/本地音频/, /查找歌词/, /人机验证/],
    en: [/local audio/i, /lyric search/i, /verification/i],
    ja: [/音声/, /歌詞検索/, /認証/],
    ko: [/오디오/, /가사 검색/, /인증/],
  };
  for (const [locale, patterns] of Object.entries(terms)) {
    const entry = require('../i18n/' + locale + '/site.json').messages['site.privacy.intro'];
    for (const pattern of patterns) assert.match(entry.text || entry, pattern, locale);
  }
});

test('隐私页合并托管与验证，公开内容链接到现有投稿说明', () => {
  const root = makeRepo({}), out = path.join(root, '_site');
  buildSite(root, out);
  const page = fs.readFileSync(path.join(out, 'privacy/index.html'), 'utf8');
  const services = page.split('<section aria-labelledby="privacy-third">')[1].split('</section>')[0];
  assert.equal((services.match(/Cloudflare/g) || []).length, 1);
  assert.match(services, /Cloudflare[^]*Turnstile/);
  assert.match(services, /Bilibili’s embedded player/);
  assert.match(services, /niconico’s embedded player/);
  assert.match(services, /YouTube’s image servers/);
  assert.match(services, /CheerBook does not send cheer content to video sites\.<\/p>$/);
  const target = page.match(/aria-labelledby="privacy-public"[^]*?<a href="([^"]+)"/)[1];
  const [route, id] = target.split('#');
  assert.equal(route, '/guide/');
  const guide = fs.readFileSync(path.join(out, route, 'index.html'), 'utf8');
  assert.ok(id && guide.includes('id="' + id + '"'));
  // The submission panel asks for agreement to this page alone, so what a submission makes public is told here:
  // the public record, what an edit keeps, and what the lyrics check sends where.
  const section = name => guide.split(`<section aria-labelledby="${name}">`)[1]?.split('</section>')[0] || '';
  assert.equal(id, 'guide-public');
  assert.match(section('guide-public'), /GitHub[^]*<a href="\/takedown\/"/);
  assert.equal((section('guide-public').match(/<p>/g) || []).length, 2);
  assert.match(section('guide-review'), /LRCLIB/);
});

test('README 说明打开带视频的应援会直接连接视频网站', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.match(readme, /打开带视频的应援.{0,24}直接连接/);
  assert.doesNotMatch(readme, /点“加载视频”之后才连接视频网站|不贴链接就不会连接它们|别人点“加载视频”/);
});

test('every page and script asks for the scripts and styles of its own build, by one version', () => {
  const root = makeRepo({});
  const out = path.join(root, '_site');
  buildSite(root, out);
  const texts = ['index.html', 'mix/index.html', '404.html', 'privacy/index.html', 'editor/index.html', 'editor/mix/index.html', 'submit/index.html',
    ...fs.readdirSync(path.join(out, 'editor')).filter(file => file.endsWith('.js')).map(file => 'editor/' + file), 'submit/embed.js', 'browse.js']
    .map(file => [file, fs.readFileSync(path.join(out, file), 'utf8')]);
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
        .filter(link => link.rel.includes('stylesheet')).map(link => link.url);
      assert.deepEqual(sheets.map(sheet => sheet.pathname), ['/tokens.css', '/components.css', dedicated[file]], file);
      for (const sheet of sheets) {
        assert.ok(fs.existsSync(path.join(out, sheet.pathname)), sheet.pathname);
        versions.add(sheet.search);
        assert.equal(sheet.origin, 'https://example.com', file);
        assert.match(sheet.searchParams.get('v') || '', /^[0-9a-f]{10}$/, file);
      }
    }
    // The generated scripts can refer to other versioned resources as well.
    for (const [, address, version] of text.matchAll(/["'](\/(?:(?:editor|submit)\/[A-Za-z0-9._-]+|tokens|components|home|information|mix-library|app|browse|browse-lib|i18n-lib)\.(?:js|css))(\?v=[0-9a-f]{10})?["']/g)) {
      assert.ok(version, `${file} names ${address} without a version`);
      versions.add(version);
      named++;
      assert.ok(fs.existsSync(path.join(out, address)), address);
    }
  }
  assert.ok(named >= 12, String(named));
  assert.equal(versions.size, 1);
  // The scripts import each other and start the analysis worker by versioned addresses too.
  const app = builtEditorApp(out);
  const [version] = versions;
  for (const name of ['lib', 'dom', 'submission', 'timesource', 'youtube']) assert.ok(app.includes(`from '/editor/${name}.js${version}'`), name);
  assert.ok(app.includes(`new Worker('/editor/analysis-worker.js${version}'`));
  // A change to any of them is a new version; the same sources always give the same one.
  const again = path.join(root, '_again');
  buildSite(root, again);
  assert.ok(fs.readFileSync(path.join(again, 'editor', 'index.html'), 'utf8').includes(version));
  fs.appendFileSync(path.join(root, 'site', 'editor', 'dom.js'), '\n// changed\n');
  const changed = path.join(root, '_changed');
  buildSite(root, changed);
  const changedPage = fs.readFileSync(path.join(changed, 'editor', 'index.html'), 'utf8');
  assert.ok(!changedPage.includes(version));
  // Every published stylesheet participates in the same build version, including assets used only on the home page.
  const readVersions = () => texts.filter(([file]) => file.endsWith('.html')).flatMap(([file]) =>
    pageLinks(fs.readFileSync(path.join(changed, file), 'utf8'), 'https://example.com/' + file)
      .filter(link => link.rel.includes('stylesheet')).map(link => link.url.searchParams.get('v')));
  for (const stylesheet of ['tokens.css', 'components.css', 'home.css', 'information.css', 'mix-library.css', 'editor/mix.css', 'submit/embed.css']) {
    const previousVersions = new Set(readVersions());
    fs.appendFileSync(path.join(root, 'site', stylesheet), '\n/* changed */\n');
    buildSite(root, changed);
    const updatedVersions = new Set(readVersions());
    assert.equal(updatedVersions.size, 1, stylesheet);
    for (const hash of updatedVersions) assert.ok(hash && !previousVersions.has(hash), stylesheet);
  }
});
