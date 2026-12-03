'use strict';
// niconico: the link reader and file entries in lib/video.js, and the player source in
// site/editor/niconico.js against a made-up embed player that speaks its postMessage interface.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const V = require('../lib/video');

const settled = () => new Promise(resolve => setImmediate(resolve));

test('niconico watch pages, the phone site, the embed player and nico.ms give the id and a whole-second start', () => {
  for (const [input, id, start] of [
    ['https://www.nicovideo.jp/watch/sm9', 'sm9', null],
    ['nicovideo.jp/watch/so40000001/?from=83', 'so40000001', 83],
    ['https://sp.nicovideo.jp/watch/nm2829323?ref=example&from=12.7', 'nm2829323', 12],
    ['https://embed.nicovideo.jp/watch/sm9?jsapi=1', 'sm9', null],
    ['  nico.ms/sm9?from=1m3s  ', 'sm9', 63],
  ]) {
    assert.deepEqual(V.parseVideoLink(input), { ok: true, platform: 'niconico', id, start }, input);
  }
});

test('anything else on niconico hosts is not a video this page can play', () => {
  for (const input of [
    'https://www.nicovideo.jp/watch/sm0', 'https://www.nicovideo.jp/watch/lv3000', 'https://www.nicovideo.jp/watch/SM9',
    'https://www.nicovideo.jp/watch/sm9/extra', 'https://www.nicovideo.jp/user/1', 'https://live.nicovideo.jp/watch/sm9',
    'https://www.nicovideo.jp:8443/watch/sm9', 'https://evil.example/watch/sm9', 'https://nicovideo.jp.example.com/watch/sm9',
    'nico.ms/sm9/x', 'https://www.nicovideo.jp/watch/sm' + '1'.repeat(13),
  ]) assert.equal(V.parseVideoLink(input).ok, false, input);
});

test('the addresses built for niconico use only the checked id, a whole-second start and a safe player id', () => {
  const link = { ok: true, platform: 'niconico', id: 'sm9', start: 30 };
  assert.equal(V.videoWatchURL(link), 'https://www.nicovideo.jp/watch/sm9?from=30');
  assert.equal(V.videoWatchURL({ ...link, start: null }), 'https://www.nicovideo.jp/watch/sm9');
  assert.equal(V.niconicoEmbedURL(link, { playerId: 'cheerbook-2' }), 'https://embed.nicovideo.jp/watch/sm9?jsapi=1&playerId=cheerbook-2&from=30');
  assert.equal(V.niconicoEmbedURL(link, { start: 0 }), 'https://embed.nicovideo.jp/watch/sm9?jsapi=1&playerId=1');
  // A player id that could add a parameter, or a fractional or out-of-range start, is not used.
  assert.equal(V.niconicoEmbedURL(link, { playerId: 'a&from=1', start: 1.5 }), 'https://embed.nicovideo.jp/watch/sm9?jsapi=1&playerId=1&from=30');
  assert.equal(V.niconicoEmbedURL({ ...link, id: 'sm9/../x' }), null);
  assert.equal(V.niconicoEmbedURL({ ok: true, platform: 'youtube', id: 'AbCd_9-xIjK', start: null }), null);
  assert.equal(V.NICONICO_FRAME_ORIGIN, 'https://embed.nicovideo.jp');
  assert.ok(new URL(V.niconicoEmbedURL(link)).origin === V.NICONICO_FRAME_ORIGIN);
});

test('a niconico file entry becomes a link and back, and counts as one video by its id', () => {
  const link = V.linkFromFile({ platform: 'niconico', id: 'so40000001', start: -1.5 });
  assert.deepEqual(link, { ok: true, platform: 'niconico', id: 'so40000001', start: null });
  assert.equal(V.linkFromFile({ platform: 'niconico', id: 'lv1' }), null);
  assert.equal(V.linkFromFile({ platform: 'niconico', id: 'sm9', page: 2 }), null);
  assert.deepEqual(V.fileEntry(link, 2.0004, 'mv'), { platform: 'niconico', id: 'so40000001', start: 2, kind: 'mv' });
  assert.ok(V.sameVideo(link, { platform: 'niconico', id: 'so40000001', start: 9 }));
  assert.ok(!V.sameVideo(link, { platform: 'youtube', id: 'so40000001' }));
  assert.deepEqual(V.withFileVideo([{ platform: 'niconico', id: 'so40000001', kind: 'live' }], { platform: 'niconico', id: 'so40000001', start: 3 }),
    { videos: [{ platform: 'niconico', id: 'so40000001', start: 3, kind: 'live' }], replaced: true });
});

test('niconico is followed like YouTube: its start is the offset the editor runs on', () => {
  const link = { ok: true, platform: 'niconico', id: 'sm9', start: null };
  assert.ok(V.followsByAPI(link));
  assert.ok(!V.followsByAPI({ platform: 'bilibili' }));
  assert.equal(V.loadedSongStart({ mode: 'niconico', link }, -2.5), -2.5);
  assert.equal(V.loadedSongStart({ mode: 'niconico', link, loading: true }, 4), null);
  assert.equal(V.recordStart({ link, offset: 7, start: 3 }), 7);
  assert.deepEqual(V.pastedVideoChoice({ link, fileVideos: [{ platform: 'niconico', id: 'sm9', start: 4 }] }), { kind: 'file', index: 0 });
});

// ---------------------------------------------------------------------------------------------

function setup() {
  const clock = { now: 0 };
  const timers = new Map();
  let nextTimer = 1;
  const listeners = new Set();
  const posted = [];
  const plain = value => JSON.parse(JSON.stringify(value));
  const contentWindow = { postMessage: (message, origin) => posted.push({ message: plain(message), origin }) };
  const win = { addEventListener: (name, fn) => listeners.add(fn), removeEventListener: (name, fn) => listeners.delete(fn) };
  const container = {
    children: [],
    replaceChildren(...next) { this.children = next; for (const child of next) child.parent = this; },
  };
  const doc = {
    createElement: tag => ({
      tag, attributes: {}, contentWindow,
      setAttribute(name, value) { this.attributes[name] = value; },
      remove() { this.parent.children = this.parent.children.filter(child => child !== this); this.contentWindow = null; },
    }),
  };
  const context = {
    performance: { now: () => clock.now * 1000 },
    setTimeout: (fn, ms) => { const id = nextTimer++; timers.set(id, { fn, at: clock.now + ms / 1000 }); return id; },
    clearTimeout: id => timers.delete(id),
  };
  const source = fs.readFileSync(path.join(__dirname, '../site/editor/niconico.js'), 'utf8').replace(/^export /gm, '');
  vm.runInNewContext(source + '\nthis.api = { niconicoErrorKind, createNiconicoPlayer };', context);
  const advance = seconds => {
    const until = clock.now + seconds;
    for (const [id, timer] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
      if (timer.at > until) continue;
      timers.delete(id);
      clock.now = timer.at;
      timer.fn();
    }
    clock.now = until;
  };
  // A message as the embed player sends it; `from` lets a test send one from another frame or origin.
  const send = (eventName, data, { playerId = 'p-1', origin = 'https://embed.nicovideo.jp', from = contentWindow } = {}) => {
    for (const fn of [...listeners]) fn({ origin, source: from, data: { eventName, data, playerId, sourceConnectorType: 0 } });
  };
  const open = (options = {}) => context.api.createNiconicoPlayer(container, 'https://embed.nicovideo.jp/watch/sm9?jsapi=1&playerId=p-1', 'p-1',
    { win, doc, now: () => clock.now, timeout: 5000, ...options });
  return { api: context.api, open, send, posted, container, listeners, advance, clock, pendingTimers: () => timers.size };
}

test('the error codes become what the visitor is told', () => {
  const { api } = setup();
  assert.equal(api.niconicoErrorKind('externally_unwatchable'), 'embedDisabled');
  assert.equal(api.niconicoErrorKind('possibly_deleted_video'), 'gone');
  assert.equal(api.niconicoErrorKind('watch_api_error'), 'failed');
});

test('the source is ready when the player says the video loaded, and follows what it reports', async () => {
  const { open, send, posted, container, advance } = setup();
  const told = [];
  const pending = open({ start: 30, notify: name => told.push(name) });
  const frame = container.children[0];
  assert.equal(frame.src, 'https://embed.nicovideo.jp/watch/sm9?jsapi=1&playerId=p-1');
  assert.match(frame.attributes.sandbox, /allow-scripts/);
  assert.doesNotMatch(frame.attributes.sandbox, /allow-top-navigation/);
  send('loadComplete', { videoInfo: { lengthInSeconds: 240 } });
  const source = await pending;
  assert.equal(source.duration(), 240);
  assert.equal(source.position(), 30);
  assert.equal(source.rate, 1);
  assert.deepEqual(told, []);
  // Playing: carried forward on the page's clock between reports, which arrive in milliseconds.
  send('statusChange', { playerStatus: 2, seekStatus: 0 });
  send('playerMetadataChange', { currentTime: 30000, duration: 240000 });
  assert.deepEqual(told, ['play']);
  advance(0.2);
  assert.ok(Math.abs(source.position() - 30.2) < 1e-9);
  // The same position sent twice does not set the clock back.
  send('playerMetadataChange', { currentTime: 30000, duration: 240000 });
  assert.ok(Math.abs(source.position() - 30.2) < 1e-9);
  // The older event name works the same; the visitor dragging the bar is told as a seek.
  send('playerMetadataChange', { currentTime: 90000, duration: 240000 });
  assert.deepEqual(told, ['play', 'seeked']);
  send('playerStatusChange', { playerStatus: 3 });
  assert.equal(source.paused, true);
  send('statusChange', { playerStatus: 4 });
  assert.deepEqual(told, ['play', 'seeked', 'pause', 'ended']);
  // Commands go only to niconico's origin, in its shape, seeking in milliseconds.
  posted.length = 0;
  source.play();
  source.pause();
  source.seek(12.3456);
  assert.deepEqual(posted.map(item => item.origin), Array(3).fill('https://embed.nicovideo.jp'));
  assert.deepEqual(posted.map(item => item.message), [
    { eventName: 'play', sourceConnectorType: 1, playerId: 'p-1' },
    { eventName: 'pause', sourceConnectorType: 1, playerId: 'p-1' },
    { eventName: 'seek', sourceConnectorType: 1, playerId: 'p-1', data: { time: 12346 } },
  ]);
  source.setRate(2);
  assert.equal(source.rate, 1);
});

test('messages from another frame, another origin or another player id are ignored', async () => {
  const { open, send } = setup();
  const pending = open();
  let ready = false;
  pending.then(() => { ready = true; });
  send('loadComplete', { videoInfo: { lengthInSeconds: 60 } }, { origin: 'https://evil.example' });
  send('loadComplete', { videoInfo: { lengthInSeconds: 60 } }, { from: {} });
  send('loadComplete', { videoInfo: { lengthInSeconds: 60 } }, { playerId: 'p-2' });
  await settled();
  assert.equal(ready, false);
  send('loadComplete', { videoInfo: { lengthInSeconds: 60 } });
  assert.equal((await pending).duration(), 60);
});

test('a seek before the video ever played is sent again when it first plays', async () => {
  const { open, send, posted } = setup();
  const pending = open();
  send('loadComplete', { videoInfo: { lengthInSeconds: 60 } });
  const source = await pending;
  source.seek(5);
  // The player's reports of where it still is meanwhile do not take the position back.
  send('playerMetadataChange', { currentTime: 0, duration: 60000 });
  assert.equal(source.position(), 5);
  posted.length = 0;
  send('statusChange', { playerStatus: 2 });
  assert.deepEqual(posted.map(item => item.message.data), [{ time: 5000 }]);
  send('statusChange', { playerStatus: 3 });
  send('statusChange', { playerStatus: 2 });
  assert.equal(posted.length, 1);
});

test('another video the player moves on to is not followed', async () => {
  const { open, send } = setup();
  const told = [];
  const pending = open({ videoId: 'sm9', notify: name => told.push(name) });
  send('loadComplete', { videoInfo: { watchId: 'sm10', lengthInSeconds: 30 } });
  send('loadComplete', { videoInfo: { watchId: 'sm9', videoId: 'sm9', lengthInSeconds: 60 } });
  const source = await pending;
  send('statusChange', { playerStatus: 2 });
  send('playerMetadataChange', { currentTime: 40000, duration: 60000 });
  send('loadComplete', { videoInfo: { watchId: 'sm10', lengthInSeconds: 30 } });
  assert.equal(source.paused, true);
  send('playerMetadataChange', { currentTime: 1000, duration: 30000 });
  send('statusChange', { playerStatus: 2 });
  assert.equal(source.duration(), 60);
  assert.equal(source.paused, true);
  assert.deepEqual(told, ['play', 'seeked', 'pause']);
});

test('a play the browser refused is told, whichever way the player says it', async () => {
  const { open, send } = setup();
  let blocked = 0;
  const pending = open({ onBlocked: () => blocked++ });
  send('loadComplete', { videoInfo: { lengthInSeconds: 60 } });
  const source = await pending;
  source.play();
  send('statusChange', { playerStatus: 3 });
  assert.equal(blocked, 1);
  send('player-error:video:play', {});
  assert.equal(blocked, 2);
});

test('a failure before it is ready rejects and takes the frame away; after, it is told', async () => {
  const first = setup();
  const pending = first.open();
  first.send('error', { code: 'possibly_deleted_video' });
  await assert.rejects(pending, /gone/);
  assert.equal(first.container.children.length, 0);
  assert.equal(first.listeners.size, 0);

  // An unclear error before the video loads is waited out: the player may still load.
  const third = setup();
  const later = third.open();
  third.send('error', { code: 'watch_api_error' });
  third.send('loadComplete', { videoInfo: { lengthInSeconds: 60 } });
  assert.equal((await later).duration(), 60);
  const fourth = setup();
  const never = fourth.open();
  fourth.send('error', { code: 'watch_api_error' });
  fourth.advance(5);
  await assert.rejects(never, /failed/);

  const second = setup();
  const errors = [];
  const ready = second.open({ onError: kind => errors.push(kind) });
  second.send('loadComplete', { videoInfo: { lengthInSeconds: 60 } });
  const source = await ready;
  second.send('error', { code: 'externally_unwatchable' });
  assert.deepEqual(errors, ['embedDisabled']);
  source.destroy();
  assert.equal(second.listeners.size, 0);
  assert.equal(second.container.children.length, 0);
});

test('a player that never answers times out, and one nobody wants any more is cancelled', async () => {
  const first = setup();
  const pending = first.open();
  first.advance(5);
  await assert.rejects(pending, /timeout/);
  assert.equal(first.container.children.length, 0);

  const second = setup();
  const unwanted = second.open({ current: () => false });
  second.send('loadComplete', { videoInfo: { lengthInSeconds: 60 } });
  await assert.rejects(unwanted, /cancelled/);
  assert.equal(second.listeners.size, 0);
});

test('reports of the wrong type or out of range change nothing (duration true, currentTime null)', async () => {
  const { open, send, advance } = setup();
  const told = [];
  const pending = open({ start: 10, notify: name => told.push(name) });
  send('loadComplete', { videoInfo: { lengthInSeconds: 60 } });
  const source = await pending;
  for (const data of [
    { duration: true, currentTime: null }, { duration: '60000', currentTime: '0' }, { duration: null, currentTime: true },
    { duration: -1, currentTime: -5 }, { duration: 0, currentTime: NaN }, { duration: Infinity, currentTime: 1e12 }, {},
  ]) send('playerMetadataChange', data);
  send('loadComplete', { videoInfo: { lengthInSeconds: true } });
  send('statusChange', { playerStatus: '2' });
  advance(1);
  assert.equal(source.duration(), 60);
  assert.equal(source.position(), 10);
  assert.equal(source.paused, true);
  assert.deepEqual(told, []);
});

test('while the same position keeps coming, the clock stops a second past it, and goes on when the video does', async () => {
  const { open, send, advance } = setup();
  const pending = open();
  send('loadComplete', { videoInfo: { lengthInSeconds: 60 } });
  const source = await pending;
  send('statusChange', { playerStatus: 2 });
  send('playerMetadataChange', { currentTime: 10000, duration: 60000 });
  // Six seconds of reports, every 0.25 s, all still at 10 s.
  for (let i = 0; i < 24; i++) { advance(0.25); send('playerMetadataChange', { currentTime: 10000, duration: 60000 }); }
  assert.equal(source.position(), 11);
  // It moves again: the clock follows from there.
  send('playerMetadataChange', { currentTime: 10250, duration: 60000 });
  assert.equal(source.position(), 10.25);
  advance(0.2);
  assert.ok(Math.abs(source.position() - 10.45) < 1e-9);
});

test('after a seek, reports still on their way from before it do not take the position back', async () => {
  const { open, send, advance, posted } = setup();
  const told = [];
  const pending = open({ notify: name => told.push(name) });
  send('loadComplete', { videoInfo: { lengthInSeconds: 60 } });
  const source = await pending;
  // Before the first play: sent again when it plays, and a report of 0 s queued behind that is let pass.
  source.seek(25);
  send('statusChange', { playerStatus: 2 });
  assert.deepEqual(posted.at(-1).message, { eventName: 'seek', sourceConnectorType: 1, playerId: 'p-1', data: { time: 25000 } });
  send('playerMetadataChange', { currentTime: 0, duration: 60000 });
  assert.ok(source.position() >= 25);
  send('playerMetadataChange', { currentTime: 25100, duration: 60000 });
  assert.equal(source.position(), 25.1);
  assert.deepEqual(told, ['seeked', 'play']);
  // Once playing, a seek waits for a report near it, but not for ever.
  source.seek(40);
  send('playerMetadataChange', { currentTime: 25400, duration: 60000 });
  assert.equal(source.position(), 40);
  advance(4.1);
  send('playerMetadataChange', { currentTime: 26000, duration: 60000 });
  assert.equal(source.position(), 26);
});

test('a load that is let go while it waits frees its listener and timer at once', async () => {
  const { open, listeners, container, pendingTimers } = setup();
  let cancel = null;
  const pending = open({ onCreate: fn => { cancel = fn; } });
  assert.equal(listeners.size, 1);
  assert.equal(pendingTimers(), 1);
  cancel();
  await assert.rejects(pending, /cancelled/);
  assert.equal(listeners.size, 0);
  assert.equal(pendingTimers(), 0);
  assert.equal(container.children.length, 0);
});

test('when the player moves on to another video, it is said once and nothing from it is followed', async () => {
  const { open, send } = setup();
  let switched = 0;
  const pending = open({ videoId: 'sm9', onSwitched: () => switched++ });
  send('loadComplete', { videoInfo: { watchId: 'sm9', lengthInSeconds: 60 } });
  const source = await pending;
  send('statusChange', { playerStatus: 2 });
  send('loadComplete', { videoInfo: { watchId: 'sm10', lengthInSeconds: 30 } });
  send('loadComplete', { videoInfo: { watchId: 'sm9', lengthInSeconds: 60 } });
  send('statusChange', { playerStatus: 2 });
  assert.equal(switched, 1);
  assert.equal(source.paused, true);
});

test('until the player names our video, what it reports about another is set aside, and ours starts from its own start', async () => {
  const { open, send } = setup();
  const told = [];
  const pending = open({ start: 30, videoId: 'sm9', notify: name => told.push(name) });
  // sm10 loads first and keeps reporting while sm9 is still on its way.
  send('loadComplete', { videoInfo: { watchId: 'sm10', lengthInSeconds: 30 } });
  send('playerMetadataChange', { currentTime: 5000, duration: 30000 });
  send('statusChange', { playerStatus: 2 });
  send('playerMetadataChange', { currentTime: 6000, duration: 30000 });
  send('loadComplete', { videoInfo: { watchId: 'sm9', videoId: 'sm9', lengthInSeconds: 60 } });
  const source = await pending;
  assert.equal(source.position(), 30);
  assert.equal(source.duration(), 60);
  assert.equal(source.paused, true);
  assert.deepEqual(told, []);
  // From here on sm9's own reports are followed.
  send('statusChange', { playerStatus: 2 });
  send('playerMetadataChange', { currentTime: 30200, duration: 60000 });
  assert.equal(source.position(), 30.2);
  assert.deepEqual(told, ['play']);
});

test('a load that names no video neither confirms ours nor counts as moving on', async () => {
  const { open, send, advance } = setup();
  let switched = 0, resolved = false;
  const pending = open({ videoId: 'sm9', onSwitched: () => switched++ });
  pending.then(() => { resolved = true; }, () => {});
  for (const videoInfo of [{ lengthInSeconds: 60 }, { watchId: '', videoId: null, lengthInSeconds: 60 }, undefined]) send('loadComplete', { videoInfo });
  await settled();
  assert.equal(resolved, false);
  send('loadComplete', { videoInfo: { watchId: 'sm9', lengthInSeconds: 60 } });
  const source = await pending;
  send('statusChange', { playerStatus: 2 });
  send('loadComplete', { videoInfo: { lengthInSeconds: 30 } });
  send('loadComplete', { videoInfo: { watchId: 'sm9', lengthInSeconds: 60 } });
  advance(0.5);
  assert.equal(switched, 0);
  assert.equal(source.paused, false);
});

test('"playing" said again does not move the clock on: it stops a second past the last new position', async () => {
  const { open, send, advance } = setup();
  const told = [];
  const pending = open({ start: 10, notify: name => told.push(name) });
  send('loadComplete', { videoInfo: { lengthInSeconds: 60 } });
  const source = await pending;
  send('statusChange', { playerStatus: 2 });
  send('playerMetadataChange', { currentTime: 10000, duration: 60000 });
  for (let i = 0; i < 12; i++) { advance(0.5); send(i % 2 ? 'statusChange' : 'playerStatusChange', { playerStatus: 2 }); }
  assert.equal(source.position(), 11);
  assert.deepEqual(told, ['play']);
});

test('a small seek before the first play is kept through a report of where the player still stands, and sent when it plays', async () => {
  const { open, send, posted } = setup();
  const pending = open();
  send('loadComplete', { videoInfo: { lengthInSeconds: 60 } });
  const source = await pending;
  source.seek(0.8);
  send('playerMetadataChange', { currentTime: 0, duration: 60000 });
  assert.equal(source.position(), 0.8);
  posted.length = 0;
  send('statusChange', { playerStatus: 2 });
  assert.deepEqual(posted.map(item => item.message.data), [{ time: 800 }]);
  send('playerMetadataChange', { currentTime: 800, duration: 60000 });
  assert.equal(source.position(), 0.8);
});

test('a video longer than a day keeps its length: only a song’s start is limited to a day', async () => {
  const { open, send } = setup();
  const pending = open();
  send('loadComplete', { videoInfo: { lengthInSeconds: 90000 } });
  const source = await pending;
  assert.equal(source.duration(), 90000);
  send('playerMetadataChange', { currentTime: 86460000, duration: 86460000 });
  assert.equal(source.duration(), 86460);
  assert.equal(source.position(), 86460);
});
