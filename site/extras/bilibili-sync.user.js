// ==UserScript==
// @name         CheerBook · Bilibili 自动跟随
// @namespace    https://cheerbook.kozueginko.com/
// @version      1.0.0
// @description  在 CheerBook 制作页内嵌的 Bilibili 播放器里读取播放进度，让应援跟着视频走。只在被 CheerBook 内嵌时工作，不联网。
// @license      PolyForm-Noncommercial-1.0.0
// @homepageURL  https://github.com/alexpsz/cheerbook
// @supportURL   https://github.com/alexpsz/cheerbook/issues
// @downloadURL  https://cheerbook.kozueginko.com/extras/bilibili-sync.user.js
// @updateURL    https://cheerbook.kozueginko.com/extras/bilibili-sync.user.js
// @match        https://player.bilibili.com/player.html*
// @grant        none
// @run-at       document-start
// ==/UserScript==

// CheerBook (https://github.com/alexpsz/cheerbook), PolyForm Noncommercial License 1.0.0. What this script does, all of it:
//
// - It runs only in Bilibili's own embed player, and only when that player is the direct child of a
//   CheerBook page (https://cheerbook.kozueginko.com). Anywhere else it stops at once: no listener,
//   no message.
// - It reads the standard <video> element of the player (position, length, paused, rate) and tells
//   the CheerBook page that embeds it, so the cheers follow the video. Its messages go to CheerBook's
//   origin only, never '*'.
// - It does what that page asks and nothing else: play, pause, seek within the video, set the rate
//   between 0.25× and 2×, and stop (let the page go and stop watching the player).
// - It makes no network request, reads no cookie or storage, and uses no Bilibili interface: if
//   Bilibili changes its player, the page quietly goes back to timing by hand.
//
// The protocol is lib/bilisync.js in the CheerBook repository; tests there hold this copy to it.
(function () {
  'use strict';
  var NAMESPACE = 'cheerbook-bilibili-sync';
  var PROTOCOL = 1;
  var SCRIPT_VERSION = '1.0.0';
  var HOST_ORIGINS = ['https://cheerbook.kozueginko.com'];
  var COMMANDS = ['play', 'pause', 'seek', 'setRate', 'stop'];
  var RATE = { min: 0.25, max: 2 };
  var MAX_TIME = 86400;

  // Only as the direct child of a top-level CheerBook page.
  if (window.top === window || window.parent !== window.top) return;
  var host = null;
  var ancestors = location.ancestorOrigins;
  if (ancestors && typeof ancestors.length === 'number') {
    if (ancestors.length !== 1 || HOST_ORIGINS.indexOf(ancestors[0]) < 0) return;
    host = ancestors[0];
  } else {
    // Browsers without ancestorOrigins: the referrer (the site sends its origin). Without one, the
    // embedder cannot be told, and the script does not start.
    var from = '';
    try {
      from = document.referrer ? new URL(document.referrer).origin : '';
    } catch (error) {
      return;
    }
    if (HOST_ORIGINS.indexOf(from) < 0) return;
    host = from;
  }

  // Which video this player shows, as CheerBook asked for it.
  var params = new URLSearchParams(location.search);
  var bvid = /^BV[0-9A-Za-z]{10}$/.test(params.get('bvid') || '') ? params.get('bvid') : null;
  var aid = !bvid && /^[1-9][0-9]{0,14}$/.test(params.get('aid') || '') ? params.get('aid') : null;
  if (!bvid && !aid) return;
  var part = /^[0-9]{1,4}$/.test(params.get('p') || '') ? Number(params.get('p')) : 1;
  var page = part >= 1 && part <= 1000 ? part : 1;

  // The player went on to another video in the same page: it is not the one CheerBook loaded.
  var sameVideo = function () {
    var now = new URLSearchParams(location.search);
    return (
      (now.get('bvid') || null) === bvid &&
      (bvid ? true : now.get('aid') === aid) &&
      (now.get('p') || '1') === (params.get('p') || '1')
    );
  };
  var plain = function (value) {
    return (
      !!value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
    );
  };
  var ours = function (data) {
    return plain(data) && data.ns === NAMESPACE && data.v === PROTOCOL && typeof data.type === 'string';
  };
  var onlyKeys = function (data, keys) {
    return Object.keys(data).every(function (key) {
      return keys.indexOf(key) >= 0;
    });
  };
  var inTime = function (value) {
    return typeof value === 'number' && isFinite(value) && value >= 0 && value <= MAX_TIME;
  };

  /** A command from the page: exactly one of the four, with a value in range; null for anything else. */
  function readCommand(data) {
    if (!ours(data) || data.type !== 'cmd' || !onlyKeys(data, ['ns', 'v', 'type', 'id', 'action', 'value']))
      return null;
    var id = data.id,
      action = data.action,
      value = data.value;
    if (!Number.isSafeInteger(id) || id < 1 || COMMANDS.indexOf(action) < 0) return null;
    if (action === 'seek') return inTime(value) ? { id: id, action: action, value: value } : null;
    if (action === 'setRate')
      return typeof value === 'number' && value >= RATE.min && value <= RATE.max
        ? { id: id, action: action, value: value }
        : null;
    return value === undefined ? { id: id, action: action, value: null } : null;
  }

  var video = null,
    port = null,
    beat = null,
    helloTimer = null,
    hellos = 0,
    checking = false,
    stopped = false,
    watcher = null;
  // Media events, and the name the page knows each by.
  var EVENTS = {
    play: 'play',
    playing: 'play',
    pause: 'pause',
    seeked: 'seeked',
    ended: 'ended',
    ratechange: 'ratechange',
    durationchange: 'durationchange',
    loadedmetadata: 'durationchange',
    emptied: 'media',
  };
  var number = function (value) {
    return typeof value === 'number' && isFinite(value) && value >= 0 ? Math.min(value, MAX_TIME) : 0;
  };
  var usable = function (node) {
    return (
      !stopped &&
      !!node &&
      node.isConnected &&
      sameVideo() &&
      typeof node.play === 'function' &&
      typeof node.pause === 'function' &&
      'currentTime' in node
    );
  };

  function snapshot(event) {
    var ok = usable(video);
    var rate =
      ok && typeof video.playbackRate === 'number' && video.playbackRate >= 0.0625 && video.playbackRate <= 16
        ? video.playbackRate
        : 1;
    var state = {
      ns: NAMESPACE,
      v: PROTOCOL,
      type: 'state',
      media: ok,
      time: ok ? number(video.currentTime) : 0,
      duration: ok ? number(video.duration) : 0,
      paused: ok ? !!video.paused : true,
      rate: rate,
      ended: ok ? !!video.ended : false,
    };
    if (event) state.event = event;
    return state;
  }
  function send(event) {
    if (!port) return;
    try {
      port.postMessage(snapshot(event));
    } catch (error) {
      /* the page went away */
    }
  }
  // Four times a second while playing, once a second while paused: the page's sign that this is alive.
  function pace() {
    clearInterval(beat);
    if (port) beat = setInterval(send, usable(video) && !video.paused ? 250 : 1000);
  }
  function onMedia(event) {
    send(EVENTS[event.type]);
    if (event.type === 'play' || event.type === 'playing' || event.type === 'pause' || event.type === 'ended') pace();
  }
  function bind(node) {
    if (node === video) return;
    var name;
    if (video) for (name in EVENTS) video.removeEventListener(name, onMedia);
    video = node;
    if (video) for (name in EVENTS) video.addEventListener(name, onMedia);
    send('media');
    pace();
  }
  // The <video> may come late, or be replaced (another quality); the player's DOM is watched for it.
  function find() {
    if (usable(video)) return video;
    var nodes = document.querySelectorAll('video, bwp-video');
    for (var i = 0; i < nodes.length; i++) if (usable(nodes[i])) return nodes[i];
    return null;
  }
  function check() {
    if (checking) return;
    checking = true;
    setTimeout(function () {
      checking = false;
      bind(find());
    }, 100);
  }
  watcher = new MutationObserver(check);
  watcher.observe(document, { childList: true, subtree: true });

  // The page is done with this player: nothing more is sent, watched or done.
  function stop() {
    stopped = true;
    clearInterval(beat);
    clearInterval(helloTimer);
    watcher.disconnect();
    var last = port;
    port = null;
    if (last) {
      last.onmessage = null;
      try {
        last.close();
      } catch (error) {
        /* already closed */
      }
    }
    bind(null);
  }

  function reply(id, ok, error) {
    if (!port) return;
    var ack = { ns: NAMESPACE, v: PROTOCOL, type: 'ack', id: id, ok: ok };
    if (!ok) ack.error = error;
    try {
      port.postMessage(ack);
    } catch (failure) {
      /* the page went away */
    }
  }
  function run(command) {
    if (command.action === 'stop') {
      stop();
      return;
    }
    if (!usable(video)) {
      reply(command.id, false, 'noMedia');
      return;
    }
    try {
      if (command.action === 'play') {
        // Browsers refuse a play the viewer has not started in this frame once (NotAllowedError).
        Promise.resolve(video.play()).then(
          function () {
            reply(command.id, true);
          },
          function (error) {
            reply(command.id, false, error && error.name === 'NotAllowedError' ? 'notAllowed' : 'failed');
          }
        );
        return;
      }
      if (command.action === 'pause') video.pause();
      else if (command.action === 'seek')
        video.currentTime = Math.min(command.value, number(video.duration) || MAX_TIME);
      else video.playbackRate = command.value;
      reply(command.id, true);
    } catch (error) {
      reply(command.id, false, 'failed');
    }
  }
  function onCommand(event) {
    var data = event.data,
      command = readCommand(data);
    if (command) {
      run(command);
      return;
    }
    if (plain(data) && Number.isSafeInteger(data.id) && data.id >= 1) reply(data.id, false, 'rejected');
  }

  // The page answers `hello` with `connect` and a private port; nothing else from the window is read.
  window.addEventListener('message', function (event) {
    if (stopped || event.source !== window.parent || event.origin !== host) return;
    var data = event.data;
    if (!ours(data) || data.type !== 'connect' || Object.keys(data).length !== 3) return;
    if (!event.ports || event.ports.length !== 1) return;
    if (port) {
      try {
        port.close();
      } catch (error) {
        /* already closed */
      }
    }
    port = event.ports[0];
    port.onmessage = onCommand;
    clearInterval(helloTimer);
    bind(find());
    send('media');
    pace();
  });

  function hello() {
    if (port || hellos >= 20) {
      clearInterval(helloTimer);
      return;
    }
    hellos++;
    var message = { ns: NAMESPACE, v: PROTOCOL, type: 'hello', page: page, script: SCRIPT_VERSION };
    if (bvid) message.bvid = bvid;
    else message.aid = aid;
    try {
      window.parent.postMessage(message, host);
    } catch (error) {
      /* not CheerBook after all */
    }
  }
  hello();
  helloTimer = setInterval(hello, 1000);
})();
