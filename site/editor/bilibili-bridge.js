// "Bilibili 自动跟随", the page's side. Bilibili's embed player cannot be read from this
// page; a visitor who installed this site's user script (site/extras/bilibili-sync.user.js) has it
// reporting from inside the player. Without the script nothing ever arrives and nothing here shows:
// the video stays on hand timing, exactly as before. The messages are lib/bilisync.js.
//
// Only a message from the frame this page made, from Bilibili's player origin, naming the video this
// page loaded, starts the handshake; after it, only the private MessagePort is listened to. Once the
// player has a length, `onSync` gets a source with the same members as site/editor/youtube.js's, for
// the transport (site/editor/timesource.js `useVideo`). Should the script stop answering, lose its
// <video>, or the frame show another video, `onLost` is told once and the connection is let go: the
// page goes back to hand timing and the video stays where it is.
import lib from '/editor/lib.js';

const B = lib.bilisync;

/**
 * Listens for the script in `frame` (an iframe this page made for `link`, a Bilibili link read by
 * lib/video.js). `notify(name)` is told 'play', 'pause', 'ended', 'seeked', 'durationchange' and
 * 'ratechange' once synced; `onSync(source)` once; `onLost(reason)` at most once after that
 * ('silent', 'noMedia', 'otherVideo'); `onStall()` when the player stops reporting a usable video (it
 * may come back within `grace` seconds, or is lost); `onBlocked()` when the browser refuses a play the page asked for.
 * Returns `{ destroy() }`, which lets everything go without telling anyone.
 */
export function watchBilibili(frame, link, {
  notify = () => {}, onSync = () => {}, onLost = () => {}, onBlocked = () => {}, onStall = () => {},
  win = window, doc = document, now = () => performance.now() / 1000,
  silence = 3, grace = 2, wait = 20,
} = {}) {
  let gone = false, synced = false, port = null, quiet = null, missing = null, waiting = null, nextId = 1, length = 0, first = 0;
  const pending = new Map();
  let sample = { time: 0, at: now(), playing: false, rate: 1 };
  const expected = () => (sample.playing ? sample.time + (now() - sample.at) * sample.rate : sample.time);

  // Letting go for good sends `stop` first, so the script lets the player go too (a message sent before
  // the port closes still arrives). A port replaced by a new handshake is only closed: the script may
  // have said hello twice before the first answer reached it, and takes the new port.
  const closePort = (stop = true) => {
    if (!port) return;
    if (stop) { try { port.postMessage(B.commandMessage(nextId++, 'stop')); } catch { /* the frame is gone */ } }
    port.onmessage = null;
    try { port.close(); } catch { /* already closed */ }
    port = null;
  };
  const destroy = () => {
    if (gone) return;
    gone = true;
    win.removeEventListener('message', onWindow);
    closePort();
    clearTimeout(quiet);
    clearTimeout(missing);
    clearTimeout(waiting);
    pending.clear();
  };
  const lose = reason => {
    if (gone) return;
    const was = synced;
    destroy();
    if (was) onLost(reason);
  };
  // No word for `silence` seconds: the script is gone (or never answered the port). A hidden tab's
  // timers are slowed by the browser, so a hidden page waits until it is shown again before deciding.
  const listen = () => {
    clearTimeout(quiet);
    quiet = setTimeout(function wait() {
      if (gone) return;
      if (doc.hidden) { quiet = setTimeout(wait, silence * 1000); return; }
      lose('silent');
    }, silence * 1000);
  };

  const send = (action, value) => {
    if (gone || !port) return;
    const id = nextId++;
    const message = B.commandMessage(id, action, value);
    if (!message) return;
    pending.set(id, action);
    try { port.postMessage(message); } catch { lose('silent'); }
  };

  const source = {
    position: () => Math.min(Math.max(0, expected()), length || Infinity),
    duration: () => length,
    get paused() { return !sample.playing; },
    get rate() { return sample.rate; },
    play: () => send('play'),
    pause: () => send('pause'),
    seek: seconds => {
      const to = Math.min(Math.max(0, Number.isFinite(seconds) ? seconds : 0), length || B.MAX_TIME);
      send('seek', to);
      sample = { ...sample, time: to, at: now() };
      notify('seeked');
    },
    setRate: rate => send('setRate', Math.min(Math.max(Number.isFinite(rate) ? rate : 1, B.RATE.min), B.RATE.max)),
    destroy,
  };

  // Every change is told once, whichever way it was seen (an event from the player, or the beat).
  const take = state => {
    listen();
    if (!state.media || !(state.duration > 0)) {
      // A <video> replaced (another quality) comes back at once; one that stays away, or keeps no
      // length, has gone.
      // Meanwhile the position stands still and the page is told, so nothing is recorded against a guess.
      if (synced && missing === null) {
        missing = setTimeout(() => lose('noMedia'), grace * 1000);
        const playing = sample.playing;
        sample = { ...sample, time: Math.min(expected(), length || Infinity), at: now(), playing: false };
        if (playing) notify('pause');
        onStall();
      }
      return;
    }
    clearTimeout(missing);
    missing = null;
    // The same <video> playing something of another length is another video (a quality keeps it).
    if (synced && Math.abs(state.duration - first) > 3) { lose('otherVideo'); return; }
    const before = sample;
    const jumped = Math.abs(state.time - expected()) > 0.35;
    sample = { time: state.time, at: now(), playing: !state.paused && !state.ended, rate: state.rate };
    if (!synced) {
      clearTimeout(waiting);
      synced = true;
      length = first = state.duration;
      onSync(source);
      // Already playing when the script answered: the page starts following at once.
      if (!gone && sample.playing) notify('play');
      return;
    }
    if (state.duration !== length) { length = state.duration; notify('durationchange'); }
    if (sample.rate !== before.rate) notify('ratechange');
    if (jumped || state.event === 'seeked') notify('seeked');
    if (sample.playing && !before.playing) notify('play');
    else if (!sample.playing && before.playing) notify('pause');
    if (state.event === 'ended') notify('ended');
  };

  const onPort = event => {
    if (gone) return;
    const state = B.readState(event.data);
    if (state) { take(state); return; }
    const ack = B.readAck(event.data);
    if (!ack || !pending.has(ack.id)) return;
    const action = pending.get(ack.id);
    pending.delete(ack.id);
    if (action === 'play' && !ack.ok && ack.error === 'notAllowed') onBlocked();
  };

  function onWindow(event) {
    if (gone || !frame.contentWindow || event.source !== frame.contentWindow || event.origin !== B.PLAYER_ORIGIN) return;
    const hello = B.readHello(event.data);
    if (!hello) return;
    // The frame went on to another video (or is not the one loaded): not followed.
    if (!B.helloMatches(hello, link)) { lose('otherVideo'); return; }
    // A frame that loaded again (or a hello repeated) is given a new port; the old one is closed.
    closePort(false);
    const channel = new MessageChannel();
    port = channel.port1;
    port.onmessage = onPort;
    try {
      event.source.postMessage(B.connectMessage(), B.PLAYER_ORIGIN, [channel.port2]);
    } catch {
      closePort();
      return;
    }
    listen();
    // A player that never comes up with a length within `wait` seconds is left to hand timing for good,
    // so it cannot take the time over in the middle of what the visitor is doing by hand.
    if (!synced) { clearTimeout(waiting); waiting = setTimeout(() => { if (!synced) destroy(); }, wait * 1000); }
  }
  win.addEventListener('message', onWindow);
  return { destroy };
}
