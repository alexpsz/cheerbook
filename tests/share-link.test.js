'use strict'; // Test a published file's short link from identifier generation through navigation.
const {
  cue,
  suite,
  assert,
  expectAll,
  makeRepo,
  builtSite,
  chart,
  read,
  repoText,
  existsAt,
  fs,
  path,
} = require('./helpers.cjs');
const crypto = require('node:crypto'),
  S = require('../tools/build-site'),
  SP = require('../tools/share-page'),
  P = require('../tools/build-pages');
const { shareId, buildIndex, expectedFolder } = require('../lib/library'),
  { flat } = require('./fixtures/source.cjs');
const { cssQuotes } = require('../tools/check-styles');
const decode = text =>
  text.replace(
    /&(amp|lt|gt|quot|#39);/g,
    (_, entity) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[entity]
  );
const FILE = 'cheers/合成组合/合成之歌/合成作者.cheer.json';
suite
  .from(
    'a share id is 8 hex digits of the SHA-256 of the path, and of nothing else',
    () => shareId(FILE),
    id => {
      expectAll
        .match(id, /^[0-9a-f]{8}$/)
        .equal(id, crypto.createHash('sha256').update(FILE, 'utf8').digest('hex').slice(0, 8));
      expectAll
        .equal(shareId(FILE), id, 'the same path gives the same id')
        .notEqual(shareId('cheers/合成组合/合成之歌/另一位.cheer.json'), id);
      expectAll.equal(SP.sharePath(FILE), `/s/${id}/`).equal(SP.shareFile(FILE), `s/${id}/index.html`);
    }
  )
  .from(
    'the id of a file stays when its content changes',
    () => cue.song(120, '合成之歌', '合成组合'),
    song => {
      const ids = [chart(song, '合成作者'), chart(song, '合成作者', { events: [cue.note(3, 4, '换了')] })].map(
        content => {
          const { out } = builtSite({ [FILE]: content }),
            [entry] = JSON.parse(read(out, 'index.json')).cheers;
          return [entry.share, entry.sha256];
        }
      );
      expectAll.equal(ids[0][0], ids[1][0]).notEqual(ids[0][1], ids[1][1]);
    }
  )
  .from(
    'two files with one id stop the build, naming both',
    () => [{ path: 'cheers/A/S/one.cheer.json' }, { path: 'cheers/A/S/two.cheer.json' }],
    (entries, t) => {
      assert.deepEqual(
        [...SP.shareIds(entries)],
        entries.map(entry => [entry.path, shareId(entry.path)])
      );
      assert.equal(SP.shareIds([entries[0], entries[0]]).size, 1, 'Count repeated paths as one file');
      const pair = [3058, 29046].map(id => ({ path: 'cheers/A/S/' + id + '.cheer.json' })); // Their paths really share the first eight digits.
      assert.throws(() => SP.shareIds(pair), /b0aa607c.*3058\.cheer\.json.*29046\.cheer\.json/);
      t.mock.method(crypto, 'hash', () => '0123abcd'.padEnd(64, '0'));
      assert.throws(
        () => SP.shareIds(entries),
        error =>
          /\/s\/0123abcd\//.test(error.message) &&
          error.message.includes('one.cheer.json') &&
          error.message.includes('two.cheer.json')
      );
    }
  )
  .from(
    'index.json gives every cheer its share id',
    () => buildIndex([{ path: FILE, sha256: 'a'.repeat(64) }]),
    index => {
      assert.deepEqual(index.cheers, [{ path: FILE, sha256: 'a'.repeat(64), share: shareId(FILE) }]);
      const second = 'cheers/合成组合/乙之歌/乙.cheer.json',
        { out } = builtSite({
          [FILE]: chart(cue.song(120, '合成之歌', '合成组合'), '合成作者'),
          [second]: chart(cue.song(90, '乙之歌', '合成组合'), '乙'),
        });
      const built = JSON.parse(read(out, 'index.json'));
      assert.equal(built.version, 1);
      assert.deepEqual(Object.fromEntries(built.cheers.map(entry => [entry.path, entry.share])), {
        [FILE]: shareId(FILE),
        [second]: shareId(second),
      });
      for (const entry of built.cheers) assert.ok(existsAt(out, 's', entry.share, 'index.html'), entry.path);
    }
  )
  .test("the share page opens what the song page's watch link opens, and escapes what contributors wrote", () => {
    const title = '<b>合成</b> & "引号" \'曲\'',
      artist = '合成<i>组合',
      root = makeRepo({});
    const folder = expectedFolder({ title, artist }),
      real = `${folder}/合成作者.cheer.json`; // Use the library's computed song folder.
    fs.mkdirSync(path.join(root, folder), { recursive: true });
    fs.writeFileSync(path.join(root, real), JSON.stringify(chart({ title, artist, duration: 100 }, '合成作者')));
    const out = path.join(root, '_site');
    S.buildSite(root, out);
    const id = shareId(real),
      page = read(out, `s/${id}/index.html`);
    assert.doesNotMatch(page, /<b>|<i>|"引号"/, 'Render contributor input as plain text');
    assert.ok(page.includes('&lt;b&gt;合成&lt;/b&gt; &amp; &quot;引号&quot; &#39;曲&#39;'));
    const head = name => decode(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)">`).exec(page)[1]);
    expectAll
      .equal(head('og:title'), `${title} · ${artist}`)
      .equal(decode(/<title>([^<]*)<\/title>/.exec(page)[1]), `${title} · ${artist}`);
    expectAll.equal(head('og:type'), 'website').equal(head('og:url'), `${S.SITE_ORIGIN}/s/${id}/`);
    assert.ok(head('og:description').length > 0 && head('og:description').length < 80);
    assert.equal(head('robots'), 'noindex');
    assert.equal(
      JSON.parse(read(out, 'index.json')).cheers[0].share,
      id,
      'Use a single share ID across the index and song links'
    );
    const songs = fs
      .readdirSync(path.join(out, 'songs'), { recursive: true })
      .filter(name => name.endsWith('index.html'));
    assert.equal(songs.length, 1);
    const song = read(out, path.join('songs', songs[0])),
      watch = decode(/<a class="button primary" href="([^"]*)">/.exec(song)[1]);
    assert.equal(watch, P.watchHref(real, 'zh-Hans'));
    assert.equal(
      new URLSearchParams(watch.split('?')[1]).get('cheer'),
      '/' + real.split('/').map(encodeURIComponent).join('/')
    );
    assert.equal(new URL(watch, S.SITE_ORIGIN).searchParams.has('original'), false);
    const published = watch + '&original';
    assert.equal(decode(/<meta http-equiv="refresh" content="0; url=([^"]*)">/.exec(page)[1]), published);
    assert.equal(decode(/<a class="button primary" href="([^"]*)">/.exec(page)[1]), published);
    const canonical = decode(/<link rel="canonical" href="([^"]*)">/.exec(page)[1]);
    assert.equal(
      canonical,
      S.SITE_ORIGIN +
        '/' +
        path.join('songs', songs[0]).split(path.sep).slice(0, -1).map(encodeURIComponent).join('/') +
        '/'
    );
    assert.doesNotMatch(
      page,
      /<script(?![^>]* src=)|<style|\sstyle=|\son[a-z]+=/,
      'Keep the redirect free of inline styles and scripts'
    );
    assert.doesNotMatch(read(out, 'sitemap.xml'), /\/s\//);
    for (const [name, html] of [
      ['song', song],
      ['home', read(out, 'index.html')],
    ]) {
      // Both pages need the same copy link and script.
      assert.match(
        html,
        new RegExp(
          `<button type="button" class="share-copy" data-share-link="/s/${id}/" data-failed-label="[^"]+" hidden><span data-share-idle>[^<]+</span><span data-share-done hidden>[^<]+</span></button><span class="visually-hidden" role="status" aria-live="polite" data-share-status></span>`
        ),
        name
      );
      assert.match(html, /<script src="\/share\.js\?v=[0-9a-f]{10}" defer><\/script>/, name);
    }
  })
  .test('the share pages need no rule of their own in _headers', () => assert.doesNotMatch(S.headersFor(), /^\/s\//m));
suite
  .from(
    'a chart typed back to what the file says is that file again, by content though not by identity',
    () => require('../lib/editor'),
    E => {
      const editor = new (require('../lib/editor-model').CheerEditor)(
          E.newChart(cue.song(200, '合成之歌', '合成组合'), 'Fixture Maker')
        ),
        opened = editor.chart;
      editor.edit(chart => {
        chart.song.title = '合成之歌（改）';
      });
      expectAll
        .notEqual(editor.chart, opened, 'A local edit must change chart identity before testing its share link')
        .equal(E.same(opened, editor.chart), false);
      editor.edit(chart => {
        chart.song.title = '合成之歌';
      });
      expectAll.notEqual(editor.chart, opened).equal(E.same(opened, editor.chart), true);
      editor.undo();
      editor.undo();
      assert.equal(editor.chart, opened);
    }
  )
  .test(
    'the copy button keeps the wider of its two labels in place, and the editor shows a refused link in a field',
    () => {
      const css = flat(cssQuotes(repoText('site/components.css')));
      assert.match(css, /\.share-copy > span \{ grid-area: 1 \/ 1; \}/);
      assert.match(css, /\.share-copy > span\[hidden\] \{ display: block !important; visibility: hidden; \}/);
      const page = require('./fixtures/editor-words').editorSource('page.html');
      assert.match(
        page,
        /<dialog class="dialog" id="link-dialog"[^]*?<input id="link-field" type="text" readonly[^]*?<\/dialog>/
      );
    }
  );
