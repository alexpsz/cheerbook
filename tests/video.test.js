'use strict';
const { cue, suite, checkEach, assert, expectAll } = require('./helpers.cjs');
const {
  parseVideoLink,
  videoWatchURL,
  bilibiliEmbedURL,
  YOUTUBE_FRAME_ORIGINS,
  BILIBILI_FRAME_ORIGINS,
} = require('../lib/video');
const id = 'AbCd_9-xIjK',
  bvid = 'BVaB0123XyZ9',
  youtube = { ok: true, platform: 'youtube', id, start: null };
const bilibili = { ok: true, platform: 'bilibili', bvid, aid: null, page: 1, start: null },
  unsupported = { ok: false, reason: 'unsupported' };
suite.rows(
  'YouTube forms and hosts keep only the video ID and start time',
  () => [
    ...['', 'http://', 'https://'].flatMap(scheme =>
      ['', 'www.', 'm.'].map(host => [scheme + host + 'youtube.com/watch?v=' + id, null])
    ),
    ['  HTTPS://WWW.YOUTUBE.COM:443/watch?list=example&v=' + id + '&t=83s&start=7  ', 83],
    ['youtu.be/' + id + '?t=2m3s#ignored', 123],
    ['http://youtube.com:80/shorts/' + id, null],
    ['m.youtube.com/live/' + id + '?start=1h2m3s', 3723],
    ['www.youtube-nocookie.com/embed/' + id + '?t=1m', 60],
    ['music.youtube.com/v/' + id + '?start=83', 83],
  ],
  ([input, start]) => assert.deepEqual(parseVideoLink(input), { ...youtube, start }, input)
);
suite
  .test('Bilibili preserves BV case, normalizes av digits, and reads page and time', () => {
    assert.deepEqual(parseVideoLink('www.BILIBILI.com/video/' + bvid + '/?p=002&t=83.5&from=example'), {
      ...bilibili,
      page: 2,
      start: 83,
    });
    assert.deepEqual(parseVideoLink('https://m.bilibili.com/video/aV00042?p=1000&t=1h2m3s'), {
      ...bilibili,
      bvid: null,
      aid: '42',
      page: 1000,
      start: 3723,
    });
    assert.deepEqual(parseVideoLink('http://bilibili.com/video/AV123456789012345/'), {
      ...bilibili,
      bvid: null,
      aid: '123456789012345',
    });
    for (const p of ['', '0', '-1', '1001', '1e2', '2.5', '7x'])
      assert.deepEqual(parseVideoLink('bilibili.com/video/' + bvid + '?p=' + p), bilibili);
  })
  .from(
    'times use whole seconds in range, with t taking precedence when present',
    () => ['youtube.com/watch?v=' + id, 'bilibili.com/video/' + bvid],
    ([yt, bili]) => {
      for (const [value, expected] of [
        ['0', 0],
        ['0003s', 3],
        ['24h', 86400],
        ['86400', 86400],
        ['86401', null],
        ['24h1s', null],
        ['9'.repeat(60), null],
        ['', null],
        ['-1', null],
        ['1e2', null],
        ['1s2m', null],
        ['1m2', null],
        ['%0A1', null],
        ['10s%0A', null],
      ]) {
        expectAll
          .equal(parseVideoLink(yt + '&t=' + value + '&start=7').start, expected, value)
          .equal(parseVideoLink(bili + '?t=' + value).start, expected, value);
      }
      expectAll
        .equal(parseVideoLink(yt + '&t=83.5').start, null)
        .equal(parseVideoLink(bili + '?t=0.99').start, 0)
        .equal(parseVideoLink(bili + '?start=7').start, null);
    }
  )
  .test('shorteners are recognized by exact hostname, after scheme and port checks', () => {
    for (const host of ['b23.tv', 'bili2233.cn', 'youtube.app.goo.gl', 'goo.gl', 't.co', 'bit.ly', 'tinyurl.com'])
      for (const prefix of ['', 'www.'])
        assert.deepEqual(parseVideoLink(prefix + host + '/abc'), { ok: false, reason: 'shortLink' });
    ['ftp://b23.tv/abc', 'https://b23.tv:80/abc', 'https://user:pass@b23.tv/abc', 'b23.tv.example/abc'].forEach(input =>
      assert.deepEqual(parseVideoLink(input), unsupported)
    );
  })
  .rows(
    'rejects unsupported protocols, authorities, paths, IDs and non-string inputs',
    () => [
      null,
      undefined,
      1,
      {},
      [],
      Symbol(),
      '',
      '  ',
      'not a URL',
      'javascript://youtube.com',
      ...['data:text/plain,', 'ftp://', 'https://user:pass@', 'https://name@'].map(prefix => prefix + 'youtu.be/' + id),
      'https://youtu.be:80/' + id,
      'youtube.com.evil.example/watch?v=' + id,
      'evilyoutube.com/watch?v=' + id,
      'bilibili.com.evil.example/video/' + bvid,
      'notyoutu.be/' + id,
      'youtu.be/' + id + 'Z',
      'youtu.be/' + id.slice(1),
      'youtube.com/shorts/' + id.slice(1) + '!',
      'youtube.com/watch?v=' + id + '%0A',
      'youtube.com/watch',
      'youtube.com/' + id,
      'youtu.be/live/' + id,
      'youtube.com/shorts/' + id + '/extra',
      ...[
        bvid + 'Z',
        bvid.slice(0, -1),
        bvid.slice(0, -1) + '_',
        bvid.toLowerCase(),
        'av000',
        'av',
        'av1234567890123456',
        'av12x',
        bvid + '//',
        bvid + '/../x',
        'x/%2e%2e/' + bvid,
        bvid + '%2F',
      ].map(path => 'bilibili.com/video/' + path),
      'youtu.be/x/../' + id,
      'youtu.be/' + id.slice(0, 4) + '\n' + id.slice(4),
    ],
    input => assert.deepEqual(parseVideoLink(input), unsupported, String(input))
  );
suite
  .from(
    'builders emit exact canonical URLs on the three allowed hosts',
    () => new Set(['www.youtube.com', 'www.bilibili.com', 'player.bilibili.com']),
    hosts => {
      const watch = 'https://www.bilibili.com/video/',
        player = 'https://player.bilibili.com/player.html?';
      checkEach(
        [
          ['youtu.be/' + id + '?from=example', 'https://www.youtube.com/watch?v=' + id, null],
          ['youtube.com/watch?v=' + id + '&t=0', 'https://www.youtube.com/watch?v=' + id + '&t=0s', null],
          ['youtu.be/' + id + '?t=1m', 'https://www.youtube.com/watch?v=' + id + '&t=60s', null],
          ['bilibili.com/video/' + bvid, watch + bvid + '/', player + 'bvid=' + bvid + '&p=1&autoplay=0&danmaku=0'],
          ['bilibili.com/video/av0042?t=0', watch + 'av42/?t=0', player + 'aid=42&p=1&autoplay=0&danmaku=0'],
          [
            'bilibili.com/video/av0042?p=3&t=83.5&autoplay=1',
            watch + 'av42/?p=3&t=83',
            player + 'aid=42&p=3&autoplay=0&danmaku=0&t=83',
          ],
          [
            'bilibili.com/video/' + bvid + '?p=2',
            watch + bvid + '/?p=2',
            player + 'bvid=' + bvid + '&p=2&autoplay=0&danmaku=0',
          ],
        ],
        ([input, expectedWatch, expectedEmbed]) => parseVideoLink(input),
        (link, [input, expectedWatch, expectedEmbed]) => {
          const urls = [videoWatchURL(link), bilibiliEmbedURL(link)];
          assert.deepEqual(urls, [expectedWatch, expectedEmbed]);
          for (const address of urls) if (address !== null) assert.ok(hosts.has(new URL(address).host));
        }
      );
    }
  )
  .from(
    'embed start overrides include positive seconds, omit zero and ignore invalid overrides',
    () => ({ ...bilibili, start: 4 }),
    link => {
      const base = 'https://player.bilibili.com/player.html?bvid=' + bvid + '&p=1&autoplay=0&danmaku=0';
      expectAll
        .equal(bilibiliEmbedURL(link, { start: 0 }), base)
        .equal(bilibiliEmbedURL(link, { start: 86400 }), base + '&t=86400');
      for (const start of [-1, 86401, 2.5, '2', NaN, null])
        assert.equal(bilibiliEmbedURL(link, { start }), base + '&t=4');
    }
  )
  .rows(
    'builders reject malformed parsed fields, even with a valid override',
    () => [
      null,
      undefined,
      true,
      'youtube',
      {},
      unsupported,
      { ...youtube, ok: 1 },
      { ...youtube, id: '"><script>' },
      { ...youtube, id: [id] },
      { ...youtube, start: -1 },
      { ...bilibili, page: '1&x=1' },
      { ...bilibili, page: 1001 },
      { ...bilibili, start: '1' },
      { ...bilibili, start: 86401 },
      { ...bilibili, start: undefined },
      { ...bilibili, aid: '42' },
      { ...bilibili, bvid: null },
      { ...bilibili, bvid: bvid + '/' },
      { ...bilibili, bvid: null, aid: 42 },
      { ...bilibili, bvid: null, aid: '0042' },
      { ...bilibili, bvid: null, aid: '0' },
      { ...bilibili, platform: 'example' },
      {
        get ok() {
          throw new Error();
        },
      },
    ],
    link => expectAll.equal(videoWatchURL(link), null).equal(bilibiliEmbedURL(link, { start: 1 }), null)
  )
  .test('frame origins are exact and frozen', () => {
    assert.deepEqual(YOUTUBE_FRAME_ORIGINS, ['https://www.youtube.com', 'https://www.youtube-nocookie.com']);
    assert.deepEqual(BILIBILI_FRAME_ORIGINS, ['https://player.bilibili.com', 'https://www.bilibili.com']);
    assert.ok(Object.isFrozen(YOUTUBE_FRAME_ORIGINS));
    assert.ok(Object.isFrozen(BILIBILI_FRAME_ORIGINS));
  });
const V = require('../lib/video'),
  cheer = require('../lib/cheer'); // Video entries in the cheer file.
const YT = 'Synth0Video',
  BV = 'BV1Fa4y1z7Qx';
suite
  .test('a file entry becomes a link only for ids the format allows, and back again', () => {
    assert.deepEqual(V.linkFromFile(cue.youtube(YT, 2)), { ok: true, platform: 'youtube', id: YT, start: null });
    assert.deepEqual(V.linkFromFile({ platform: 'bilibili', id: BV, page: 3 }), {
      ok: true,
      platform: 'bilibili',
      bvid: BV,
      aid: null,
      page: 3,
      start: null,
    });
    [
      null,
      {},
      cue.youtube('short'),
      cue.bilibili('av170001'),
      { platform: 'bilibili', id: BV, page: 0 },
      { platform: 'synthvid', id: 'x' },
    ].forEach(bad => assert.equal(V.linkFromFile(bad), null, JSON.stringify(bad)));
    assert.equal(
      V.videoWatchURL(V.linkFromFile({ platform: 'bilibili', id: BV, page: 2 })),
      `https://www.bilibili.com/video/${BV}/?p=2`
    );
    const yt = V.fileEntry(V.parseVideoLink('https://youtu.be/' + YT + '?t=30'), 2.04449, 'mv');
    assert.deepEqual(
      yt,
      { platform: 'youtube', id: YT, start: 2.044, kind: 'mv' },
      'The reader must accept the loaded link and song start'
    );
    assert.deepEqual(V.fileEntry(V.parseVideoLink(`https://www.bilibili.com/video/${BV}/?p=1`), -0.0001), {
      platform: 'bilibili',
      id: BV,
      start: 0,
    });
    assert.deepEqual(V.fileEntry(V.parseVideoLink(`https://www.bilibili.com/video/${BV}/?p=4`), -12.5, 'teaser'), {
      platform: 'bilibili',
      id: BV,
      page: 4,
      start: -12.5,
    });
    assert.equal(
      V.fileEntry(V.parseVideoLink('https://www.bilibili.com/video/av170001'), 0),
      null,
      'Files cannot store av numbers'
    );
    assert.equal(V.fileEntry(V.parseVideoLink('https://youtu.be/' + YT), 86400.5), null);
    assert.equal(V.fileEntry(V.parseVideoLink('https://youtu.be/' + YT), Number.NaN), null);
    const chart = {
      format: 'liveglow-cheer',
      version: 1,
      song: cue.song(100, '合成', '合成'),
      events: [],
      credits: { authors: [{ name: '合成' }], permission: 'original' },
      videos: [yt],
    };
    assert.equal(cheer.parse(Buffer.from(JSON.stringify(chart))).valid, true);
  })
  .test('writing a video replaces the same one, keeps its kind and place, and stops at four', () => {
    const a = cue.youtube(YT, 2, 'mv'),
      b = cue.bilibili(BV, 0),
      original = [a, b],
      replaced = V.withFileVideo(original, cue.youtube(YT, 2.5));
    expectAll
      .deepEqual(replaced, { videos: [{ platform: 'youtube', id: YT, start: 2.5, kind: 'mv' }, b], replaced: true })
      .deepEqual(original, [a, b]);
    assert.equal(
      V.withFileVideo(original, { platform: 'bilibili', id: BV, page: 2, start: 0 }).replaced,
      false,
      'Another part is a different video'
    );
    const full = [a, b, { platform: 'bilibili', id: BV, page: 2 }, { platform: 'bilibili', id: BV, page: 3 }];
    expectAll
      .equal(V.withFileVideo(full, cue.youtube('xx_Fake-Id9', 0)), null)
      .equal(V.withFileVideo(full, cue.youtube(YT, 9)).replaced, true);
    assert.deepEqual(V.withFileVideo(undefined, b), { videos: [b], replaced: false });
  })
  .test('a remembered video comes before the file’s only when the listener chose it', () => {
    const file = [cue.youtube(YT, 2), { platform: 'bilibili', id: BV, page: 2, start: 30 }];
    const youtube = V.parseVideoLink('https://youtu.be/' + YT),
      bilibili = V.parseVideoLink(`https://www.bilibili.com/video/${BV}/?p=2`);
    assert.equal(
      V.isCustomRecord({ link: youtube, offset: 2, marked: true }, file),
      false,
      'Old records can match the file'
    );
    assert.equal(V.isCustomRecord({ link: youtube, offset: 2.1, marked: true }, file), true);
    assert.equal(
      V.isCustomRecord({ link: youtube, offset: 0, marked: false }, file),
      false,
      'Old unmarked zero yields to the file start'
    );
    assert.equal(V.isCustomRecord({ link: youtube, offset: 0, marked: false, custom: true }, file), false);
    assert.equal(V.isCustomRecord({ link: bilibili, start: null, songStart: 0, custom: true }, file), false);
    assert.equal(V.lastFileVideo({ link: youtube, offset: 0, marked: false, custom: true }, file), 0);
    // A record written now says what it is: "归零" writes offset 0 unmarked, and it stays the listener's own.
    assert.equal(
      V.isCustomRecord({ link: youtube, offset: 0, marked: false, custom: true, v: V.RECORD_VERSION }, file),
      true
    );
    assert.equal(
      V.isCustomRecord({ link: bilibili, start: 0, songStart: 0, custom: true, v: V.RECORD_VERSION }, file),
      true
    );
    assert.equal(
      V.isCustomRecord({ link: youtube, offset: 2, marked: true, custom: false, v: V.RECORD_VERSION }, file),
      false
    );
    assert.equal(
      V.isCustomRecord({ link: youtube, offset: 0.3, marked: false, custom: true }, file),
      true,
      'Preserve old listener adjustments'
    );
    // A video the file does not have is the listener's own at any start.
    assert.equal(
      V.isCustomRecord({ link: V.parseVideoLink('https://youtu.be/xx_Fake-Id9'), offset: 0, marked: false }, file),
      true
    );
    assert.equal(V.isCustomRecord({ link: bilibili, start: 30 }, file), false);
    assert.equal(
      V.isCustomRecord({ link: V.parseVideoLink('https://youtu.be/xx_Fake-Id9'), offset: 2, marked: true }, file),
      true
    );
    assert.equal(V.isCustomRecord({ link: youtube, offset: 5, marked: true }, []), true);
    assert.equal(
      V.isCustomRecord({ link: youtube, offset: 2.1, marked: true, custom: false }, file),
      false,
      'Honor the explicit record flag'
    );
    assert.equal(V.isCustomRecord({ link: youtube, offset: 2, marked: true, custom: true }, file), true);
    expectAll
      .equal(V.isCustomRecord(null, file), false)
      .equal(V.recordStart({ link: youtube, offset: -3, marked: true }), -3);
    assert.equal(
      V.recordStart({ link: youtube, offset: 0.3, marked: false }),
      0.3,
      'Count nudges even without marking a start'
    );
    expectAll
      .equal(V.recordStart({ link: bilibili, start: 0, songStart: -4.5 }), -4.5)
      .equal(V.recordStart({ link: bilibili, start: 30 }), 30);
    expectAll.equal(V.matchesFile(youtube, 2.0004, file), true).equal(V.matchesFile(youtube, 2.001, file), false);
  })
  .test('the file’s video used last time is found again, and only that one', () => {
    const file = [cue.bilibili(BV, 0), cue.youtube(YT, 2), { platform: 'bilibili', id: BV, page: 2, start: 26.7 }];
    const youtube = V.parseVideoLink('https://youtu.be/' + YT),
      second = V.parseVideoLink(`https://www.bilibili.com/video/${BV}/?p=2`);
    assert.equal(
      V.lastFileVideo({ link: youtube, offset: 2, marked: true, custom: false, at: 1 }, file),
      1,
      'Recognize a file selection'
    );
    assert.equal(V.lastFileVideo({ link: youtube, offset: 2, marked: true }, file), 1);
    assert.equal(V.lastFileVideo({ link: second, start: 26, songStart: 26.7, custom: false }, file), 2);
    assert.equal(
      V.lastFileVideo({ link: { ...second, page: 3 }, songStart: 26.7, custom: false }, file),
      -1,
      'Distinguish Bilibili parts'
    );
    // The author moved the start since: still that video, loaded at the file's start.
    assert.equal(
      V.lastFileVideo({ link: youtube, offset: 1.5, marked: true, custom: false }, [cue.youtube(YT, 2.4)]),
      0
    );
    assert.equal(V.lastFileVideo({ link: youtube, offset: 1.5, marked: true }, [cue.youtube(YT, 2.4)]), -1); // Legacy matches require the same start.
    assert.equal(
      V.lastFileVideo({ link: youtube, offset: 2.1, marked: true, custom: true }, file),
      -1,
      'Offer listener choices separately'
    );
    assert.equal(V.lastFileVideo({ link: youtube, offset: 2.1, marked: true }, file), -1);
    // The file no longer has it, or has none; another cheer's record; nothing remembered or a broken record.
    assert.equal(
      V.lastFileVideo(
        { link: youtube, offset: 2, marked: true, custom: false },
        file.filter(video => video.platform !== 'youtube')
      ),
      -1
    );
    assert.equal(V.lastFileVideo({ link: youtube, offset: 2, custom: false }, []), -1);
    assert.equal(
      V.lastFileVideo({ link: V.parseVideoLink('https://youtu.be/xx_Fake-Id9'), offset: 2, custom: false }, file),
      -1
    );
    [
      null,
      undefined,
      'x',
      [],
      {},
      { link: null, custom: false },
      { link: { platform: 'youtube' }, custom: false },
    ].forEach(record => assert.equal(V.lastFileVideo(record, file), -1, JSON.stringify(record)));
    assert.equal(V.lastFileVideo({ link: youtube, offset: 2, custom: false }, null), -1);
  })
  .test('the start shown, remembered and written for a loaded video is the one its time runs on', () => {
    const youtube = V.parseVideoLink('https://youtu.be/' + YT),
      bilibili = V.parseVideoLink(`https://www.bilibili.com/video/${BV}/`);
    assert.equal(
      V.loadedSongStart({ mode: 'youtube', link: youtube, marked: false }, 0.3),
      0.3,
      'Count YouTube nudges even before marking'
    );
    assert.equal(V.loadedSongStart({ mode: 'youtube', link: youtube, marked: true }, -12.5), -12.5);
    assert.equal(V.loadedSongStart({ mode: 'youtube', link: youtube, loading: true }, 2), null);
    const record = { link: youtube, offset: 0.3, marked: false };
    assert.equal(V.recordStart(record), V.loadedSongStart({ mode: 'youtube', link: youtube, marked: false }, 0.3));
    assert.deepEqual(V.fileEntry(youtube, V.loadedSongStart({ mode: 'youtube', link: youtube, marked: false }, 0.3)), {
      platform: 'youtube',
      id: YT,
      start: 0.3,
    });
    assert.equal(V.matchesFile(youtube, V.recordStart(record), [cue.youtube(YT, 0.3)]), true);
    assert.equal(
      V.loadedSongStart({ mode: 'bilibili', link: bilibili, start: 30, songStart: -4.5, nudge: 0.2 }, 0),
      -4.5,
      'Keep loaded start'
    );
    expectAll
      .equal(V.loadedSongStart({ mode: 'bilibili', link: bilibili, start: 30 }, 0), 30)
      .equal(V.loadedSongStart({ mode: 'external', link: null }, 0), null);
  })
  .test('a pasted link of the file’s video keeps a start already set, unless it has its own', () => {
    const file = [cue.youtube(YT, 2), { platform: 'bilibili', id: BV, page: 2, start: 3 }],
      youtube = V.parseVideoLink('https://youtu.be/' + YT);
    const bilibili = V.parseVideoLink(`https://www.bilibili.com/video/${BV}/?p=2`),
      other = V.parseVideoLink('https://youtu.be/xx_Fake-Id9');
    assert.deepEqual(
      V.pastedVideoChoice({ link: youtube, fileVideos: file }),
      { kind: 'file', index: 0 },
      'Default to the file start'
    );
    assert.deepEqual(V.pastedVideoChoice({ link: bilibili, fileVideos: file }), { kind: 'file', index: 1 });
    assert.deepEqual(
      V.pastedVideoChoice({ link: bilibili, typedStart: 0, fileVideos: file }),
      { kind: 'plain' },
      'Use the pasted start'
    );
    assert.deepEqual(V.pastedVideoChoice({ link: bilibili, changing: true, fileVideos: file }), { kind: 'plain' });
    assert.deepEqual(V.pastedVideoChoice({ link: V.parseVideoLink(`https://youtu.be/${YT}?t=30`), fileVideos: file }), {
      kind: 'plain',
    });
    const own = { link: youtube, offset: 0, marked: false, custom: true, v: V.RECORD_VERSION };
    assert.deepEqual(
      V.pastedVideoChoice({ link: youtube, saved: own, fileVideos: file }),
      { kind: 'saved' },
      'Prefer a custom start'
    );
    assert.deepEqual(V.pastedVideoChoice({ link: youtube, saved: { ...own, custom: false }, fileVideos: file }), {
      kind: 'file',
      index: 0,
    });
    // An old record that never set a start gives way to the file's.
    assert.deepEqual(
      V.pastedVideoChoice({
        link: youtube,
        saved: { link: youtube, offset: 0, marked: false, custom: true },
        fileVideos: file,
      }),
      { kind: 'file', index: 0 }
    );
    // A video the file does not have: the remembered start for it, else as pasted.
    assert.deepEqual(
      V.pastedVideoChoice({
        link: other,
        saved: { link: other, offset: 4, marked: true, custom: true, v: 2 },
        fileVideos: file,
      }),
      { kind: 'saved' }
    );
    assert.deepEqual(V.pastedVideoChoice({ link: other, saved: own, fileVideos: file }), { kind: 'plain' });
    assert.deepEqual(V.pastedVideoChoice({ link: other, fileVideos: [] }), { kind: 'plain' });
  });
