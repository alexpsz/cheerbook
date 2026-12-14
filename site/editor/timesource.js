const MAX_DRIFT = 0.35; // Advance complete YouTube and Bilibili samples between reports. Commands return the actual seek target in seconds.
export const videoJumped = (time, expected) => Math.abs(time - expected) > MAX_DRIFT;
export function sampledVideo(controls, { now, notify, start = 0, minimum = -Infinity }) {
  let time = start,
    at = now(),
    playing = false,
    rate = 1,
    length = 0;
  const expected = () => (playing ? time + (now() - at) * rate : time);
  const source = {
    position: () => Math.min(Math.max(minimum, expected()), length || Infinity),
    duration: () => length,
    get paused() {
      return !playing;
    },
    get rate() {
      return rate;
    },
    play: controls.play,
    pause: controls.pause,
    seek(seconds) {
      time = controls.seek(seconds, length);
      at = now();
      notify('seeked');
    },
    setRate: controls.setRate,
    destroy: controls.destroy,
  };
  function report(seconds, state, initial = false) {
    if (!Number.isFinite(seconds)) return;
    const wasPlaying = playing,
      oldRate = rate,
      jumped = videoJumped(seconds, expected());
    time = seconds;
    at = now();
    playing = !state.paused && !state.ended;
    rate = state.rate;
    const total = state.duration;
    if (Number.isFinite(total) && total > 0 && total !== length) {
      length = total;
      if (!initial) notify('durationchange');
    }
    if (initial) return; // First connection publishes the source before any play notification.
    if (rate !== oldRate) notify('ratechange');
    if (jumped || state.event === 'seeked') notify('seeked');
    if (playing !== wasPlaying) notify(playing ? 'play' : 'pause');
    if (state.event === 'ended') notify('ended');
  }
  function stall() {
    time = Math.min(expected(), length || Infinity);
    if (!playing) return;
    playing = false;
    notify('pause');
  }
  return { source, report, stall };
}
// Use monotonic seconds. Video offset marks song start. During the intro songTime() is negative and position() stays zero.
export function createTransport(
  audio,
  {
    now = () => performance.now() / 1000,
    schedule = (fn, ms) => setTimeout(fn, ms),
    cancel = id => clearTimeout(id),
  } = {}
) {
  let kind = 'none',
    player = null,
    offset = 0,
    held = null;
  const listeners = { play: [], pause: [], ended: [], seeked: [], durationchange: [], ratechange: [] };
  const emit = name => {
    for (const listener of listeners[name]) listener();
  };
  for (const name of Object.keys(listeners))
    audio.addEventListener(name, () => {
      if (kind === 'audio') emit(name);
    });
  const clampOffset = value => (Number.isFinite(value) ? Math.min(Math.max(value, -7200), 86400) : 0),
    positive = value => Number.isFinite(value) && value > 0;
  let length = 0,
    base = 0,
    since = null,
    rate = 1,
    timer = null; // Restart the silent clock's sole end timer on position or rate changes.
  const silentTime = () => (since === null ? base : Math.min(length, base + (now() - since) * rate));
  function resetClock(time, running, speed = rate) {
    base = time;
    rate = speed;
    since = running ? now() : null;
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
    if (running) timer = schedule(finish, Math.max(0, ((length - silentTime()) / rate) * 1000));
  }
  function finish() {
    base = length;
    timer = since = null;
    emit('pause');
    emit('ended');
  }
  function videoTime() {
    // Smooth the display across minor corrections. Keep recorded time exact.
    const at = player.position();
    if (player.paused) {
      held = null;
      return at;
    }
    if (held !== null && at < held && held - at < MAX_DRIFT) return held;
    held = at;
    return at;
  }
  const paused = () => (player ? player.paused : since === null);
  function songTime(shown) {
    if (kind === 'video') return (shown ? videoTime() : player.position()) - offset;
    return kind === 'audio' ? audio.currentTime || 0 : silentTime();
  }
  const position = shown => (kind === 'video' ? Math.max(0, songTime(shown)) : songTime());
  function pause(announce) {
    if (player) player.pause();
    else if (since !== null) {
      resetClock(silentTime(), false);
      if (announce) emit('pause');
    }
  }
  function select(next, source, value) {
    // Pause listeners see the new source. Resized silent playback continues to its new end.
    const from = next === 'silent' || (next === 'audio' && kind !== next) ? position(false) : 0;
    const resizing = next === 'silent' && kind === next && since !== null,
      stopped = kind !== next && !paused();
    if (stopped) pause(false);
    kind = next;
    player = source;
    held = null;
    if (next === 'video') offset = clampOffset(value);
    else if (next === 'audio') {
      if (from > 0 && Number.isFinite(audio.duration) && from < audio.duration) audio.currentTime = from;
    } else {
      length = positive(value) ? value : 0;
      const to = Math.min(Math.max(0, from), length);
      resetClock(to, resizing && to < length);
    }
    if (stopped || (resizing && since === null)) emit('pause');
  }
  return {
    get kind() {
      return kind;
    },
    get ready() {
      return kind === 'audio' || this.duration() > 0;
    },
    get paused() {
      return paused();
    },
    position: () => position(false),
    shownPosition: () => position(true),
    songTime: () => songTime(false),
    shownSongTime: () => songTime(true),
    duration() {
      if (kind === 'audio') return Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      if (kind !== 'video') return length; // Zero before any silent clock has been selected.
      return player.duration() > 0 ? Math.max(0, player.duration() - offset) : 0;
    },
    on(name, listener) {
      listeners[name].push(listener);
    },
    useAudio: () => select('audio', audio),
    useSilent: duration => select('silent', null, duration),
    useVideo: (video, start = 0) => select('video', video, start),
    get videoOffset() {
      return offset;
    },
    setVideoOffset(value) {
      offset = clampOffset(value);
      held = null;
      if (kind === 'video') emit('seeked');
    },
    videoPosition: () => (kind === 'video' ? player.position() : 0),
    notify(name) {
      if (kind !== 'video' || !listeners[name]) return;
      if (name === 'seeked' || name === 'pause' || name === 'ended') held = null;
      emit(name);
    },
    play() {
      if (kind === 'audio') return Promise.resolve(audio.play());
      if (kind === 'video') player.play();
      else if (!(length > 0)) return Promise.reject(new Error('nothing to play'));
      else if (since === null) {
        resetClock(base >= length ? 0 : base, true);
        emit('play');
      }
      return Promise.resolve();
    },
    pause: () => pause(true),
    seek(to) {
      if (kind === 'audio') {
        audio.currentTime = Math.min(Math.max(0, to), this.duration());
        return;
      }
      const time = Math.max(0, Number.isFinite(to) ? to : 0);
      if (kind === 'video') {
        held = null;
        player.seek(Math.max(0, time + offset));
      } else if (kind === 'silent') {
        resetClock(Math.min(time, length), since !== null);
        emit('seeked');
      }
    },
    setRate(speed) {
      const value = positive(speed) ? speed : 1;
      audio.playbackRate = value;
      if (kind === 'video') player.setRate(value);
      resetClock(silentTime(), since !== null, value);
    },
  };
}
