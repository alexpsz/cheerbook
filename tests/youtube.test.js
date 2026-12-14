'use strict'; // Drive YouTube against a simulated iframe API and page.
const { suite, assert, expectAll, fakeClock, settled } = require('./helpers.cjs');
const { createDocument } = require('./fixtures/dom.cjs'),
  { compileEditor } = require('./fixtures/editor-script.cjs');
const playerScript = compileEditor(
  'youtube.js',
  'loadYouTubeAPI, youtubeErrorKind, createYouTubePlayer, youtubeAPILoading',
  'timesource.js'
);
function setup({ apiReady = true } = {}) {
  const time = fakeClock(),
    clock = time.state;
  const document = createDocument(),
    node = document.createElement,
    head = document.head,
    players = [];
  class Player {
    constructor(mount, options) {
      Object.assign(this, { mount, options, time: 0, state: -1, rate: 1, length: 0, destroyed: false, calls: [] });
      players.push(this);
    }
    getCurrentTime() {
      return this.time;
    }
    getPlayerState() {
      return this.state;
    }
    getPlaybackRate() {
      return this.rate;
    }
    getDuration() {
      return this.length;
    }
    playVideo() {
      this.calls.push('play');
    }
    pauseVideo() {
      this.calls.push('pause');
    }
    seekTo(to) {
      this.calls.push('seek:' + to);
      this.time = to;
    }
    setPlaybackRate(rate) {
      this.rate = rate;
    }
    destroy() {
      this.destroyed = true;
    }
  }
  const YT = { Player, PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3 } },
    window = apiReady ? { YT } : {};
  const api = playerScript.runInNewContext({
    window,
    document,
    location: { origin: 'https://cheerbook.example' },
    performance: { now: () => clock.now * 1000 },
    ...time.timers,
  });
  return { api, window, head, players, node, advance: time.advance, clock, YT, pendingTimers: time.pending };
}
const makePlayer = () => setup();
suite
  .from('the error codes become what the visitor is told', makePlayer, ({ api }) => {
    assert.equal(api.youtubeErrorKind(101), 'embedDisabled');
    expectAll
      .equal(api.youtubeErrorKind(150), 'embedDisabled')
      .equal(api.youtubeErrorKind(100), 'gone')
      .equal(api.youtubeErrorKind(5), 'failed');
  })
  .test('the script is only added when asked for, and a load that fails can be tried again', async () => {
    const { api, window, head, advance, YT } = setup({ apiReady: false });
    expectAll.equal(head.children.length, 0).equal(api.youtubeAPILoading(), false);
    const first = api.loadYouTubeAPI({ timeout: 5000 });
    assert.equal(head.children.length, 1);
    expectAll
      .equal(api.youtubeAPILoading(), true, 'the request is out')
      .equal(head.children[0].src, 'https://www.youtube.com/iframe_api');
    api.loadYouTubeAPI({ timeout: 5000 });
    assert.equal(head.children.length, 1, 'Repeated requests during load must reuse the existing player');
    advance(5);
    await assert.rejects(first, /timeout/);
    expectAll.equal(head.children.length, 0).equal(api.youtubeAPILoading(), false, 'failed: no longer loading');
    const second = api.loadYouTubeAPI({ timeout: 5000 });
    assert.equal(head.children.length, 1);
    head.children[0].dispatch('error');
    await assert.rejects(second, /blocked/);
    const third = api.loadYouTubeAPI({ timeout: 5000 });
    window.YT = YT;
    window.onYouTubeIframeAPIReady();
    expectAll.equal(await third, YT).equal(api.youtubeAPILoading(), false, 'arrived');
  })
  .from(
    'putting a player in leaves the home page’s cover over it, the same node; anything else goes',
    makePlayer,
    async ({ api, players, node }) => {
      const container = node('div'),
        old = node('iframe'),
        cover = Object.assign(node('div'), { className: 'video-cover' });
      container.append(old, cover);
      const pending = api.createYouTubePlayer(container, 'AbCdEfGhIjK');
      await settled();
      expectAll
        .equal(container.children.length, 2)
        .equal(container.children[1], cover, 'kept, after the player')
        .equal(cover.parentNode, container);
      assert.equal(old.parentNode, null);
      players[0].options.events.onReady();
      await pending;
    }
  )
  .from(
    'each change in the player is told once, whichever of the poll and the state event sees it first',
    makePlayer,
    async ({ api, players, node, advance, YT }) => {
      const container = node('div'),
        told = [],
        pending = api.createYouTubePlayer(container, 'AbCdEfGhIjK', { start: 30, notify: name => told.push(name) });
      await settled();
      const player = players[0];
      expectAll.equal(player.options.videoId, 'AbCdEfGhIjK').equal(player.options.playerVars.start, 30);
      assert.equal(player.options.playerVars.origin, 'https://cheerbook.example');
      player.time = 30;
      player.options.events.onReady();
      const source = await pending;
      expectAll
        .equal(source.duration(), 0, 'Report zero until the ready player supplies its duration')
        .deepEqual(told, []);
      function poll(update, seconds = 0.25) {
        Object.assign(player, update);
        advance(seconds);
        return told;
      }
      function announce(state) {
        player.state = state;
        player.options.events.onStateChange({ data: state });
        return told;
      }
      const { PLAYING, PAUSED, ENDED } = YT.PlayerState;
      expectAll.deepEqual(poll({ length: 300 }), ['durationchange']).equal(source.duration(), 300);
      assert.deepEqual(
        poll({ state: PLAYING }),
        ['durationchange', 'play'],
        'Notify once even if polling sees the change first'
      );
      player.options.events.onStateChange({ data: PLAYING });
      expectAll.deepEqual(told, ['durationchange', 'play']).equal(source.paused, false);
      poll({ time: 30.25 });
      advance(0.1);
      assert.ok(Math.abs(source.position() - 30.35) < 1e-9);
      assert.deepEqual(poll({ time: 120 }, 0.15).slice(2), ['seeked']);
      player.rate = 1.5;
      player.options.events.onPlaybackRateChange();
      expectAll.equal(source.rate, 1.5).deepEqual(told.slice(3), ['ratechange']);
      announce(PAUSED);
      advance(0.5);
      assert.deepEqual(told.slice(4), ['pause'], 'A late poll after pause must also avoid duplicate notification');
      announce(PLAYING);
      assert.deepEqual(announce(ENDED).slice(5), ['play', 'pause', 'ended']);
      source.seek(40);
      expectAll.deepEqual(player.calls, ['seek:40']).equal(source.position(), 40);
    }
  )
  .test('a load that is no longer wanted leaves the page as it is', async () => {
    const early = setup({ apiReady: false }),
      container = early.node('div'); // Superseded before API load. Keep the container empty.
    let wanted = true;
    const pending = early.api.createYouTubePlayer(container, 'AbCdEfGhIjK', { current: () => wanted }),
      other = early.node('iframe');
    container.replaceChildren(other);
    wanted = false;
    early.window.YT = early.YT;
    early.window.onYouTubeIframeAPIReady();
    await assert.rejects(pending, /cancelled/);
    expectAll.deepEqual(container.children, [other]).equal(early.players.length, 0);

    const late = setup(),
      box = late.node('div'); // Replaced after its player was put in, before it was ready: only its own holder goes.
    let current = true;
    const loading = late.api.createYouTubePlayer(box, 'AbCdEfGhIjK', { current: () => current });
    await settled();
    const mine = box.children[0],
      newer = late.node('iframe');
    box.replaceChildren(newer);
    current = false;
    late.players[0].options.events.onReady();
    await assert.rejects(loading, /cancelled/);
    assert.equal(late.players[0].destroyed, true);
    expectAll.deepEqual(box.children, [newer]).equal(mine.parentNode, null).equal(late.pendingTimers(), 0);
  })
  .from('a player that never answers, or fails first, is given up on and cleaned away', makePlayer, async silent => {
    const box = silent.node('div'),
      pending = silent.api.createYouTubePlayer(box, 'AbCdEfGhIjK', { timeout: 8000 });
    await settled();
    assert.equal(box.children.length, 1);
    silent.advance(8);
    await assert.rejects(pending, /timeout/);
    expectAll.equal(silent.players[0].destroyed, true).equal(box.children.length, 0).equal(silent.pendingTimers(), 0);

    const refused = setup(),
      frame = refused.node('div');
    const errors = [],
      loading = refused.api.createYouTubePlayer(frame, 'AbCdEfGhIjK', { onError: kind => errors.push(kind) });
    await settled();
    refused.players[0].options.events.onError({ data: 150 });
    await assert.rejects(loading, /embedDisabled/);
    expectAll.equal(frame.children.length, 0).deepEqual(errors, []);

    const ready = setup(),
      told = [],
      started = ready.api.createYouTubePlayer(ready.node('div'), 'AbCdEfGhIjK', { onError: kind => told.push(kind) });
    await settled();
    ready.players[0].options.events.onReady();
    const source = await started;
    ready.players[0].options.events.onError({ data: 100 });
    assert.deepEqual(told, ['gone'], 'Forward the post-readiness error to the editor');
    source.destroy();
    source.destroy();
    assert.equal(ready.pendingTimers(), 0);
  });
