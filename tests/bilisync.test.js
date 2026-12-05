'use strict';
// "Bilibili 自动跟随": the protocol (lib/bilisync.js), the user script a visitor may
// install (site/extras/bilibili-sync.user.js) and the page's side (site/editor/bilibili-bridge.js),
// each against made-up windows, frames and ports. All ids and origins are synthetic.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const B = require('../lib/bilisync');
const { buildSite, HEADERS, USER_SCRIPT, EDITOR_CSP } = require('../tools/build-site');

const ROOT = path.join(__dirname, '..');
const SCRIPT = fs.readFileSync(path.join(ROOT, 'site', USER_SCRIPT), 'utf8');
const BRIDGE = fs.readFileSync(path.join(ROOT, 'site/editor/bilibili-bridge.js'), 'utf8');
const HOST = B.HOST_ORIGINS[0];
const BVID = 'BV1xx411c7mD';
const OTHER = 'BV1yy411c7mE';
const LINK = { ok: true, platform: 'bilibili', bvid: BVID, aid: null, page: 1, start: null };
const msg = (type, extra = {}) => ({ ns: B.NAMESPACE, v: B.PROTOCOL, type, ...extra });

// A port pair as MessageChannel makes: messages are structured-cloned and delivered later (also when
// the sender closes right after), never to a closed end.
function channel(queue) {
  const make = () => ({ onmessage: null, closed: false, other: null, sent: [],
    postMessage(data) {
      if (this.closed) return;
      this.sent.push(data);
      const to = this.other, copy = structuredClone(data);
      queue.push(() => { if (!to.closed && to.onmessage) to.onmessage({ data: copy }); });
    },
    close() { this.closed = true; },
  });
  const port1 = make(), port2 = make();
  port1.other = port2; port2.other = port1;
  return { port1, port2 };
}

function clock() {
  const state = { now: 0, timers: new Map(), next: 1, queue: [] };
  const timers = {
    setTimeout: (fn, ms = 0) => { const id = state.next++; state.timers.set(id, { fn, at: state.now + ms / 1000, every: 0 }); return id; },
    setInterval: (fn, ms) => { const id = state.next++; state.timers.set(id, { fn, at: state.now + ms / 1000, every: ms / 1000 }); return id; },
    clearTimeout: id => state.timers.delete(id), clearInterval: id => state.timers.delete(id),
  };
  const flush = () => { while (state.queue.length) state.queue.shift()(); };
  const advance = seconds => {
    flush();
    const until = state.now + seconds;
    for (;;) {
      const due = [...state.timers].filter(([, timer]) => timer.at <= until + 1e-9).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, timer] = due;
      state.now = timer.at;
      if (timer.every) timer.at += timer.every; else state.timers.delete(id);
      timer.fn();
      flush();
    }
    state.now = until;
    flush();
  };
  return { state, timers, flush, advance };
}

// ---------------------------------------------------------------------------------------------
// The script, inside a made-up embed player.

function player({ ancestors = [HOST], referrer = undefined, top = false, nested = false, search = `?bvid=${BVID}&p=1&autoplay=0&danmaku=0`, video = true } = {}) {
  const time = clock();
  const parentPosts = [];
  const listeners = { message: [] };
  const media = video ? makeVideo() : null;
  const doc = { nodes: media ? [media] : [], referrer: referrer ?? '', querySelectorAll() { return this.nodes.filter(node => node.isConnected); } };
  const parent = { postMessage: (data, target, transfer) => parentPosts.push({ data: structuredClone(data), target, transfer }) };
  const topWindow = nested ? {} : parent;
  const window = {
    addEventListener: (name, fn) => listeners[name].push(fn),
    get parent() { return top ? window : parent; },
    get top() { return top ? window : topWindow; },
  };
  const location = { search, ...(ancestors ? { ancestorOrigins: ancestors } : {}) };
  let observer = null;
  const context = {
    window, document: doc, location, URL, URLSearchParams, Promise, Object, Array, Number, isFinite, Math,
    MutationObserver: class { constructor(fn) { observer = fn; } observe() {} disconnect() { observer = null; } },
    ...time.timers,
  };
  vm.runInNewContext(SCRIPT, context);
  const send = (data, { origin = HOST, source = parent, ports } = {}) => { for (const fn of listeners.message) fn({ data, origin, source, ports }); time.flush(); };
  const connect = (options = {}) => {
    const { port1, port2 } = channel(time.state.queue);
    const received = [];
    port1.onmessage = event => received.push(event.data);
    send(msg('connect'), { ports: [port2], ...options });
    return { port: port1, received, script: port2 };
  };
  const mutate = () => { if (observer) observer(); time.advance(0.2); };
  return { time, parentPosts, listeners, media, doc, location, send, connect, mutate };
}

function makeVideo() {
  const listeners = {};
  return {
    tagName: 'VIDEO', isConnected: true, currentTime: 0, duration: 313, paused: true, ended: false, playbackRate: 1, allowPlay: true,
    addEventListener(name, fn) { (listeners[name] ||= []).push(fn); },
    removeEventListener(name, fn) { listeners[name] = (listeners[name] || []).filter(item => item !== fn); },
    fire(name) { for (const fn of listeners[name] || []) fn({ type: name }); },
    listening: () => Object.values(listeners).reduce((sum, list) => sum + list.length, 0),
    play() { if (!this.allowPlay) { const error = new Error('blocked'); error.name = 'NotAllowedError'; return Promise.reject(error); } this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; },
  };
}

test('the script and the protocol module agree on every constant', () => {
  const constant = name => {
    const found = new RegExp(`var ${name} = (.+);`).exec(SCRIPT);
    assert.ok(found, name);
    return JSON.parse(JSON.stringify(vm.runInNewContext('(' + found[1] + ')')));
  };
  assert.equal(constant('NAMESPACE'), B.NAMESPACE);
  assert.equal(constant('PROTOCOL'), B.PROTOCOL);
  assert.deepEqual(constant('HOST_ORIGINS'), [...B.HOST_ORIGINS]);
  assert.deepEqual(constant('COMMANDS'), [...B.COMMANDS]);
  assert.deepEqual(constant('RATE'), { ...B.RATE });
  assert.equal(constant('MAX_TIME'), B.MAX_TIME);
  assert.match(SCRIPT, new RegExp(`@version +${constant('SCRIPT_VERSION').replace(/\./g, '\\.')}\\n`));
});

test('the published script is plain, asks for nothing, and lets no other host in', () => {
  assert.deepEqual([...B.HOST_ORIGINS], ['https://cheerbook.kozueginko.com']);
  assert.doesNotMatch(SCRIPT, /localhost|127\.0\.0\.1|\[::1\]|pages\.dev/);
  const header = /\/\/ ==UserScript==\n([\s\S]*?)\/\/ ==\/UserScript==/.exec(SCRIPT)[1];
  const keys = header.split('\n').filter(Boolean).map(line => /^\/\/ @(\S+)\s+(.*)$/.exec(line)).map(found => [found[1], found[2].trim()]);
  const all = key => keys.filter(([name]) => name === key).map(([, value]) => value);
  assert.deepEqual(all('match'), ['https://player.bilibili.com/player.html*']);
  assert.deepEqual(all('grant'), ['none']);
  assert.deepEqual(all('require'), []);
  assert.deepEqual(all('include'), []);
  assert.deepEqual(all('connect'), []);
  assert.deepEqual(all('license'), ['PolyForm-Noncommercial-1.0.0']);
  assert.deepEqual(all('updateURL'), ['https://cheerbook.kozueginko.com/' + USER_SCRIPT]);
  assert.deepEqual(all('downloadURL'), ['https://cheerbook.kozueginko.com/' + USER_SCRIPT]);
  // No network, no storage, no cookies, and no message to any origin but the site's.
  const code = SCRIPT.replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /\b(fetch|XMLHttpRequest|WebSocket|sendBeacon|EventSource|localStorage|sessionStorage|indexedDB|cookie|GM_|eval|Function\()/);
  assert.doesNotMatch(code, /postMessage\([^)]*['"]\*['"]/);
});

test('outside a CheerBook page the script does nothing at all', () => {
  for (const options of [
    { top: true },
    { nested: true },
    { ancestors: ['https://elsewhere.example'] },
    { ancestors: [HOST, 'https://elsewhere.example'] },
    { ancestors: ['https://cheerbook.pages.dev'] },
    { ancestors: ['http://127.0.0.1:8080'] },
    { ancestors: null, referrer: 'https://elsewhere.example/page' },
    { ancestors: null, referrer: '' },
    { search: '?bvid=not-a-bvid' },
  ]) {
    const frame = player(options);
    frame.time.advance(30);
    assert.equal(frame.parentPosts.length, 0, JSON.stringify(options));
    assert.equal(frame.listeners.message.length, 0, JSON.stringify(options));
  }
});

test('the script says hello to the site\'s origin only, never to "*", and stops once connected', () => {
  const frame = player();
  assert.equal(frame.parentPosts.length, 1);
  const [first] = frame.parentPosts;
  assert.equal(first.target, HOST);
  assert.deepEqual(B.readHello(first.data), { bvid: BVID, aid: null, page: 1, script: '1.0.0' });
  frame.time.advance(3);
  assert.equal(frame.parentPosts.length, 4);
  assert.ok(frame.parentPosts.every(post => post.target === HOST));
  frame.connect();
  frame.time.advance(5);
  assert.equal(frame.parentPosts.length, 4);
  // A browser without ancestorOrigins: the referrer says who embeds it.
  const other = player({ ancestors: null, referrer: HOST + '/editor/' });
  assert.equal(other.parentPosts[0].target, HOST);
  // It gives up after a while when nobody answers.
  const alone = player();
  alone.time.advance(120);
  assert.equal(alone.parentPosts.length, 20);
});

test('the script takes a port only from its parent at the site\'s origin', () => {
  const frame = player();
  const wrongOrigin = frame.connect({ origin: 'https://elsewhere.example' });
  const wrongSource = frame.connect({ source: {} });
  const twoPorts = channel(frame.time.state.queue);
  frame.send(msg('connect'), { ports: [twoPorts.port2, channel(frame.time.state.queue).port2] });
  const extraField = channel(frame.time.state.queue);
  frame.send(msg('connect', { evil: 1 }), { ports: [extraField.port2] });
  frame.time.advance(2);
  assert.equal(wrongOrigin.received.length, 0);
  assert.equal(wrongSource.received.length, 0);
  assert.equal(twoPorts.port2.onmessage, null);
  assert.equal(extraField.port2.onmessage, null);
  const good = frame.connect();
  frame.time.advance(0.1);
  assert.ok(good.received.length >= 1);
  assert.deepEqual(B.readState(good.received[0]), { media: true, time: 0, duration: 313, paused: true, rate: 1, ended: false, event: 'media' });
});

test('the script reports media events, beats faster while playing, and answers commands', async () => {
  const frame = player();
  const { port, received } = frame.connect();
  frame.time.advance(0.1);
  received.length = 0;
  frame.time.advance(3);
  assert.equal(received.length, 3, 'once a second while paused');
  frame.media.paused = false;
  frame.media.fire('play');
  received.length = 0;
  frame.time.advance(1);
  assert.equal(received.filter(data => data.type === 'state').length, 5, 'the event, then four a second');
  assert.equal(received[0].event, 'play');

  const ask = (id, action, value) => port.postMessage({ ...B.commandMessage(id, action, value) });
  received.length = 0;
  ask(1, 'seek', 100);
  ask(2, 'setRate', 0.5);
  ask(3, 'pause');
  frame.time.flush();
  assert.equal(frame.media.currentTime, 100);
  assert.equal(frame.media.playbackRate, 0.5);
  assert.equal(frame.media.paused, true);
  ask(4, 'seek', 5000);
  frame.time.flush();
  assert.equal(frame.media.currentTime, 313, 'clamped to the video');
  frame.media.allowPlay = false;
  ask(5, 'play');
  frame.time.flush();
  await new Promise(resolve => setImmediate(resolve));
  frame.time.flush();
  const acks = received.filter(data => data.type === 'ack').map(B.readAck);
  assert.deepEqual(acks.map(ack => [ack.id, ack.ok, ack.error]), [[1, true, null], [2, true, null], [3, true, null], [4, true, null], [5, false, 'notAllowed']]);
});

test('the script refuses unknown commands and values out of range, as the protocol module does', async () => {
  const vectors = [
    msg('cmd', { id: 1, action: 'play' }),
    msg('cmd', { id: 2, action: 'seek', value: 12.5 }),
    msg('cmd', { id: 3, action: 'seek', value: -1 }),
    msg('cmd', { id: 4, action: 'seek', value: 86401 }),
    msg('cmd', { id: 5, action: 'seek', value: Number.NaN }),
    msg('cmd', { id: 6, action: 'seek', value: '10' }),
    msg('cmd', { id: 7, action: 'setRate', value: 0.25 }),
    msg('cmd', { id: 8, action: 'setRate', value: 2 }),
    msg('cmd', { id: 9, action: 'setRate', value: 4 }),
    msg('cmd', { id: 10, action: 'setRate', value: 0.1 }),
    msg('cmd', { id: 11, action: 'eval', value: 'alert(1)' }),
    msg('cmd', { id: 12, action: 'play', value: 1 }),
    msg('cmd', { id: 13, action: 'pause', extra: true }),
    msg('cmd', { id: 14, action: 'navigate', value: 'https://elsewhere.example/' }),
    { ns: B.NAMESPACE, v: 2, type: 'cmd', id: 15, action: 'play' },
    msg('cmd', { id: 0, action: 'play' }),
    msg('cmd', { id: 1.5, action: 'play' }),
    msg('cmd', { id: 16, action: '__proto__' }),
    msg('cmd', { id: 17, action: 'toString' }),
  ];
  const frame = player();
  const { port, received } = frame.connect();
  frame.media.allowPlay = true;
  for (const data of vectors) port.postMessage(data);
  frame.time.flush();
  await new Promise(resolve => setImmediate(resolve));
  frame.time.flush();
  const acks = new Map(received.filter(data => data.type === 'ack').map(data => [data.id, data]));
  for (const data of vectors) {
    const expected = B.readCommand(data);
    const ack = acks.get(data.id);
    if (expected) assert.ok(ack && ack.ok !== false, JSON.stringify(data));
    else if (Number.isSafeInteger(data.id) && data.id >= 1 && data.v === B.PROTOCOL) assert.deepEqual(ack && [ack.ok, ack.error], [false, 'rejected'], JSON.stringify(data));
  }
  assert.equal(frame.media.playbackRate, 2);
  assert.equal(frame.media.currentTime, 12.5);
  assert.equal(B.commandMessage(1, 'eval'), null);
  assert.equal(B.commandMessage(1, 'seek', -3), null);
  assert.equal(B.commandMessage(1, 'setRate', 3), null);
});

test('the script follows a <video> that comes late, is replaced, or goes away', () => {
  const frame = player({ video: false });
  const { received } = frame.connect();
  frame.time.advance(0.1);
  assert.equal(received.at(-1).media, false);
  const first = makeVideo();
  frame.doc.nodes.push(first);
  frame.mutate();
  assert.equal(received.at(-1).media, true);
  first.isConnected = false;
  const second = makeVideo();
  second.currentTime = 42;
  frame.doc.nodes.push(second);
  frame.mutate();
  assert.equal(first.listening(), 0, 'the old one is let go');
  assert.equal(received.at(-1).time, 42);
  second.isConnected = false;
  frame.mutate();
  assert.equal(received.at(-1).media, false);
});

// ---------------------------------------------------------------------------------------------
// The page's side.

function page({ link = LINK } = {}) {
  const time = clock();
  const listeners = [];
  const contentWindow = { posts: [], postMessage(data, target, transfer) { this.posts.push({ data, target, transfer }); } };
  const frame = { contentWindow };
  const win = { addEventListener: (name, fn) => listeners.push(fn), removeEventListener: (name, fn) => { const at = listeners.indexOf(fn); if (at >= 0) listeners.splice(at, 1); } };
  const doc = { hidden: false };
  const context = {
    lib: { bilisync: B }, MessageChannel: class { constructor() { return channel(time.state.queue); } },
    performance: { now: () => time.state.now * 1000 }, ...time.timers,
  };
  const source = BRIDGE.replace(/^import lib from .*$/m, '').replace(/^export /gm, '');
  vm.runInNewContext(source + '\nthis.watchBilibili = watchBilibili;', context);
  const calls = [];
  const synced = [];
  const bridge = context.watchBilibili(frame, link, {
    notify: name => calls.push(name), onSync: player => synced.push(player), onLost: reason => calls.push('lost:' + reason), onStall: () => calls.push('stall'),
    onBlocked: () => calls.push('blocked'), win, doc, now: () => time.state.now,
  });
  const deliver = (data, { origin = B.PLAYER_ORIGIN, source = contentWindow } = {}) => { for (const fn of [...listeners]) fn({ data: structuredClone(data), origin, source }); time.flush(); };
  const hello = (extra = {}, options) => deliver(msg('hello', { bvid: BVID, page: 1, script: '1.0.0', ...extra }), options);
  // The script's end of the port the page handed over.
  const scriptPort = () => {
    const post = contentWindow.posts.at(-1);
    const port = post.transfer[0];
    port.received = [];
    port.onmessage = event => port.received.push(event.data);
    return port;
  };
  const state = (port, extra = {}) => { port.postMessage(msg('state', { media: true, time: 0, duration: 313, paused: true, rate: 1, ended: false, ...extra })); time.flush(); };
  return { time, frame, contentWindow, listeners, doc, calls, synced, bridge, deliver, hello, scriptPort, state };
}

test('the page answers only its own frame, from the player\'s origin, for the video it loaded', () => {
  const p = page();
  p.hello({}, { origin: 'https://elsewhere.example' });
  p.hello({}, { origin: HOST });
  p.hello({}, { source: {} });
  p.deliver({ ...msg('hello', { bvid: BVID, page: 1 }), v: 2 });
  p.deliver(msg('hello', { bvid: BVID, page: 1, extra: 1 }));
  p.deliver('hello');
  p.hello({ page: 2 });
  assert.equal(p.contentWindow.posts.length, 0);
  assert.equal(p.listeners.length, 0, 'a hello for another video ends the watch');
  const q = page();
  q.hello();
  assert.equal(q.contentWindow.posts.length, 1);
  const [post] = q.contentWindow.posts;
  assert.equal(post.target, B.PLAYER_ORIGIN);
  assert.deepEqual(post.data, B.connectMessage());
  assert.equal(post.transfer.length, 1);
  // BV ids are case-sensitive: one that differs only in case is another video.
  const r = page();
  r.hello({ bvid: BVID.slice(0, -1) + BVID.slice(-1).toLowerCase() });
  assert.equal(r.contentWindow.posts.length, 0);
  assert.equal(r.listeners.length, 0);
});

test('once the player has a length the page follows it, carrying the position between reports', () => {
  const p = page();
  p.hello();
  const port = p.scriptPort();
  p.state(port, { media: false, duration: 0 });
  assert.equal(p.synced.length, 0, 'no <video> yet: still hand timing');
  p.state(port, { time: 10, paused: false });
  assert.equal(p.synced.length, 1);
  const source = p.synced[0];
  assert.equal(source.duration(), 313);
  assert.equal(source.paused, false);
  p.time.advance(0.2);
  assert.ok(Math.abs(source.position() - 10.2) < 1e-9);
  p.state(port, { time: 10.25, paused: false });
  assert.deepEqual(p.calls, ['play'], 'already playing when it answered');
  p.calls.length = 0;
  p.state(port, { time: 60, paused: false });
  assert.deepEqual(p.calls, ['seeked']);
  p.state(port, { time: 60.1, paused: true, event: 'pause' });
  p.state(port, { time: 60.1, paused: true, rate: 0.5, event: 'ratechange' });
  p.state(port, { time: 60.1, paused: true, rate: 0.5, duration: 312.2, event: 'ended', ended: true });
  assert.deepEqual(p.calls, ['seeked', 'pause', 'ratechange', 'durationchange', 'ended']);
  // Commands go through the port as the protocol has them, the rate kept in range.
  source.seek(30);
  source.setRate(8);
  source.play();
  p.time.flush();
  assert.deepEqual(port.received.map(B.readCommand).map(command => [command.action, command.value]), [['seek', 30], ['setRate', 2], ['play', null]]);
  assert.equal(source.position(), 30);
  // The browser refused a play: the page is told, once.
  port.postMessage(msg('ack', { id: 3, ok: false, error: 'notAllowed' }));
  port.postMessage(msg('ack', { id: 3, ok: false, error: 'notAllowed' }));
  p.time.flush();
  assert.equal(p.calls.filter(name => name === 'blocked').length, 1);
});

test('silence, a lost <video> or another video sends the page back to hand timing, once', () => {
  const silent = page();
  silent.hello();
  const port = silent.scriptPort();
  silent.state(port, { time: 5 });
  silent.time.advance(2.9);
  assert.deepEqual(silent.calls, []);
  silent.time.advance(0.2);
  assert.deepEqual(silent.calls, ['lost:silent']);
  silent.time.advance(10);
  assert.deepEqual(silent.calls, ['lost:silent']);
  assert.equal(silent.listeners.length, 0);

  const hidden = page();
  hidden.hello();
  const quiet = hidden.scriptPort();
  hidden.state(quiet, { time: 5 });
  hidden.doc.hidden = true;
  hidden.time.advance(30);
  assert.deepEqual(hidden.calls, [], 'a hidden tab is not judged by its slowed timers');
  hidden.doc.hidden = false;
  hidden.time.advance(3.1);
  assert.deepEqual(hidden.calls, ['lost:silent']);

  const gone = page();
  gone.hello();
  const media = gone.scriptPort();
  gone.state(media, { time: 5 });
  gone.state(media, { media: false, duration: 0, time: 0 });
  gone.time.advance(1);
  gone.state(media, { time: 5.1 });
  gone.time.advance(2);
  assert.deepEqual(gone.calls, ['stall'], 'a <video> replaced at once is followed on');
  gone.state(media, { media: false, duration: 0, time: 0 });
  for (let i = 0; i < 3; i++) { gone.time.advance(0.9); gone.state(media, { media: false, duration: 0, time: 0 }); }
  assert.deepEqual(gone.calls, ['stall', 'stall', 'lost:noMedia']);

  const moved = page();
  moved.hello();
  const before = moved.scriptPort();
  moved.state(before, { time: 5 });
  moved.hello({ bvid: OTHER });
  assert.deepEqual(moved.calls, ['lost:otherVideo']);
  assert.ok(before.other.closed, 'the old port is closed');
});

test('after it is let go, nothing from an old port or frame reaches the page', () => {
  const p = page();
  p.hello();
  const oldPort = p.scriptPort();
  p.state(oldPort, { time: 5 });
  // The frame loaded again: a new port; the old one says nothing any more.
  p.hello();
  const newPort = p.scriptPort();
  p.state(oldPort, { time: 200 });
  assert.equal(p.synced[0].position(), 5);
  p.state(newPort, { time: 6 });
  assert.equal(p.synced[0].position(), 6);
  assert.deepEqual(p.calls, ['seeked']);
  p.bridge.destroy();
  p.state(newPort, { time: 300, event: 'ended' });
  p.hello();
  p.time.advance(30);
  assert.deepEqual(p.calls, ['seeked'], 'nothing after it was let go');
  assert.equal(p.contentWindow.posts.length, 2);
  assert.equal(p.listeners.length, 0);
  // A second watch (another video loaded) hears none of the first one's messages.
  const next = page();
  next.hello();
  const nextPort = next.scriptPort();
  p.state(newPort, { time: 400 });
  next.state(nextPort, { time: 1 });
  assert.equal(next.synced[0].position(), 1);
});

test('states and acks that are not exactly the protocol are ignored', () => {
  const p = page();
  p.hello();
  const port = p.scriptPort();
  for (const bad of [
    { time: -1 }, { time: Number.NaN }, { time: 1e9 }, { duration: Infinity }, { rate: 0 }, { rate: 100 },
    { paused: 'no' }, { media: 1 }, { event: 'navigate' }, { extra: 'x' },
  ]) p.state(port, bad);
  port.postMessage({ ...msg('state', { media: true, time: 1, duration: 10, paused: true, rate: 1, ended: false }), v: 2 });
  p.time.flush();
  assert.equal(p.synced.length, 0);
  assert.equal(B.readAck(msg('ack', { id: 1, ok: true, error: 'failed' })), null);
  assert.equal(B.readAck(msg('ack', { id: 1, ok: false, error: 'other' })), null);
  assert.equal(B.readHello(msg('hello', { bvid: BVID, aid: '123', page: 1 })), null);
  assert.equal(B.readHello(msg('hello', { page: 1 })), null);
});

test('the site publishes the script at its fixed address and keeps its policies', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cheerbook-bilisync-'));
  for (const dir of ['spec', 'site', 'lib']) fs.cpSync(path.join(ROOT, dir), path.join(root, dir), { recursive: true });
  // The Chinese site only: HEADERS is its policy table; other languages add their own rules (tests/i18n-site.test.js).
  fs.cpSync(path.join(ROOT, 'i18n'), path.join(root, 'i18n'), { recursive: true });
  fs.mkdirSync(path.join(root, 'cheers'));
  const out = path.join(root, '_site');
  buildSite(root, out);
  assert.equal(fs.readFileSync(path.join(out, USER_SCRIPT), 'utf8'), SCRIPT, 'byte for byte, with no version stamped in');
  const headers = fs.readFileSync(path.join(out, '_headers'), 'utf8');
  assert.equal(headers, HEADERS);
  assert.match(headers, /\n\/extras\/\*\n {2}Content-Type: text\/javascript; charset=utf-8\n {2}Cache-Control: public, max-age=300\n/);
  // The editor's policy is as it was: scripts from this site (and the video players' own), no inline code.
  assert.match(EDITOR_CSP, /script-src 'self';/);
  assert.doesNotMatch(headers, /unsafe-inline|unsafe-eval|player\.bilibili\.com[^\n]*script-src/);
  const editor = fs.readFileSync(path.join(out, 'editor/index.html'), 'utf8');
  assert.match(editor, /href="\/extras\/bilibili-sync\.user\.js"/);
  assert.match(fs.readFileSync(path.join(out, 'privacy/index.html'), 'utf8'), /Bilibili’s embedded player/);
});

test('the script stops when the page lets it go, and when the player moves to another video', () => {
  const frame = player();
  const { port, received } = frame.connect();
  frame.time.advance(0.1);
  port.postMessage(B.commandMessage(9, 'stop'));
  frame.time.advance(0.1);
  received.length = 0;
  frame.media.fire('play');
  frame.time.advance(5);
  assert.equal(received.length, 0, 'no beat, no event');
  assert.equal(frame.media.listening(), 0);
  frame.connect();
  frame.time.advance(2);
  assert.equal(frame.parentPosts.length, 1, 'no new hello either');

  const moved = player();
  const watch = moved.connect();
  moved.time.advance(0.1);
  moved.location.search = `?bvid=${OTHER}&p=1`;
  moved.mutate();
  moved.time.advance(1);
  assert.equal(watch.received.at(-1).media, false);
});

test('the page gives up on a player that keeps no length or plays another length, and follows one already playing', () => {
  const p = page();
  p.hello();
  const port = p.scriptPort();
  p.state(port, { time: 12, paused: false });
  assert.deepEqual(p.calls, ['play'], 'already playing when it answered');
  for (let i = 0; i < 4; i++) { p.time.advance(0.9); p.state(port, { time: 0, duration: 0, paused: false }); }
  assert.deepEqual(p.calls, ['play', 'pause', 'stall', 'lost:noMedia']);

  const q = page();
  q.hello();
  const other = q.scriptPort();
  q.state(other, { time: 1 });
  q.state(other, { time: 1, duration: 312.2 });
  assert.deepEqual(q.calls, ['durationchange'], 'a length that moves a little is the same video');
  q.state(other, { time: 1, duration: 120 });
  assert.deepEqual(q.calls, ['durationchange', 'lost:otherVideo']);
  // Letting go tells the script to stop.
  assert.equal(B.readCommand(other.received.at(-1)).action, 'stop');
});

test('while the player has no usable video the position stands still, and a repeated hello does not stop the script', () => {
  const p = page();
  p.hello();
  const port = p.scriptPort();
  p.state(port, { time: 40 });
  p.state(port, { time: 40, paused: false, event: 'play' });
  p.calls.length = 0;
  p.time.advance(0.5);
  p.state(port, { media: false, duration: 0, time: 0 });
  assert.deepEqual(p.calls, ['pause', 'stall']);
  const at = p.synced[0].position();
  p.time.advance(1.5);
  assert.equal(p.synced[0].position(), at, 'no guessing forward');
  assert.equal(p.synced[0].paused, true);
  p.state(port, { time: 42.1, paused: false });
  assert.deepEqual(p.calls, ['pause', 'stall', 'seeked', 'play'], 'a quality change comes back');

  // The script said hello twice before the answer reached it: the second port replaces the first,
  // and the first is closed without telling the script to stop.
  const q = page();
  q.hello();
  const first = q.scriptPort();
  q.hello();
  assert.ok(first.other.closed);
  assert.deepEqual(first.received, []);

  // A player that never comes up with a length is left alone after a while, for good.
  const r = page();
  r.hello();
  const never = r.scriptPort();
  for (let i = 0; i < 25; i++) { r.time.advance(1); r.state(never, { time: 0, duration: 0 }); }
  assert.equal(r.listeners.length, 0);
  r.state(never, { time: 5 });
  assert.equal(r.synced.length, 0);
  assert.equal(B.readCommand(never.received.at(-1)).action, 'stop');
});

test('a Bilibili video followed through the script has its start where the time runs, as YouTube does', () => {
  const VD = require('../lib/video');
  const bilibili = { mode: 'bilibili', link: LINK, start: 26, songStart: 26.7 };
  assert.equal(VD.loadedSongStart(bilibili, 30.1), 26.7, 'by hand: the start it was loaded with');
  assert.equal(VD.loadedSongStart({ ...bilibili, synced: true }, 30.1), 30.1, 'followed: the start the time runs on');
  // What is remembered then is the song start, which hand timing uses later without the script.
  assert.equal(VD.recordStart({ link: LINK, songStart: 30.1, start: 26 }), 30.1);
});
