'use strict';
// The short share link of a cheer file (/s/<id>/, tools/share-page.js): its id, its page, the index
// field the editor reads, and the "复制链接" buttons the pages carry. Throw-away libraries, synthetic data.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('../tools/build-site');
const SP = require('../tools/share-page');
const P = require('../tools/build-pages');
const { shareId, buildIndex, expectedFolder } = require('../lib/library');

const ROOT = path.join(__dirname, '..');

function makeRepo(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-share-'));
  for (const dir of ['spec', 'site', 'lib', 'i18n']) fs.cpSync(path.join(ROOT, dir), path.join(root, dir), { recursive: true });
  fs.mkdirSync(path.join(root, 'cheers'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), JSON.stringify(content, null, 2) + '\n');
  }
  return root;
}
function chart(song, author, extra = {}) {
  return {
    format: 'liveglow-cheer', version: 1, song,
    events: [{ start: 1, end: 2, kind: 'note', text: '举灯' }],
    credits: { authors: [{ name: author }], permission: 'original' },
    ...extra,
  };
}
const read = (out, file) => fs.readFileSync(path.join(out, file), 'utf8').replace(/ data-cb="\d+"/g, '');
const decode = text => text.replace(/&(amp|lt|gt|quot|#39);/g, (_, entity) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[entity]);
const FILE = 'cheers/合成组合/合成之歌/合成作者.cheer.json';

test('a share id is 8 hex digits of the SHA-256 of the path, and of nothing else', () => {
  const id = shareId(FILE);
  assert.match(id, /^[0-9a-f]{8}$/);
  assert.equal(id, crypto.createHash('sha256').update(FILE, 'utf8').digest('hex').slice(0, 8));
  assert.equal(shareId(FILE), id, 'the same path gives the same id');
  assert.notEqual(shareId('cheers/合成组合/合成之歌/另一位.cheer.json'), id);
  assert.equal(SP.sharePath(FILE), `/s/${id}/`);
  assert.equal(SP.shareFile(FILE), `s/${id}/index.html`);
});

test('the id of a file stays when its content changes', () => {
  const song = { title: '合成之歌', artist: '合成组合', duration: 120 };
  const ids = [chart(song, '合成作者'), chart(song, '合成作者', { events: [{ start: 3, end: 4, kind: 'note', text: '换了' }] })].map(content => {
    const out = path.join(makeRepo({ [FILE]: content }), '_site');
    S.buildSite(path.dirname(out), out);
    const [entry] = JSON.parse(read(out, 'index.json')).cheers;
    return [entry.share, entry.sha256];
  });
  assert.equal(ids[0][0], ids[1][0]);
  assert.notEqual(ids[0][1], ids[1][1]);
});

test('two files with one id stop the build, naming both', () => {
  const entries = [{ path: 'cheers/A/S/one.cheer.json' }, { path: 'cheers/A/S/two.cheer.json' }];
  assert.deepEqual([...SP.shareIds(entries)], entries.map(entry => [entry.path, shareId(entry.path)]));
  // The same path twice is one file, not a collision.
  assert.equal(SP.shareIds([entries[0], entries[0]]).size, 1);
  // a real 32-bit collision cannot be made by hand, so the hash is stood in for while the check runs.
  const real = crypto.createHash;
  crypto.createHash = () => ({ update() { return this; }, digest: () => '0123abcd'.padEnd(64, '0') });
  try {
    assert.throws(() => SP.shareIds(entries), error => /\/s\/0123abcd\//.test(error.message) && error.message.includes('one.cheer.json') && error.message.includes('two.cheer.json'));
  } finally { crypto.createHash = real; }
});

test('index.json gives every cheer its share id', () => {
  const index = buildIndex([{ path: FILE, sha256: 'a'.repeat(64) }]);
  assert.deepEqual(index.cheers, [{ path: FILE, sha256: 'a'.repeat(64), share: shareId(FILE) }]);
  const second = 'cheers/合成组合/乙之歌/乙.cheer.json';
  const out = path.join(makeRepo({
    [FILE]: chart({ title: '合成之歌', artist: '合成组合', duration: 120 }, '合成作者'),
    [second]: chart({ title: '乙之歌', artist: '合成组合', duration: 90 }, '乙'),
  }), '_site');
  S.buildSite(path.dirname(out), out);
  const built = JSON.parse(read(out, 'index.json'));
  assert.equal(built.version, 1);
  assert.deepEqual(Object.fromEntries(built.cheers.map(entry => [entry.path, entry.share])), { [FILE]: shareId(FILE), [second]: shareId(second) });
  for (const entry of built.cheers) assert.ok(fs.existsSync(path.join(out, 's', entry.share, 'index.html')), entry.path);
});

test('the share page opens what the song page\'s watch link opens, and escapes what contributors wrote', () => {
  const title = '<b>合成</b> & "引号" \'曲\'', artist = '合成<i>组合';
  const root = makeRepo({});
  // The folder the library expects for this song, whatever it is.
  const folder = expectedFolder({ title, artist });
  const real = `${folder}/合成作者.cheer.json`;
  fs.mkdirSync(path.join(root, folder), { recursive: true });
  fs.writeFileSync(path.join(root, real), JSON.stringify(chart({ title, artist, duration: 100 }, '合成作者')));
  const out = path.join(root, '_site');
  S.buildSite(root, out);
  const id = shareId(real);
  const page = read(out, `s/${id}/index.html`);
  // Nothing a contributor wrote reaches the page as markup.
  assert.doesNotMatch(page, /<b>|<i>|"引号"/);
  assert.ok(page.includes('&lt;b&gt;合成&lt;/b&gt; &amp; &quot;引号&quot; &#39;曲&#39;'));
  const head = name => decode(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)">`).exec(page)[1]);
  assert.equal(head('og:title'), `${title} · ${artist}`);
  assert.equal(decode(/<title>([^<]*)<\/title>/.exec(page)[1]), `${title} · ${artist}`);
  assert.equal(head('og:type'), 'website');
  assert.equal(head('og:url'), `${S.SITE_ORIGIN}/s/${id}/`);
  assert.ok(head('og:description').length > 0 && head('og:description').length < 80);
  assert.equal(head('robots'), 'noindex');
  // The song page, its watch link, and the share page's two ways there (the refresh and the plain link).
  const index = JSON.parse(read(out, 'index.json'));
  assert.equal(index.cheers[0].share, id);
  const songs = fs.readdirSync(path.join(out, 'songs'), { recursive: true }).filter(name => name.endsWith('index.html'));
  assert.equal(songs.length, 1);
  const song = read(out, path.join('songs', songs[0]));
  const watch = decode(/<a class="button primary" href="([^"]*)">/.exec(song)[1]);
  assert.equal(watch, P.watchHref(real, 'zh-Hans'));
  assert.equal(new URLSearchParams(watch.split('?')[1]).get('cheer'), '/' + real.split('/').map(encodeURIComponent).join('/'));
  assert.equal(new URL(watch, S.SITE_ORIGIN).searchParams.has('original'), false);
  const published = watch + '&original';
  assert.equal(decode(/<meta http-equiv="refresh" content="0; url=([^"]*)">/.exec(page)[1]), published);
  assert.equal(decode(/<a class="button primary" href="([^"]*)">/.exec(page)[1]), published);
  const canonical = decode(/<link rel="canonical" href="([^"]*)">/.exec(page)[1]);
  assert.equal(canonical, S.SITE_ORIGIN + '/' + path.join('songs', songs[0]).split(path.sep).slice(0, -1).map(encodeURIComponent).join('/') + '/');
  // No inline script or style, and it is not in the sitemap.
  assert.doesNotMatch(page, /<script(?![^>]* src=)|<style|\sstyle=|\son[a-z]+=/);
  assert.doesNotMatch(read(out, 'sitemap.xml'), /\/s\//);
  // The song page and the home page's card carry the copy button with the same short link, and its script.
  for (const [name, html] of [['song', song], ['home', read(out, 'index.html')]]) {
    assert.match(html, new RegExp(`<button type="button" class="share-copy" data-share-link="/s/${id}/" data-failed-label="[^"]+" hidden><span data-share-idle>[^<]+</span><span data-share-done hidden>[^<]+</span></button><span class="visually-hidden" role="status" aria-live="polite" data-share-status></span>`), name);
    assert.match(html, /<script src="\/share\.js\?v=[0-9a-f]{10}" defer><\/script>/, name);
  }
});

test('the share pages need no rule of their own in _headers', () => {
  assert.doesNotMatch(S.headersFor(), /^\/s\//m);
});

test('a chart typed back to what the file says is that file again, by content though not by identity', () => {
  // The editor offers "复制链接" only for the chart as opened (site/editor/app.js, sourceUnchanged):
  // undo gives the opened object back; an edit made back by hand gives an equal chart in a new object.
  const E = require('../lib/editor');
  const editor = new E.CheerEditor(E.newChart({ title: '合成之歌', artist: '合成组合', duration: 200 }, 'Fixture Maker'));
  const opened = editor.chart;
  editor.edit(chart => { chart.song.title = '合成之歌（改）'; });
  assert.notEqual(editor.chart, opened);
  assert.equal(E.same(opened, editor.chart), false);
  editor.edit(chart => { chart.song.title = '合成之歌'; });
  assert.notEqual(editor.chart, opened);
  assert.equal(E.same(opened, editor.chart), true);
  editor.undo(); editor.undo();
  assert.equal(editor.chart, opened);
});

test('the copy button keeps the wider of its two labels in place, and the editor shows a refused link in a field', () => {
  const css = fs.readFileSync(path.join(ROOT, 'site/components.css'), 'utf8');
  assert.match(css, /\.share-copy > span \{ grid-area: 1 \/ 1; \}/);
  assert.match(css, /\.share-copy > span\[hidden\] \{ display: block !important; visibility: hidden; \}/);
  const page = fs.readFileSync(path.join(ROOT, 'site/editor/page.html'), 'utf8');
  assert.match(page, /<dialog class="dialog" id="link-dialog"[^]*?<input id="link-field" type="text" readonly[^]*?<\/dialog>/);
});
