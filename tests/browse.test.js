'use strict'; // lib/browse.js: the home page's video cards, cover images and one-click play intent. Synthetic data only.
const { cue, suite, assert, expectAll } = require('./helpers.cjs'),
  B = require('../lib/browse');
const YT = cue.youtube('Synth0Video', 2, 'mv'),
  YT2 = cue.youtube('Synth1Video', -1.5);
const BL = { platform: 'bilibili', id: 'BV1Fa4y1z7Qx', page: 2, start: 26.7, kind: 'live' };
const PATH = 'cheers/合成组合/合成曲目/甲.cheer.json',
  NOW = 1_800_000_000_000;
suite
  .rows(
    'changing songs replaces every previous file parameter and preserves literal path characters',
    () => ['合成 #1', '100%', '%2F', '%2520', 'a+b&c=d?', 'e\u0301', '🟨'],
    title => {
      const file = 'cheers/Group/' + title + '/one.cheer.json',
        search = B.editorSearch(file, '?cheer=old&view=wide&cheer=other');
      const params = new URLSearchParams(search),
        { path, wanted } = B.editorLocation(search);
      expectAll.equal(path, file).deepEqual(params.getAll('cheer'), [wanted]).equal(params.get('view'), 'wide');
    }
  )
  .test('a card lists only the videos the site can play, down to the format’s fields', () => {
    const videos = [
      YT,
      { platform: 'vimeo', id: '123' },
      cue.youtube('bad'),
      { ...BL, url: 'https://example.com/x' },
      cue.bilibili('BV1Fa4y1z7Qx'),
    ];
    assert.deepEqual(B.cardVideos(videos), [
      { platform: 'youtube', id: 'Synth0Video', start: 2, kind: 'mv' },
      { platform: 'bilibili', id: 'BV1Fa4y1z7Qx', page: 2, start: 26.7, kind: 'live' },
      { platform: 'bilibili', id: 'BV1Fa4y1z7Qx', start: 0 },
    ]);
    assert.deepEqual(B.cardVideos(undefined), []);
    assert.deepEqual(B.cardVideos([{ ...YT, kind: 'trailer', start: 'x' }]), [
      { platform: 'youtube', id: 'Synth0Video', start: 0 },
    ]);
  })
  .from(
    'a card keeps a niconico video as niconico, in the file’s order with the others',
    () => cue.niconico('sm9', 3, 'mv'),
    NICO => {
      assert.deepEqual(B.cardVideos([NICO, YT]), [
        { platform: 'niconico', id: 'sm9', start: 3, kind: 'mv' },
        { platform: 'youtube', id: 'Synth0Video', start: 2, kind: 'mv' },
      ]);
      assert.deepEqual(B.videoLabels(B.cardVideos([NICO, YT])), ['niconico · MV', 'YouTube · MV']);
      assert.equal(B.linkLabel({ ok: true, platform: 'niconico', id: 'sm9', start: null }), 'niconico');
      const intent = B.playIntent(PATH, B.cardVideos([NICO, YT])[0], NOW);
      assert.deepEqual(
        intent,
        { path: PATH, platform: 'niconico', id: 'sm9', at: NOW },
        'A cover click selects the intended file and video'
      );
      assert.deepEqual(B.acceptIntent(JSON.stringify(intent), PATH, [NICO, YT], NOW + 1), {
        index: 0,
        explicit: false,
      });
    }
  )
  .test('a video is named by its site first, then its kind', () => {
    expectAll
      .equal(B.videoLabel(YT), 'YouTube · MV')
      .equal(B.videoLabel(BL), 'Bilibili P2 · 现场')
      .equal(B.videoLabel(YT2), 'YouTube');
    assert.equal(B.videoLabel({ platform: 'other' }), '');
    assert.deepEqual(
      B.videoLabels([YT2, cue.bilibili('BV1Fa4y1z7Qx'), YT, cue.bilibili('BV1xx411c7mD')]),
      ['YouTube', 'Bilibili 1', 'YouTube · MV', 'Bilibili 2'],
      'Number identical labels in file order'
    );
  })
  .test(
    'one click plays what the editor would offer first: the listener’s own choice, the file’s video used last, or the file’s first',
    () => {
      const videos = B.cardVideos([YT, BL, YT2]);
      expectAll.deepEqual(B.cardChoice(videos, null), { index: 0 }).equal(B.cardChoice([], null), null);
      const record = {
        link: { ok: true, platform: 'bilibili', bvid: 'BV1Fa4y1z7Qx', aid: null, page: 2, start: 26 },
        songStart: 26.7,
        custom: false,
        at: 1,
      };
      assert.deepEqual(
        B.cardChoice(videos, record),
        { index: 1 },
        'Bilibili at the saved file start still belongs to the file'
      );
      const own = { ...record, songStart: 27, custom: true };
      assert.deepEqual(
        B.cardChoice(videos, own),
        { own: true, link: own.link },
        'A listener’s adjusted start takes priority over the file'
      );
      assert.equal(B.linkLabel(own.link), 'Bilibili');
      const pasted = { link: { ok: true, platform: 'youtube', id: 'Synth9Video', start: null }, offset: 4, at: 2 };
      assert.deepEqual(
        B.cardChoice(videos, pasted),
        { own: true, link: pasted.link },
        'A link pasted by the listener remains their own choice'
      );
      assert.deepEqual(
        B.cardChoice(videos, { link: { ok: true, platform: 'youtube', id: 'bad' }, custom: true }),
        { index: 0 },
        'Ignore invalid links'
      );
      assert.deepEqual(B.cardChoice(videos, { link: 'broken' }), { index: 0 });
    }
  )
  .from(
    'the saved record is found by the file’s path, never by an inherited key',
    () => ({ link: cue.youtube('Synth0Video') }),
    record => {
      expectAll
        .equal(B.savedRecord({ [PATH]: record }, PATH), record)
        .equal(B.savedRecord({ [PATH]: record }, 'cheers/x.cheer.json'), null);
      expectAll
        .equal(B.savedRecord({}, 'constructor'), null)
        .equal(B.savedRecord({ [PATH]: { link: null } }, PATH), null)
        .equal(B.savedRecord(null, PATH), null);
    }
  )
  .from(
    'covers come only from YouTube’s image host, built from a checked id',
    () => B.coverImage(YT),
    cover => {
      const base = 'https://i.ytimg.com/vi/Synth0Video/';
      assert.equal(cover.src, base + 'mqdefault.jpg');
      assert.deepEqual(
        cover.candidates.map(({ src, width }) => [src.slice(base.length), width]),
        [
          ['mqdefault.jpg', 320],
          ['hqdefault.jpg', 480],
          ['sddefault.jpg', 640],
          ['maxresdefault.jpg', 1280],
        ]
      );
      assert.equal(cover.srcset, cover.candidates.map(({ src, width }) => `${src} ${width}w`).join(', '));
      expectAll.deepEqual(B.COVER_ORIGINS, ['https://i.ytimg.com']).equal(B.coverImage(BL), null);
      for (const id of ['Synth0Vide/', '../../a/b?c', 'Synth0Video"', 'x'])
        assert.equal(B.coverImage(cue.youtube(id)), null, id);
      for (const video of [B.coverImage(YT)])
        for (const url of [video.src, ...video.srcset.split(', ').map(part => part.split(' ')[0])])
          assert.equal(new URL(url).origin, B.COVER_ORIGINS[0]);
    }
  )
  .from(
    'the cover follows the card’s current choice, including a saved video from another platform',
    () => [YT, BL],
    files => {
      const selected = record => {
        const choice = B.cardChoice(files, record);
        return B.coverImage(choice.own ? choice.link : files[choice.index]);
      };
      assert.equal(selected(null).src, B.coverImage(YT).src);
      const video = require('../lib/video'),
        saved = entry => ({ link: video.linkFromFile(entry), custom: true });
      expectAll
        .equal(selected(saved(YT2)).src, B.coverImage(YT2).src)
        .equal(selected(saved(BL)), null)
        .equal(selected(saved(cue.niconico('sm12345'))), null);
      expectAll.equal(B.coverImage({ platform: 'niconico', id: 'sm12345' }), null).equal(B.coverImage(null), null);
    }
  )
  .from(
    'a click’s intent opens exactly that video of exactly that file, once and soon',
    () => [YT, BL, YT2],
    videos => {
      const intent = B.playIntent('/' + PATH, BL, NOW);
      assert.deepEqual(intent, { path: '/' + PATH, platform: 'bilibili', id: 'BV1Fa4y1z7Qx', page: 2, at: NOW });
      const raw = JSON.stringify(intent);
      assert.deepEqual(B.acceptIntent(raw, '/' + PATH, videos, NOW + 1500), { index: 1, explicit: false });
      // Picked by name under "其他视频" rather than by clicking the cover.
      assert.deepEqual(
        B.acceptIntent(JSON.stringify(B.playIntent('/' + PATH, YT2, NOW, true)), '/' + PATH, videos, NOW),
        { index: 2, explicit: true }
      );
      assert.deepEqual(B.acceptIntent(JSON.stringify(B.playIntent('/' + PATH, 'own', NOW)), '/' + PATH, videos, NOW), {
        own: true,
      });
      assert.equal(B.acceptIntent(raw, '/cheers/其他/曲/乙.cheer.json', videos, NOW), null); // Reject wrong files or videos and stale or future timestamps.
      expectAll
        .equal(B.acceptIntent(raw, '/' + PATH, videos, NOW + B.PLAY_TTL + 1), null)
        .equal(B.acceptIntent(raw, '/' + PATH, videos, NOW - 1), null);
      expectAll
        .equal(B.acceptIntent(raw, '/' + PATH, [YT, { ...BL, page: 3 }], NOW), null)
        .equal(B.acceptIntent(raw, '/' + PATH, [], NOW), null);
    }
  )
  .test('an intent for the longest paths the library accepts still fits', () => {
    const long =
      '/' +
      ['cheers', '合'.repeat(100), '曲'.repeat(100), '作'.repeat(100) + '.cheer.json']
        .map(encodeURIComponent)
        .join('/');
    const raw = JSON.stringify(B.playIntent(long, BL, NOW));
    assert.ok(raw.length > 2000 && raw.length < B.MAX_INTENT, String(raw.length));
    assert.deepEqual(B.acceptIntent(raw, long, [BL], NOW), { index: 0, explicit: false });
  })
  .from(
    'nothing but a well-formed intent is accepted',
    () => [YT],
    videos => {
      [
        null,
        '',
        'x',
        '[]',
        'null',
        '{}',
        JSON.stringify({ path: '/' + PATH, platform: 'youtube', id: 'Synth0Video' }),
        JSON.stringify({ path: '/' + PATH, platform: 'youtube', id: 'Synth0Video', at: 'soon' }),
        JSON.stringify({ path: '/' + PATH, platform: 'youtube', id: 'Synth0Video', at: String(NOW) }),
        JSON.stringify({ path: '/' + PATH, platform: 'youtube', id: 'Synth0Video', at: [NOW] }),
        JSON.stringify({ path: '/' + PATH, own: 'yes', at: NOW }),
        JSON.stringify({ path: '/' + PATH, platform: 'youtube', id: 'javascript:1', at: NOW }),
        'x'.repeat(B.MAX_INTENT + 1),
      ].forEach(raw => assert.equal(B.acceptIntent(raw, '/' + PATH, videos, NOW), null, String(raw).slice(0, 40)));
      expectAll
        .equal(B.playIntent('', YT, NOW), null)
        .equal(B.playIntent('/' + PATH, cue.youtube('bad'), NOW), null)
        .equal(B.playIntent('/' + PATH, YT, NaN), null);
    }
  )
  .test('the home page finds the record under the key the editor keeps it under', () => {
    assert.equal(B.recordKey(PATH, { title: '合成曲目', artist: '合成组合' }), PATH);
    // Literal # and ? belong to the repository name.
    assert.equal(
      B.recordKey('cheers/合成组合/合成曲#1/甲.cheer.json', { title: '合成曲#1', artist: '合成组合' }),
      'cheers/合成组合/合成曲#1/甲.cheer.json'
    );
    assert.equal(B.recordKey('cheers/a/b?/c.cheer.json', { title: 'b?' }), 'cheers/a/b?/c.cheer.json');
  })
  .from(
    'an intent counts only on the navigation from the home page',
    () => 'https://cheerbook.example.com',
    origin => {
      expectAll.equal(B.fromHome(origin + '/', origin), true).equal(B.fromHome(origin + '/index.html', origin), true);
      for (const referrer of [
        '',
        origin + '/mix/',
        origin + '/editor/',
        'https://example.com/',
        'not a url',
        undefined,
      ])
        assert.equal(B.fromHome(referrer, origin), false, String(referrer));
      // The home page in every language counts; other pages under a language prefix do not.
      for (const home of ['/ja/', '/en/', '/ko/', '/ja/index.html', '/en/index.html', '/ko/index.html'])
        assert.equal(B.fromHome(origin + home, origin), true, home);
      for (const other of [
        '/ja',
        '/fr/',
        '/ja/editor/',
        '/ja/mix/',
        '/ja/ja/',
        '/zh-Hans/',
        '/index.htm',
        'https://example.com/ja/',
      ])
        assert.equal(B.fromHome(other.startsWith('http') ? other : origin + other, origin), false, other);
    }
  )
  .test('the editor and home find both the source path and the previous song-key video', () => {
    const path = 'cheers/Group/Song#/V.cheer.json',
      song = { artist: 'Group', title: 'Song#' };
    const old = { link: cue.youtube('Synth0Video') },
      newer = { link: cue.youtube('SynthCover1') },
      store = { 'Group\nSong#': old };
    assert.equal(B.savedRecord(store, path, song), old);
    store[path] = newer;
    assert.equal(B.savedRecord(store, path, song), newer);
  })
  .from(
    'homepage lookup and editor history cleanup use the same readable video records',
    () => ({ link: cue.youtube('Synth0Video'), at: 5 }),
    valid => {
      const old = { link: cue.youtube('SynthCover1') },
        history = { empty: {}, missing: { link: null }, valid, old };
      assert.deepEqual(B.cleanVideoHistory(history), { valid, old: { ...old, at: 0 } });
      Object.keys(history).forEach(key =>
        assert.equal(
          B.savedRecord(history, key),
          Object.hasOwn(B.cleanVideoHistory(history), key) ? history[key] : null
        )
      );
    }
  )
  .from(
    'a plain library path never borrows the video chosen for a local file of the same song',
    () => ({ artist: 'Group', title: 'Song' }),
    song => {
      const local = { link: cue.youtube('Synth0Video'), at: 9 };
      assert.equal(B.savedRecord({ 'Group\nSong': local }, 'cheers/Group/Song/V.cheer.json', song), null);
      assert.equal(B.savedRecord({ 'Group\nSong': local }, null, song), local);
    }
  );
