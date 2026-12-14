// Connect only the chosen Bilibili frame, then use only its private port. Missing script or lost sync leaves manual timing.
import { sampledVideo } from '/editor/timesource.js';
import lib from '/editor/lib.js';
const B = lib.bilisync;
export function watchBilibili(
  frame,
  link,
  {
    // Wait for duration. Report stalls and at most one loss. Teardown is silent. Waits are in seconds.
    notify = () => {},
    onSync = () => {},
    onLost = () => {},
    onBlocked = () => {},
    onStall = () => {},
    win = window,
    doc = document,
    now = () => performance.now() / 1000,
    silence = 3,
    grace = 2,
    wait = 20,
  } = {}
) {
  let gone = false,
    synced = false,
    port = null,
    quiet = null,
    missing = null,
    waiting = null,
    nextId = 1,
    first = 0;
  const pending = new Map();
  /** Only final closure sends stop. A repeated hello replaces the old port without stopping playback. */ const closePort =
    (stop = true) => {
      if (!port) return;
      if (stop) {
        try {
          port.postMessage(B.commandMessage(nextId++, 'stop'));
        } catch {
          /* the frame is gone */
        }
      }
      port.onmessage = null;
      try {
        port.close();
      } catch {
        /* already closed */
      }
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
    destroy();
    if (synced) onLost(reason);
  };
  const listen = () => {
    // Hidden tabs throttle timers. Check the silence timeout only when visible again.
    clearTimeout(quiet);
    quiet = setTimeout(function wait() {
      if (gone) return;
      if (doc.hidden) {
        quiet = setTimeout(wait, silence * 1000);
        return;
      }
      lose('silent');
    }, silence * 1000);
  };
  const send = (action, value) => {
    if (gone || !port) return;
    const id = nextId++,
      message = B.commandMessage(id, action, value);
    if (!message) return;
    pending.set(id, action);
    try {
      port.postMessage(message);
    } catch {
      lose('silent');
    }
  };
  const { source, report, stall } = sampledVideo(
    {
      play: () => send('play'),
      pause: () => send('pause'),
      seek(seconds, length) {
        const to = Math.min(Math.max(0, Number.isFinite(seconds) ? seconds : 0), length || B.MAX_TIME);
        send('seek', to);
        return to;
      },
      setRate: rate => send('setRate', Math.min(Math.max(Number.isFinite(rate) ? rate : 1, B.RATE.min), B.RATE.max)),
      destroy,
    },
    { now, notify, minimum: 0 }
  );
  const take = state => {
    listen();
    if (!state.media || !(state.duration > 0)) {
      if (synced && missing === null) {
        // A quality change can temporarily replace the video. Freeze time until it returns.
        missing = setTimeout(() => lose('noMedia'), grace * 1000);
        stall();
        onStall();
      }
      return;
    }
    clearTimeout(missing);
    missing = null;
    if (synced && Math.abs(state.duration - first) > 3) return lose('otherVideo'); // New duration means a new video. Quality keeps duration.
    report(state.time, state, !synced);
    if (synced) return;
    clearTimeout(waiting);
    synced = true;
    first = state.duration;
    onSync(source);
    if (!gone && !source.paused) notify('play');
  };
  const onPort = event => {
    if (gone) return;
    const state = B.readState(event.data);
    if (state) return take(state);
    const ack = B.readAck(event.data);
    if (!ack || !pending.has(ack.id)) return;
    const action = pending.get(ack.id);
    pending.delete(ack.id);
    if (action === 'play' && !ack.ok && ack.error === 'notAllowed') onBlocked();
  };
  function onWindow(event) {
    if (gone || !frame.contentWindow || event.source !== frame.contentWindow || event.origin !== B.PLAYER_ORIGIN)
      return;
    const hello = B.readHello(event.data);
    if (!hello) return;
    if (!B.helloMatches(hello, link)) return lose('otherVideo'); // The frame went on to another video (or is not the one loaded): not followed.
    closePort(false); // A frame that loaded again (or a hello repeated) is given a new port; the old one is closed.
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
    // After wait seconds without a duration, stay manual to avoid taking over mid-edit.
    if (!synced) {
      clearTimeout(waiting);
      waiting = setTimeout(() => {
        if (!synced) destroy();
      }, wait * 1000);
    }
  }
  win.addEventListener('message', onWindow);
  return { destroy };
}
