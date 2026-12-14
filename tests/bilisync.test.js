'use strict'; // Exercise the Bilibili protocol on both sides of the userscript bridge without network access.
const { suite, assert, expectAll, repoText, builtSite, fakeClock, settled, textAt, vm } = require('./helpers.cjs'),
  B = require('../lib/bilisync');
const { HEADERS, USER_SCRIPT, EDITOR_CSP } = require('../tools/build-site'),
  { compileEditor } = require('./fixtures/editor-script.cjs');
const SCRIPT = repoText('site', USER_SCRIPT),
  bridgeScript = compileEditor('bilibili-bridge.js', 'watchBilibili', 'timesource.js'),
  HOST = B.HOST_ORIGINS[0];
const BVID = 'BV1xx411c7mD',
  OTHER = 'BV1yy411c7mE',
  LINK = { ok: true, platform: 'bilibili', bvid: BVID, aid: null, page: 1, start: null };
const msg = (type, extra = {}) => ({ ns: B.NAMESPACE, v: B.PROTOCOL, type, ...extra });
/** Mimic MessageChannel by cloning messages before delivery on a later turn. */ function channel(queue) {
  const make = () => ({
    onmessage: null,
    closed: false,
    other: null,
    sent: [],
    postMessage(data) {
      if (this.closed) return;
      this.sent.push(data);
      const to = this.other,
        copy = structuredClone(data);
      queue.push(() => {
        if (!to.closed && to.onmessage) to.onmessage({ data: copy });
      });
    },
    close() {
      this.closed = true;
    },
  });
  const port1 = make(),
    port2 = make();
  port1.other = port2;
  port2.other = port1;
  return { port1, port2 };
}
// Userscript in a synthetic player.
function player({
  ancestors = [HOST],
  referrer = undefined,
  top = false,
  nested = false,
  search = `?bvid=${BVID}&p=1&autoplay=0&danmaku=0`,
  video = true,
} = {}) {
  const time = fakeClock(),
    parentPosts = [],
    listeners = { message: [] },
    media = video ? makeVideo() : null;
  const doc = {
    nodes: media ? [media] : [],
    referrer: referrer ?? '',
    querySelectorAll() {
      return this.nodes.filter(node => node.isConnected);
    },
  };
  const parent = {
      postMessage: (data, target, transfer) => parentPosts.push({ data: structuredClone(data), target, transfer }),
    },
    topWindow = nested ? {} : parent;
  const window = {
    addEventListener: (name, fn) => listeners[name].push(fn),
    get parent() {
      return top ? window : parent;
    },
    get top() {
      return top ? window : topWindow;
    },
  };
  const location = { search, ...(ancestors ? { ancestorOrigins: ancestors } : {}) };
  let observer = null;
  vm.runInNewContext(SCRIPT, {
    window,
    document: doc,
    location,
    URL,
    URLSearchParams,
    Promise,
    Object,
    Array,
    Number,
    isFinite,
    Math,
    MutationObserver: class {
      constructor(fn) {
        observer = fn;
      }
      observe() {}
      disconnect() {
        observer = null;
      }
    },
    ...time.timers,
  });
  const send = (data, { origin = HOST, source = parent, ports } = {}) => {
    for (const fn of listeners.message) fn({ data, origin, source, ports });
    time.flush();
  };
  const connect = (options = {}) => {
    const { port1, port2 } = channel(time.queue),
      received = [];
    port1.onmessage = event => received.push(event.data);
    send(msg('connect'), { ports: [port2], ...options });
    return { port: port1, received, script: port2 };
  };
  const listening = () => {
    const link = connect();
    time.advance(0.1);
    return link;
  };
  const mutate = () => {
    if (observer) observer();
    time.advance(0.2);
  };
  function replace(previous, currentTime) {
    if (previous) previous.isConnected = false;
    const video = currentTime === undefined ? null : makeVideo(currentTime);
    if (video) doc.nodes.push(video);
    mutate();
    return video;
  }
  const hellosAfter = seconds => {
    time.advance(seconds);
    return parentPosts.length;
  };
  return { time, parentPosts, listeners, media, location, send, connect, listening, replace, mutate, hellosAfter };
}
function makeVideo(currentTime = 0) {
  const listeners = {};
  return {
    tagName: 'VIDEO',
    isConnected: true,
    currentTime,
    duration: 313,
    paused: true,
    ended: false,
    playbackRate: 1,
    allowPlay: true,
    addEventListener(name, fn) {
      (listeners[name] ||= []).push(fn);
    },
    removeEventListener(name, fn) {
      listeners[name] = (listeners[name] || []).filter(item => item !== fn);
    },
    fire(name) {
      for (const fn of listeners[name] || []) fn({ type: name });
    },
    listening: () => Object.values(listeners).reduce((sum, list) => sum + list.length, 0),
    play() {
      if (!this.allowPlay) {
        const error = new Error('blocked');
        error.name = 'NotAllowedError';
        return Promise.reject(error);
      }
      this.paused = false;
      return Promise.resolve();
    },
    pause() {
      this.paused = true;
    },
  };
}

suite
  .test('the script and the protocol module agree on every constant', () => {
    const constant = name => {
      const found = new RegExp(`var ${name} = (.+);`).exec(SCRIPT);
      assert.ok(found, name);
      return JSON.parse(JSON.stringify(vm.runInNewContext('(' + found[1] + ')')));
    };
    expectAll
      .equal(constant('NAMESPACE'), B.NAMESPACE)
      .equal(constant('PROTOCOL'), B.PROTOCOL)
      .deepEqual(constant('HOST_ORIGINS'), [...B.HOST_ORIGINS]);
    expectAll
      .deepEqual(constant('COMMANDS'), [...B.COMMANDS])
      .deepEqual(constant('RATE'), { ...B.RATE })
      .equal(constant('MAX_TIME'), B.MAX_TIME);
    assert.match(SCRIPT, new RegExp(`@version +${constant('SCRIPT_VERSION').replace(/\./g, '\\.')}\\n`));
  })
  .test('the published script is plain, asks for nothing, and lets no other host in', () => {
    expectAll
      .deepEqual([...B.HOST_ORIGINS], ['https://cheerbook.kozueginko.com'])
      .doesNotMatch(SCRIPT, /localhost|127\.0\.0\.1|\[::1\]|pages\.dev/);
    const header = /\/\/ ==UserScript==\n([\s\S]*?)\/\/ ==\/UserScript==/.exec(SCRIPT)[1];
    const keys = header
      .split('\n')
      .filter(Boolean)
      .map(line => /^\/\/ @(\S+)\s+(.*)$/.exec(line))
      .map(found => [found[1], found[2].trim()]);
    const all = key => keys.filter(([name]) => name === key).map(([, value]) => value);
    expectAll
      .deepEqual(all('match'), ['https://player.bilibili.com/player.html*'])
      .deepEqual(all('grant'), ['none'])
      .deepEqual(all('require'), []);
    expectAll
      .deepEqual(all('include'), [])
      .deepEqual(all('connect'), [])
      .deepEqual(all('license'), ['PolyForm-Noncommercial-1.0.0']);
    assert.deepEqual(all('updateURL'), ['https://cheerbook.kozueginko.com/' + USER_SCRIPT]);
    assert.deepEqual(all('downloadURL'), ['https://cheerbook.kozueginko.com/' + USER_SCRIPT]);
    const code = SCRIPT.replace(/^\s*\/\/.*$/gm, ''); // No network, no storage, no cookies, and no message to any origin but the site's.
    assert.doesNotMatch(
      code,
      /\b(fetch|XMLHttpRequest|WebSocket|sendBeacon|EventSource|localStorage|sessionStorage|indexedDB|cookie|GM_|eval|Function\()/
    );
    assert.doesNotMatch(code, /postMessage\([^)]*['"]\*['"]/);
  })
  .rows(
    'outside a CheerBook page the script does nothing at all',
    () => [
      { top: true },
      { nested: true },
      { ancestors: ['https://elsewhere.example'] },
      { ancestors: [HOST, 'https://elsewhere.example'] },
      { ancestors: ['https://cheerbook.pages.dev'] },
      { ancestors: ['http://127.0.0.1:8080'] },
      { ancestors: null, referrer: 'https://elsewhere.example/page' },
      { ancestors: null, referrer: '' },
      { search: '?bvid=not-a-bvid' },
    ],
    options => {
      const frame = player(options);
      expectAll
        .equal(frame.hellosAfter(30), 0, JSON.stringify(options))
        .equal(frame.listeners.message.length, 0, JSON.stringify(options));
    }
  );
const makePlayer = () => player();
suite
  .from(
    'the script says hello to the site\'s origin only, never to "*", and stops once connected',
    makePlayer,
    frame => {
      assert.equal(frame.parentPosts.length, 1);
      const [first] = frame.parentPosts;
      expectAll
        .equal(first.target, HOST)
        .deepEqual(B.readHello(first.data), { bvid: BVID, aid: null, page: 1, script: '1.0.0' });
      expectAll.equal(frame.hellosAfter(3), 4).ok(frame.parentPosts.every(post => post.target === HOST));
      frame.connect();
      assert.equal(frame.hellosAfter(5), 4);
      assert.equal(
        player({ ancestors: null, referrer: HOST + '/editor/' }).parentPosts[0].target,
        HOST,
        'Referrer fallback without ancestorOrigins'
      );
      assert.equal(player().hellosAfter(120), 20, 'Stop probing after the unanswered attempts');
    }
  )
  .from("the script takes a port only from its parent at the site's origin", makePlayer, frame => {
    const wrongOrigin = frame.connect({ origin: 'https://elsewhere.example' }),
      wrongSource = frame.connect({ source: {} }),
      twoPorts = channel(frame.time.queue);
    frame.send(msg('connect'), { ports: [twoPorts.port2, channel(frame.time.queue).port2] });
    const extraField = channel(frame.time.queue);
    frame.send(msg('connect', { evil: 1 }), { ports: [extraField.port2] });
    frame.time.advance(2);
    assert.equal(wrongOrigin.received.length, 0);
    expectAll
      .equal(wrongSource.received.length, 0)
      .equal(twoPorts.port2.onmessage, null)
      .equal(extraField.port2.onmessage, null);
    const good = frame.listening();
    assert.ok(good.received.length >= 1);
    assert.deepEqual(B.readState(good.received[0]), {
      media: true,
      time: 0,
      duration: 313,
      paused: true,
      rate: 1,
      ended: false,
      event: 'media',
    });
  })
  .from(
    'the script reports media events, beats faster while playing, and answers commands',
    makePlayer,
    async frame => {
      const { port, received } = frame.listening();
      function reports(seconds) {
        received.length = 0;
        frame.time.advance(seconds);
        return received;
      }
      assert.equal(reports(3).length, 3, 'once a second while paused');
      frame.media.paused = false;
      frame.media.fire('play');
      expectAll
        .equal(reports(1).filter(data => data.type === 'state').length, 5, 'the event, then four a second')
        .equal(received[0].event, 'play');
      function ask(...commands) {
        for (const [id, action, value] of commands) port.postMessage({ ...B.commandMessage(id, action, value) });
        frame.time.flush();
        return frame.media;
      }
      received.length = 0;
      expectAll
        .equal(ask([1, 'seek', 100], [2, 'setRate', 0.5], [3, 'pause']).currentTime, 100)
        .equal(frame.media.playbackRate, 0.5);
      expectAll.equal(frame.media.paused, true).equal(ask([4, 'seek', 5000]).currentTime, 313, 'clamped to the video');
      frame.media.allowPlay = false;
      ask([5, 'play']);
      await settled();
      frame.time.flush();
      const acks = received.filter(data => data.type === 'ack').map(B.readAck);
      assert.deepEqual(
        acks.map(ack => [ack.id, ack.ok, ack.error]),
        [
          [1, true, null],
          [2, true, null],
          [3, true, null],
          [4, true, null],
          [5, false, 'notAllowed'],
        ]
      );
    }
  )
  .from(
    'the script refuses unknown commands and values out of range, as the protocol module does',
    () => [
      msg('cmd', { id: 1, action: 'play' }),
      ...[12.5, -1, 86401, Number.NaN, '10'].map((value, i) => msg('cmd', { id: 2 + i, action: 'seek', value })),
      ...[0.25, 2, 4, 0.1].map((value, i) => msg('cmd', { id: 7 + i, action: 'setRate', value })),
      msg('cmd', { id: 11, action: 'eval', value: 'alert(1)' }),
      msg('cmd', { id: 12, action: 'play', value: 1 }),
      msg('cmd', { id: 13, action: 'pause', extra: true }),
      msg('cmd', { id: 14, action: 'navigate', value: 'https://elsewhere.example/' }),
      { ns: B.NAMESPACE, v: 2, type: 'cmd', id: 15, action: 'play' },
      ...[0, 1.5].map(id => msg('cmd', { id, action: 'play' })),
      ...['__proto__', 'toString'].map((action, i) => msg('cmd', { id: 16 + i, action })),
    ],
    async vectors => {
      const frame = player(),
        { port, received } = frame.connect();
      frame.media.allowPlay = true;
      for (const data of vectors) port.postMessage(data);
      frame.time.flush();
      await settled();
      frame.time.flush();
      const acks = new Map(received.filter(data => data.type === 'ack').map(data => [data.id, data]));
      for (const data of vectors) {
        const expected = B.readCommand(data),
          ack = acks.get(data.id);
        if (expected) assert.ok(ack && ack.ok !== false, JSON.stringify(data));
        else if (Number.isSafeInteger(data.id) && data.id >= 1 && data.v === B.PROTOCOL)
          assert.deepEqual(ack && [ack.ok, ack.error], [false, 'rejected'], JSON.stringify(data));
      }
      expectAll.equal(frame.media.playbackRate, 2).equal(frame.media.currentTime, 12.5);
      expectAll
        .equal(B.commandMessage(1, 'eval'), null)
        .equal(B.commandMessage(1, 'seek', -3), null)
        .equal(B.commandMessage(1, 'setRate', 3), null);
    }
  )
  .from(
    'the script follows a <video> that comes late, is replaced, or goes away',
    () => player({ video: false }),
    frame => {
      const { received } = frame.listening();
      assert.equal(received.at(-1).media, false);
      const first = frame.replace(null, 0);
      assert.equal(received.at(-1).media, true);
      const second = frame.replace(first, 42);
      expectAll.equal(first.listening(), 0, 'the old one is let go').equal(received.at(-1).time, 42);
      frame.replace(second);
      assert.equal(received.at(-1).media, false);
    }
  );
// Receiving page.
function page({ link = LINK } = {}) {
  const time = fakeClock(),
    listeners = [];
  const contentWindow = {
      posts: [],
      postMessage(data, target, transfer) {
        this.posts.push({ data, target, transfer });
      },
    },
    frame = { contentWindow };
  const win = {
    addEventListener: (name, fn) => listeners.push(fn),
    removeEventListener: (name, fn) => {
      const at = listeners.indexOf(fn);
      if (at >= 0) listeners.splice(at, 1);
    },
  };
  const doc = { hidden: false };
  const { watchBilibili } = bridgeScript.runInNewContext({
    lib: { bilisync: B },
    MessageChannel: class {
      constructor() {
        return channel(time.queue);
      }
    },
    performance: { now: () => time.state.now * 1000 },
    ...time.timers,
  });
  const calls = [],
    synced = [],
    bridge = watchBilibili(frame, link, {
      notify: name => calls.push(name),
      onSync: player => synced.push(player),
      onLost: reason => calls.push('lost:' + reason),
      onStall: () => calls.push('stall'),
      onBlocked: () => calls.push('blocked'),
      win,
      doc,
      now: () => time.state.now,
    });
  const deliver = (data, { origin = B.PLAYER_ORIGIN, source = contentWindow } = {}) => {
    for (const fn of [...listeners]) fn({ data: structuredClone(data), origin, source });
    time.flush();
  };
  function hello(extra = {}, options) {
    deliver(msg('hello', { bvid: BVID, page: 1, script: '1.0.0', ...extra }), options);
    return contentWindow.posts;
  }
  const scriptPort = () => {
    // The script's end of the port the page handed over.
    const port = contentWindow.posts.at(-1).transfer[0];
    Object.assign(port, { received: [], onmessage: event => port.received.push(event.data) });
    port.state = extra => {
      port.postMessage(
        msg('state', { media: true, time: 0, duration: 313, paused: true, rate: 1, ended: false, ...extra })
      );
      time.flush();
      return calls;
    };
    return port;
  };
  const after = seconds => {
    time.advance(seconds);
    return calls;
  };
  return { time, frame, contentWindow, listeners, doc, calls, synced, bridge, deliver, hello, scriptPort, after };
}
/** A page the script has said hello to, and the script's end of the port the page handed over. */
function linked() {
  const p = page();
  p.hello();
  return [p, p.scriptPort()];
}
suite
  .from(
    "the page answers only its own frame, from the player's origin, for the video it loaded",
    () => page(),
    p => {
      p.hello({}, { origin: 'https://elsewhere.example' });
      p.hello({}, { origin: HOST });
      p.hello({}, { source: {} });
      p.deliver({ ...msg('hello', { bvid: BVID, page: 1 }), v: 2 });
      p.deliver(msg('hello', { bvid: BVID, page: 1, extra: 1 }));
      p.deliver('hello');
      expectAll
        .equal(p.hello({ page: 2 }).length, 0)
        .equal(p.listeners.length, 0, 'a hello for another video ends the watch');
      const q = page();
      assert.equal(q.hello().length, 1);
      const [post] = q.contentWindow.posts;
      expectAll
        .equal(post.target, B.PLAYER_ORIGIN)
        .deepEqual(post.data, B.connectMessage())
        .equal(post.transfer.length, 1);
      const r = page();
      assert.equal(
        r.hello({ bvid: BVID.slice(0, -1) + BVID.slice(-1).toLowerCase() }).length,
        0,
        'A case change selects a different Bilibili video'
      );
      assert.equal(r.listeners.length, 0);
    }
  )
  .from(
    'once the player has a length the page follows it, carrying the position between reports',
    linked,
    ([p, port]) => {
      port.state({ media: false, duration: 0 });
      assert.equal(p.synced.length, 0, 'no <video> yet: still hand timing');
      port.state({ time: 10, paused: false });
      assert.equal(p.synced.length, 1);
      const source = p.synced[0];
      expectAll.equal(source.duration(), 313).equal(source.paused, false);
      p.time.advance(0.2);
      assert.ok(Math.abs(source.position() - 10.2) < 1e-9);
      assert.deepEqual(port.state({ time: 10.25, paused: false }), ['play'], 'already playing when it answered');
      p.calls.length = 0;
      assert.deepEqual(port.state({ time: 60, paused: false }), ['seeked']);
      port.state({ time: 60.1, paused: true, event: 'pause' });
      port.state({ time: 60.1, paused: true, rate: 0.5, event: 'ratechange' });
      assert.deepEqual(
        port.state({ time: 60.1, paused: true, rate: 0.5, duration: 312.2, event: 'ended', ended: true }),
        ['seeked', 'pause', 'ratechange', 'durationchange', 'ended']
      );
      source.seek(30); // Commands go through the port as the protocol has them, the rate kept in range.
      source.setRate(8);
      source.play();
      p.time.flush();
      assert.deepEqual(
        port.received.map(B.readCommand).map(command => [command.action, command.value]),
        [
          ['seek', 30],
          ['setRate', 2],
          ['play', null],
        ]
      );
      assert.equal(source.position(), 30);
      port.postMessage(msg('ack', { id: 3, ok: false, error: 'notAllowed' }));
      port.postMessage(msg('ack', { id: 3, ok: false, error: 'notAllowed' }));
      p.time.flush();
      assert.equal(
        p.calls.filter(name => name === 'blocked').length,
        1,
        'Report a rejected play request to the page exactly once'
      );
    }
  )
  .from(
    'silence, a lost <video> or another video sends the page back to hand timing, once',
    linked,
    ([silent, port]) => {
      port.state({ time: 5 });
      expectAll
        .deepEqual(silent.after(2.9), [])
        .deepEqual(silent.after(0.2), ['lost:silent'])
        .deepEqual(silent.after(10), ['lost:silent']);
      assert.equal(silent.listeners.length, 0);
      const [hidden, quiet] = linked();
      quiet.state({ time: 5 });
      hidden.doc.hidden = true;
      assert.deepEqual(hidden.after(30), [], 'a hidden tab is not judged by its slowed timers');
      hidden.doc.hidden = false;
      assert.deepEqual(hidden.after(3.1), ['lost:silent']);

      const [gone, media] = linked();
      media.state({ time: 5 });
      media.state({ media: false, duration: 0, time: 0 });
      gone.time.advance(1);
      media.state({ time: 5.1 });
      assert.deepEqual(gone.after(2), ['stall'], 'a <video> replaced at once is followed on');
      media.state({ media: false, duration: 0, time: 0 });
      for (let i = 0; i < 3; i++) {
        gone.time.advance(0.9);
        media.state({ media: false, duration: 0, time: 0 });
      }
      assert.deepEqual(gone.calls, ['stall', 'stall', 'lost:noMedia']);
      const [moved, before] = linked();
      before.state({ time: 5 });
      moved.hello({ bvid: OTHER });
      expectAll.deepEqual(moved.calls, ['lost:otherVideo']).ok(before.other.closed, 'the old port is closed');
    }
  )
  .from('after it is let go, nothing from an old port or frame reaches the page', linked, ([p, oldPort]) => {
    oldPort.state({ time: 5 });
    p.hello();
    const newPort = p.scriptPort();
    oldPort.state({ time: 200 });
    assert.equal(p.synced[0].position(), 5, 'After reloading the frame only the new port can report a position');
    newPort.state({ time: 6 });
    expectAll.equal(p.synced[0].position(), 6).deepEqual(p.calls, ['seeked']);
    p.bridge.destroy();
    newPort.state({ time: 300, event: 'ended' });
    p.hello();
    expectAll
      .deepEqual(p.after(30), ['seeked'], 'nothing after it was let go')
      .equal(p.contentWindow.posts.length, 2)
      .equal(p.listeners.length, 0);
    const [next, nextPort] = linked();
    newPort.state({ time: 400 });
    nextPort.state({ time: 1 });
    assert.equal(next.synced[0].position(), 1, 'A second video must ignore messages from the first');
  })
  .from('states and acks that are not exactly the protocol are ignored', linked, ([p, port]) => {
    for (const bad of [
      { time: -1 },
      { time: Number.NaN },
      { time: 1e9 },
      { duration: Infinity },
      { rate: 0 },
      { rate: 100 },
      { paused: 'no' },
      { media: 1 },
      { event: 'navigate' },
      { extra: 'x' },
    ])
      port.state(bad);
    port.postMessage({
      ...msg('state', { media: true, time: 1, duration: 10, paused: true, rate: 1, ended: false }),
      v: 2,
    });
    p.time.flush();
    assert.equal(p.synced.length, 0);
    expectAll
      .equal(B.readAck(msg('ack', { id: 1, ok: true, error: 'failed' })), null)
      .equal(B.readAck(msg('ack', { id: 1, ok: false, error: 'other' })), null);
    expectAll
      .equal(B.readHello(msg('hello', { bvid: BVID, aid: '123', page: 1 })), null)
      .equal(B.readHello(msg('hello', { page: 1 })), null);
  })
  .from(
    'the site publishes the script at its fixed address and keeps its policies',
    () => builtSite(),
    ({ out }) => {
      assert.equal(textAt(out, USER_SCRIPT), SCRIPT, 'byte for byte, with no version stamped in');
      const headers = textAt(out, '_headers');
      assert.equal(headers, HEADERS);
      assert.match(
        headers,
        /\n\/extras\/\*\n {2}Content-Type: text\/javascript; charset=utf-8\n {2}Cache-Control: public, max-age=300\n/
      );
      assert.match(EDITOR_CSP, /script-src 'self';/, 'Only the site and player scripts may run');
      assert.doesNotMatch(headers, /unsafe-inline|unsafe-eval|player\.bilibili\.com[^\n]*script-src/);
      assert.match(textAt(out, 'editor/index.html'), /href="\/extras\/bilibili-sync\.user\.js"/);
      assert.match(textAt(out, 'privacy/index.html'), /Bilibili’s embedded player/);
    }
  )
  .from('the script stops when the page lets it go, and when the player moves to another video', makePlayer, frame => {
    const { port, received } = frame.listening();
    port.postMessage(B.commandMessage(9, 'stop'));
    frame.time.advance(0.1);
    received.length = 0;
    frame.media.fire('play');
    frame.time.advance(5);
    expectAll.equal(received.length, 0, 'no beat, no event').equal(frame.media.listening(), 0);
    frame.connect();
    assert.equal(frame.hellosAfter(2), 1, 'no new hello either');
    const moved = player(),
      watch = moved.listening();
    moved.location.search = `?bvid=${OTHER}&p=1`;
    moved.mutate();
    moved.time.advance(1);
    assert.equal(watch.received.at(-1).media, false);
  });
suite
  .from(
    'the page gives up on a player that keeps no length or plays another length, and follows one already playing',
    linked,
    ([p, port]) => {
      assert.deepEqual(port.state({ time: 12, paused: false }), ['play'], 'already playing when it answered');
      for (let i = 0; i < 4; i++) {
        p.time.advance(0.9);
        port.state({ time: 0, duration: 0, paused: false });
      }
      assert.deepEqual(p.calls, ['play', 'pause', 'stall', 'lost:noMedia']);

      const [, other] = linked();
      other.state({ time: 1 });
      assert.deepEqual(
        other.state({ time: 1, duration: 312.2 }),
        ['durationchange'],
        'a length that moves a little is the same video'
      );
      assert.deepEqual(other.state({ time: 1, duration: 120 }), ['durationchange', 'lost:otherVideo']);
      assert.equal(B.readCommand(other.received.at(-1)).action, 'stop', 'Releasing the control must stop sync');
    }
  )
  .from(
    'while the player has no usable video the position stands still, and a repeated hello does not stop the script',
    linked,
    ([p, port]) => {
      port.state({ time: 40 });
      port.state({ time: 40, paused: false, event: 'play' });
      p.calls.length = 0;
      p.time.advance(0.5);
      assert.deepEqual(port.state({ media: false, duration: 0, time: 0 }), ['pause', 'stall']);
      const at = p.synced[0].position();
      p.time.advance(1.5);
      expectAll.equal(p.synced[0].position(), at, 'no guessing forward').equal(p.synced[0].paused, true);
      assert.deepEqual(
        port.state({ time: 42.1, paused: false }),
        ['pause', 'stall', 'seeked', 'play'],
        'a quality change comes back'
      );

      const [q, first] = linked();
      q.hello();
      assert.ok(first.other.closed, 'A second hello before the first reply must retire the original port');
      assert.deepEqual(first.received, []);
      const [r, never] = linked(); // A player that never comes up with a length is left alone after a while, for good.
      for (let i = 0; i < 25; i++) {
        r.time.advance(1);
        never.state({ time: 0, duration: 0 });
      }
      assert.equal(r.listeners.length, 0);
      never.state({ time: 5 });
      assert.equal(r.synced.length, 0);
      assert.equal(B.readCommand(never.received.at(-1)).action, 'stop');
    }
  )
  .from(
    'a Bilibili video followed through the script has its start where the time runs, as YouTube does',
    () => require('../lib/video'),
    VD => {
      const bilibili = { mode: 'bilibili', link: LINK, start: 26, songStart: 26.7 };
      assert.equal(VD.loadedSongStart(bilibili, 30.1), 26.7, 'by hand: the start it was loaded with');
      assert.equal(
        VD.loadedSongStart({ ...bilibili, synced: true }, 30.1),
        30.1,
        'followed: the start the time runs on'
      );
      assert.equal(
        VD.recordStart({ link: LINK, songStart: 30.1, start: 26 }),
        30.1,
        'Manual timing needs the saved song start'
      );
    }
  );
