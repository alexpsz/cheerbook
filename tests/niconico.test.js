'use strict'; // Check niconico link parsing, file entries and playback with a local player.
const { cue, suite, assert, expectAll, fakeClock, settled } = require('./helpers.cjs'),
  V = require('../lib/video');
const { createDocument } = require('./fixtures/dom.cjs'),
  { compileEditor } = require('./fixtures/editor-script.cjs');
const playerScript = compileEditor('niconico.js', 'niconicoErrorKind, createNiconicoPlayer', 'timesource.js');
suite.rows(
  'niconico watch pages, the phone site, the embed player and nico.ms give the id and a whole-second start',
  () => [
    ['https://www.nicovideo.jp/watch/sm9', 'sm9', null],
    ['nicovideo.jp/watch/so40000001/?from=83', 'so40000001', 83],
    ['https://sp.nicovideo.jp/watch/nm2829323?ref=example&from=12.7', 'nm2829323', 12],
    ['https://embed.nicovideo.jp/watch/sm9?jsapi=1', 'sm9', null],
    ['  nico.ms/sm9?from=1m3s  ', 'sm9', 63],
  ],
  ([input, id, start]) =>
    assert.deepEqual(V.parseVideoLink(input), { ok: true, platform: 'niconico', id, start }, input)
);
suite.rows(
  'anything else on niconico hosts is not a video this page can play',
  () => [
    'https://www.nicovideo.jp/watch/sm0',
    'https://www.nicovideo.jp/watch/lv3000',
    'https://www.nicovideo.jp/watch/SM9',
    'https://www.nicovideo.jp/watch/sm9/extra',
    'https://www.nicovideo.jp/user/1',
    'https://live.nicovideo.jp/watch/sm9',
    'https://www.nicovideo.jp:8443/watch/sm9',
    'https://evil.example/watch/sm9',
    'https://nicovideo.jp.example.com/watch/sm9',
    'nico.ms/sm9/x',
    'https://www.nicovideo.jp/watch/sm' + '1'.repeat(13),
  ],
  input => assert.equal(V.parseVideoLink(input).ok, false, input)
);
suite
  .test('the addresses built for niconico use only the checked id, a whole-second start and a safe player id', () => {
    const link = { ok: true, platform: 'niconico', id: 'sm9', start: 30 };
    assert.equal(V.videoWatchURL(link), 'https://www.nicovideo.jp/watch/sm9?from=30');
    assert.equal(V.videoWatchURL({ ...link, start: null }), 'https://www.nicovideo.jp/watch/sm9');
    assert.equal(
      V.niconicoEmbedURL(link, { playerId: 'cheerbook-2' }),
      'https://embed.nicovideo.jp/watch/sm9?jsapi=1&playerId=cheerbook-2&from=30'
    );
    assert.equal(V.niconicoEmbedURL(link, { start: 0 }), 'https://embed.nicovideo.jp/watch/sm9?jsapi=1&playerId=1');
    // A player id that could add a parameter, or a fractional or out-of-range start, is not used.
    assert.equal(
      V.niconicoEmbedURL(link, { playerId: 'a&from=1', start: 1.5 }),
      'https://embed.nicovideo.jp/watch/sm9?jsapi=1&playerId=1&from=30'
    );
    assert.equal(V.niconicoEmbedURL({ ...link, id: 'sm9/../x' }), null);
    assert.equal(V.niconicoEmbedURL({ ok: true, platform: 'youtube', id: 'AbCd_9-xIjK', start: null }), null);
    expectAll
      .equal(V.NICONICO_FRAME_ORIGIN, 'https://embed.nicovideo.jp')
      .ok(new URL(V.niconicoEmbedURL(link)).origin === V.NICONICO_FRAME_ORIGIN);
  })
  .test('a niconico file entry becomes a link and back, and counts as one video by its id', () => {
    const link = V.linkFromFile(cue.niconico('so40000001', -1.5));
    assert.deepEqual(link, { ok: true, platform: 'niconico', id: 'so40000001', start: null });
    expectAll
      .equal(V.linkFromFile({ platform: 'niconico', id: 'lv1' }), null)
      .equal(V.linkFromFile({ platform: 'niconico', id: 'sm9', page: 2 }), null);
    assert.deepEqual(V.fileEntry(link, 2.0004, 'mv'), { platform: 'niconico', id: 'so40000001', start: 2, kind: 'mv' });
    assert.ok(V.sameVideo(link, cue.niconico('so40000001', 9)));
    assert.ok(!V.sameVideo(link, cue.youtube('so40000001')));
    assert.deepEqual(
      V.withFileVideo([{ platform: 'niconico', id: 'so40000001', kind: 'live' }], cue.niconico('so40000001', 3)),
      { videos: [{ platform: 'niconico', id: 'so40000001', start: 3, kind: 'live' }], replaced: true }
    );
  })
  .from(
    'embed parameters are the values checked even when a caller returns a different value on each read',
    () => V.parseVideoLink('nico.ms/sm9?from=4'),
    link => {
      for (const start of [0, 1, 86400]) {
        const times = [start, 86401],
          ids = ['p-2', 'p-3', 'not a valid id'],
          options = {
            get start() {
              return times.shift();
            },
            get playerId() {
              return ids.shift();
            },
          };
        assert.equal(V.niconicoEmbedURL(link, options), V.niconicoEmbedURL(link, { start, playerId: 'p-2' }));
      }
    }
  )
  .from(
    'niconico is followed like YouTube: its start is the offset the editor runs on',
    () => ({ ok: true, platform: 'niconico', id: 'sm9', start: null }),
    link => {
      assert.ok(V.followsByAPI(link));
      assert.ok(!V.followsByAPI({ platform: 'bilibili' }));
      assert.equal(V.loadedSongStart({ mode: 'niconico', link }, -2.5), -2.5);
      expectAll
        .equal(V.loadedSongStart({ mode: 'niconico', link, loading: true }, 4), null)
        .equal(V.recordStart({ link, offset: 7, start: 3 }), 7);
      assert.deepEqual(V.pastedVideoChoice({ link, fileVideos: [cue.niconico('sm9', 4)] }), { kind: 'file', index: 0 });
    }
  );
// ---------------------------------------------------------------------------------------------
function setup() {
  const time = fakeClock(),
    clock = time.state,
    listeners = new Set(),
    posted = [],
    told = [];
  const notify = name => told.push(name),
    plain = value => JSON.parse(JSON.stringify(value));
  const contentWindow = { postMessage: (message, origin) => posted.push({ message: plain(message), origin }) };
  const win = {
    addEventListener: (name, fn) => listeners.add(fn),
    removeEventListener: (name, fn) => listeners.delete(fn),
  };
  const doc = createDocument(),
    container = doc.createElement('div'),
    make = doc.createElement;
  doc.createElement = tag => {
    const frame = make(tag);
    return Object.defineProperty(frame, 'contentWindow', { get: () => (frame.isConnected ? contentWindow : null) });
  };
  const api = playerScript.runInNewContext({
    performance: { now: () => clock.now * 1000 },
    setTimeout: time.timers.setTimeout,
    clearTimeout: time.timers.clearTimeout,
  });
  // A message as the embed player sends it; `from` lets a test send one from another frame or origin.
  const send = (
    eventName,
    data,
    { playerId = 'p-1', origin = 'https://embed.nicovideo.jp', from = contentWindow } = {}
  ) => {
    for (const fn of [...listeners])
      fn({ origin, source: from, data: { eventName, data, playerId, sourceConnectorType: 0 } });
    return told;
  };
  const open = (options = {}) =>
    api.createNiconicoPlayer(container, 'https://embed.nicovideo.jp/watch/sm9?jsapi=1&playerId=p-1', 'p-1', {
      win,
      doc,
      now: () => clock.now,
      timeout: 5000,
      ...options,
    });
  const playing = (currentTime, duration = 60000) => {
    send('statusChange', { playerStatus: 2 });
    if (currentTime !== undefined) send('playerMetadataChange', { currentTime, duration });
  };
  const positionAfterReport = (source, currentTime, duration = 60000) => {
    send('playerMetadataChange', { currentTime, duration });
    return source.position();
  };
  const reportVideo = (lengthInSeconds, ids, sender) =>
    send('loadComplete', { videoInfo: { ...ids, lengthInSeconds } }, sender);
  const ready = (options, length = 60) => {
    const pending = open(options);
    reportVideo(length);
    return pending;
  }; // Ready source after video load.
  const loadOurVideo = () => reportVideo(60, { watchId: 'sm9' });
  const playAndReturn = videoInfo => {
    playing();
    send('loadComplete', { videoInfo });
    loadOurVideo();
  };
  return {
    api,
    open,
    ready,
    send,
    reportVideo,
    playing,
    loadOurVideo,
    playAndReturn,
    positionAfterReport,
    posted,
    notify,
    told,
    container,
    listeners,
    advance: time.advance,
    clock,
    pendingTimers: time.pending,
  };
}
const loaded = (options, length) => async () => {
  const player = setup(),
    source = await player.ready(options?.(player.notify), length);
  return { ...player, source };
};
suite
  .from('the error codes become what the visitor is told', setup, ({ api }) => {
    assert.equal(api.niconicoErrorKind('externally_unwatchable'), 'embedDisabled');
    expectAll
      .equal(api.niconicoErrorKind('possibly_deleted_video'), 'gone')
      .equal(api.niconicoErrorKind('watch_api_error'), 'failed');
  })
  .from(
    'the source is ready when the player says the video loaded, and follows what it reports',
    setup,
    async ({ open, reportVideo, positionAfterReport, send, posted, container, advance, notify, told }) => {
      const pending = open({ start: 30, notify }),
        frame = container.children[0];
      expectAll
        .equal(frame.src, 'https://embed.nicovideo.jp/watch/sm9?jsapi=1&playerId=p-1')
        .match(frame.getAttribute('sandbox'), /allow-scripts/);
      assert.doesNotMatch(frame.getAttribute('sandbox'), /allow-top-navigation/);
      reportVideo(240);
      const source = await pending;
      expectAll.equal(source.duration(), 240).equal(source.position(), 30).equal(source.rate, 1);
      assert.deepEqual(told, []);
      send('statusChange', { playerStatus: 2, seekStatus: 0 });
      assert.deepEqual(
        send('playerMetadataChange', { currentTime: 30000, duration: 240000 }),
        ['play'],
        'Accept play with millisecond timing'
      );
      advance(0.2);
      assert.ok(Math.abs(source.position() - 30.2) < 1e-9);
      assert.ok(
        Math.abs(positionAfterReport(source, 30000, 240000) - 30.2) < 1e-9,
        'Repeated position reports must leave the clock running'
      );
      assert.deepEqual(
        send('playerMetadataChange', { currentTime: 90000, duration: 240000 }),
        ['play', 'seeked'],
        'Treat legacy bar drags as seeks'
      );
      send('playerStatusChange', { playerStatus: 3 });
      expectAll
        .equal(source.paused, true)
        .deepEqual(send('statusChange', { playerStatus: 4 }), ['play', 'seeked', 'pause', 'ended']);
      posted.length = 0;
      source.play();
      source.pause();
      source.seek(12.3456);
      assert.deepEqual(
        posted.map(item => item.origin),
        Array(3).fill('https://embed.nicovideo.jp'),
        'Use only the niconico origin for commands'
      );
      assert.deepEqual(
        posted.map(item => item.message),
        [
          { eventName: 'play', sourceConnectorType: 1, playerId: 'p-1' },
          { eventName: 'pause', sourceConnectorType: 1, playerId: 'p-1' },
          { eventName: 'seek', sourceConnectorType: 1, playerId: 'p-1', data: { time: 12346 } },
        ]
      );
      source.setRate(2);
      assert.equal(source.rate, 1);
    }
  )
  .from(
    'messages from another frame, another origin or another player id are ignored',
    setup,
    async ({ open, reportVideo }) => {
      const pending = open();
      let ready = false;
      pending.then(() => {
        ready = true;
      });
      for (const sender of [{ origin: 'https://evil.example' }, { from: {} }, { playerId: 'p-2' }])
        reportVideo(60, {}, sender);
      await settled();
      assert.equal(ready, false);
      reportVideo(60);
      assert.equal((await pending).duration(), 60);
    }
  )
  .from(
    'a seek before the video ever played is sent again when it first plays',
    loaded(),
    ({ source, positionAfterReport, send, posted, playing }) => {
      source.seek(5);
      assert.equal(positionAfterReport(source, 0), 5, 'Ignore stale position reports while waiting for the seek');
      posted.length = 0;
      playing();
      assert.deepEqual(
        posted.map(item => item.message.data),
        [{ time: 5000 }]
      );
      send('statusChange', { playerStatus: 3 });
      playing();
      assert.equal(posted.length, 1);
    }
  )
  .from(
    'another video the player moves on to is not followed',
    setup,
    async ({ open, reportVideo, send, playing, notify, told }) => {
      const pending = open({ videoId: 'sm9', notify });
      reportVideo(30, { watchId: 'sm10' });
      reportVideo(60, { watchId: 'sm9', videoId: 'sm9' });
      const source = await pending;
      playing(40000);
      reportVideo(30, { watchId: 'sm10' });
      assert.equal(source.paused, true);
      send('playerMetadataChange', { currentTime: 1000, duration: 30000 });
      playing();
      expectAll.equal(source.duration(), 60).equal(source.paused, true).deepEqual(told, ['play', 'seeked', 'pause']);
    }
  )
  .from('a play the browser refused is told, whichever way the player says it', setup, async ({ ready, send }) => {
    let blocked = 0;
    (await ready({ onBlocked: () => blocked++ })).play();
    send('statusChange', { playerStatus: 3 });
    assert.equal(blocked, 1);
    send('player-error:video:play', {});
    assert.equal(blocked, 2);
  });
suite
  .from('a failure before it is ready rejects and takes the frame away; after, it is told', setup, async first => {
    const pending = first.open();
    first.send('error', { code: 'possibly_deleted_video' });
    await assert.rejects(pending, /gone/);
    expectAll.equal(first.container.children.length, 0).equal(first.listeners.size, 0);
    const third = setup(),
      later = third.open();
    third.send('error', { code: 'watch_api_error' });
    third.reportVideo(60);
    assert.equal((await later).duration(), 60, 'Ignore ambiguous errors while the video can still load');
    const fourth = setup(),
      never = fourth.open();
    fourth.send('error', { code: 'watch_api_error' });
    fourth.advance(5);
    await assert.rejects(never, /failed/);
    const second = setup(),
      errors = [],
      source = await second.ready({ onError: kind => errors.push(kind) });
    second.send('error', { code: 'externally_unwatchable' });
    assert.deepEqual(errors, ['embedDisabled']);
    source.destroy();
    expectAll.equal(second.listeners.size, 0).equal(second.container.children.length, 0);
  })
  .from('a player that never answers times out, and one nobody wants any more is cancelled', setup, async first => {
    const pending = first.open();
    first.advance(5);
    await assert.rejects(pending, /timeout/);
    assert.equal(first.container.children.length, 0);
    const second = setup();
    await assert.rejects(second.ready({ current: () => false }), /cancelled/);
    assert.equal(second.listeners.size, 0);
  })
  .from(
    'reports of the wrong type or out of range change nothing (duration true, currentTime null)',
    loaded(notify => ({ start: 10, notify })),
    ({ source, send, advance, told }) => {
      for (const data of [
        { duration: true, currentTime: null },
        { duration: '60000', currentTime: '0' },
        { duration: null, currentTime: true },
        { duration: -1, currentTime: -5 },
        { duration: 0, currentTime: NaN },
        { duration: Infinity, currentTime: 1e12 },
        {},
      ])
        send('playerMetadataChange', data);
      send('loadComplete', { videoInfo: { lengthInSeconds: true } });
      send('statusChange', { playerStatus: '2' });
      advance(1);
      expectAll.equal(source.duration(), 60).equal(source.position(), 10).equal(source.paused, true);
      assert.deepEqual(told, []);
    }
  )
  .from(
    'while the same position keeps coming, the clock stops a second past it, and goes on when the video does',
    loaded(),
    ({ source, positionAfterReport, send, advance, playing }) => {
      playing(10000);
      // Six seconds of reports, every 0.25 s, all still at 10 s.
      for (let i = 0; i < 24; i++) {
        advance(0.25);
        send('playerMetadataChange', { currentTime: 10000, duration: 60000 });
      }
      expectAll
        .equal(source.position(), 11)
        .equal(positionAfterReport(source, 10250), 10.25, 'Resume tracking when the reported position advances');
      advance(0.2);
      assert.ok(Math.abs(source.position() - 10.45) < 1e-9);
    }
  )
  .from(
    'after a seek, reports still on their way from before it do not take the position back',
    loaded(notify => ({ notify })),
    ({ source, positionAfterReport, advance, posted, playing, told }) => {
      source.seek(25); // Before the first play: sent again when it plays, and a report of 0 s queued behind that is let pass.
      playing();
      assert.deepEqual(posted.at(-1).message, {
        eventName: 'seek',
        sourceConnectorType: 1,
        playerId: 'p-1',
        data: { time: 25000 },
      });
      assert.ok(positionAfterReport(source, 0) >= 25);
      expectAll.equal(positionAfterReport(source, 25100), 25.1).deepEqual(told, ['seeked', 'play']);
      source.seek(40);
      assert.equal(
        positionAfterReport(source, 25400),
        40,
        'Keep the seek target while an old position report is in flight'
      );
      advance(4.1);
      assert.equal(positionAfterReport(source, 26000), 26);
    }
  )
  .from(
    'a load that is let go while it waits frees its listener and timer at once',
    setup,
    async ({ open, listeners, container, pendingTimers }) => {
      let cancel = null;
      const pending = open({
        onCreate: fn => {
          cancel = fn;
        },
      });
      expectAll.equal(listeners.size, 1).equal(pendingTimers(), 1);
      cancel();
      await assert.rejects(pending, /cancelled/);
      expectAll.equal(listeners.size, 0).equal(pendingTimers(), 0).equal(container.children.length, 0);
    }
  )
  .from(
    'when the player moves on to another video, it is said once and nothing from it is followed',
    setup,
    async ({ open, loadOurVideo, playAndReturn, playing }) => {
      let switched = 0;
      const pending = open({ videoId: 'sm9', onSwitched: () => switched++ });
      loadOurVideo();
      const source = await pending;
      playAndReturn({ watchId: 'sm10', lengthInSeconds: 30 });
      playing();
      expectAll.equal(switched, 1).equal(source.paused, true);
    }
  )
  .from(
    'until the player names our video, what it reports about another is set aside, and ours starts from its own start',
    setup,
    async ({ open, reportVideo, send, playing, notify, told }) => {
      const pending = open({ start: 30, videoId: 'sm9', notify });
      reportVideo(30, { watchId: 'sm10' });
      send('playerMetadataChange', { currentTime: 5000, duration: 30000 });
      playing(6000, 30000);
      reportVideo(60, { watchId: 'sm9', videoId: 'sm9' });
      const source = await pending;
      assert.equal(source.position(), 30, 'Stay on the intended position while sm10 still reports');
      expectAll.equal(source.duration(), 60).equal(source.paused, true).deepEqual(told, []);
      playing(30200);
      expectAll.equal(source.position(), 30.2, 'Follow sm9’s reports after it takes over').deepEqual(told, ['play']);
    }
  )
  .from(
    'a load that names no video neither confirms ours nor counts as moving on',
    setup,
    async ({ open, send, advance, loadOurVideo, playAndReturn }) => {
      let switched = 0,
        resolved = false;
      const pending = open({ videoId: 'sm9', onSwitched: () => switched++ });
      pending.then(
        () => {
          resolved = true;
        },
        () => {}
      );
      for (const videoInfo of [{ lengthInSeconds: 60 }, { watchId: '', videoId: null, lengthInSeconds: 60 }, undefined])
        send('loadComplete', { videoInfo });
      await settled();
      assert.equal(resolved, false);
      loadOurVideo();
      const source = await pending;
      playAndReturn({ lengthInSeconds: 30 });
      advance(0.5);
      expectAll.equal(switched, 0).equal(source.paused, false);
    }
  )
  .from(
    '"playing" said again does not move the clock on: it stops a second past the last new position',
    loaded(notify => ({ start: 10, notify })),
    ({ source, send, advance, playing, told }) => {
      playing(10000);
      for (let i = 0; i < 12; i++) {
        advance(0.5);
        send(i % 2 ? 'statusChange' : 'playerStatusChange', { playerStatus: 2 });
      }
      expectAll.equal(source.position(), 11).deepEqual(told, ['play']);
    }
  )
  .from(
    'a small seek before the first play is kept through a report of where the player still stands, and sent when it plays',
    loaded(),
    ({ source, positionAfterReport, posted, playing }) => {
      source.seek(0.8);
      assert.equal(positionAfterReport(source, 0), 0.8);
      posted.length = 0;
      playing();
      expectAll
        .deepEqual(
          posted.map(item => item.message.data),
          [{ time: 800 }]
        )
        .equal(positionAfterReport(source, 800), 0.8);
    }
  )
  .from(
    'a video longer than a day keeps its length: only a song’s start is limited to a day',
    loaded(() => ({}), 90000),
    ({ source, send }) => {
      assert.equal(source.duration(), 90000);
      send('playerMetadataChange', { currentTime: 86460000, duration: 86460000 });
      expectAll.equal(source.duration(), 86460).equal(source.position(), 86460);
    }
  );
