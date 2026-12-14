// The niconico embed has no published API. Message names and units agree with the live player and
// zenn.dev/xpadev/articles/8f742c8f8ce3d0 and github.com/piro0919/niconico-embed-player (src/embed.ts).
// Unlike YouTube it reports position separately from play state and always plays at 1×.
import { videoJumped } from '/editor/timesource.js';
const ORIGIN = 'https://embed.nicovideo.jp',
  STATUS = Object.freeze({ loading: 1, playing: 2, paused: 3, ended: 4 });
/** What the player's error codes mean for the visitor (the same kinds as youtube.js `youtubeErrorKind`). */
export const niconicoErrorKind = code =>
  code === 'externally_unwatchable' ? 'embedDisabled' : code === 'possibly_deleted_video' ? 'gone' : 'failed';
const MAX_AHEAD = 1; // Reports arrive about every 0.27 s. Extrapolate at most a second through a stall.
const SEEK_NEAR = 1,
  SEEK_WAIT = 4; // After a seek, ignore stale reports until within one second of the target or four seconds elapse.
const reportedIds = info => [info.watchId, info.videoId].filter(id => typeof id === 'string' && id);
// onCreate cancels pending loads. After loadComplete use destroy and onError. Initial errors reject. Switching ends sync via onSwitched.
export function createNiconicoPlayer(
  container,
  src,
  playerId,
  {
    start = 0,
    videoId = null,
    title = 'niconico',
    notify = () => {},
    onError = () => {},
    onBlocked = () => {},
    onSwitched = () => {},
    onCreate = () => {},
    current = () => true,
    win = window,
    doc = document,
    now = () => performance.now() / 1000,
    timeout = 15000,
  } = {}
) {
  return new Promise((resolve, reject) => {
    const frame = doc.createElement('iframe');
    Object.assign(frame, { src, title, allow: 'autoplay; fullscreen; picture-in-picture' }); // Delegate the page's play gesture to the frame.
    // The frame may run its player and open niconico in a new tab, but can never navigate this page away.
    frame.setAttribute(
      'sandbox',
      'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation'
    );
    container.replaceChildren(frame);
    let ready = false,
      gone = false,
      length = 0,
      played = false,
      askedPlay = false,
      earlyError = false,
      foreign = false;
    // Ignore reports until our video is identified. Pre-play seeks must be repeated on first play.
    let confirmed = videoId === null,
      seeking = null,
      sample = { time: start, at: now(), playing: false };
    const expected = () => (sample.playing ? sample.time + Math.min(now() - sample.at, MAX_AHEAD) : sample.time);
    const post = (eventName, data) => {
      if (gone || !frame.contentWindow) return;
      const message = { eventName, sourceConnectorType: 1, playerId, ...(data ? { data } : {}) };
      try {
        frame.contentWindow.postMessage(message, ORIGIN);
      } catch {
        /* the frame went away */
      }
    };
    const sendSeek = () => {
      seeking.until = played ? now() + SEEK_WAIT : Infinity;
      post('seek', { time: Math.round(seeking.to * 1000) });
    };
    const setLength = (value, scale = 1000) => {
      if (!Number.isFinite(value) || value <= 0 || Math.abs(value / scale - length) <= 0.001) return;
      length = value / scale;
      if (ready) notify('durationchange');
    };
    const setPlaying = playing => {
      if (playing === sample.playing) return;
      sample = { time: expected(), at: now(), playing };
      notify(playing ? 'play' : 'pause');
    };
    const onMessage = event => {
      if (gone || foreign || event.origin !== ORIGIN || event.source !== frame.contentWindow) return;
      const message = event.data;
      if (!message || typeof message !== 'object' || message.playerId !== playerId) return;
      const data = message.data && typeof message.data === 'object' ? message.data : {};
      switch (message.eventName) {
        case 'loadComplete': {
          const info = data.videoInfo && typeof data.videoInfo === 'object' ? data.videoInfo : {};
          if (videoId !== null) {
            const ids = reportedIds(info);
            if (!ids.includes(videoId)) {
              // No id cannot confirm a switch. An explicit different id after readiness can.
              if (ids.length && ready) {
                setPlaying(false);
                foreign = true;
                onSwitched();
              }
              return;
            }
            confirmed = true; // No position, length or status was accepted before this id.
          }
          setLength(info.lengthInSeconds, 1);
          if (ready) return;
          if (!current()) {
            fail('cancelled');
            return;
          }
          ready = true;
          clearTimeout(waiting);
          resolve(source);
          return;
        }
        case 'playerMetadataChange': {
          if (!confirmed) return;
          setLength(data.duration);
          if (!Number.isFinite(data.currentTime) || data.currentTime < 0) return;
          const time = data.currentTime / 1000;
          if (length > 0 && time > length + 1) return;
          if (seeking) {
            if (!played || (Math.abs(time - seeking.to) > SEEK_NEAR && now() < seeking.until)) return;
            seeking = null;
          }
          if (time === sample.time && sample.playing) return; // Duplicates during a stall must not restart extrapolation.
          const jumped = videoJumped(time, expected());
          sample = { ...sample, time, at: now() };
          if (jumped && ready) notify('seeked');
          return;
        }
        case 'statusChange':
        case 'playerStatusChange': {
          if (!confirmed) return;
          const status = data.playerStatus;
          if (status === STATUS.playing) {
            askedPlay = false;
            if (!played) {
              played = true;
              if (seeking) sendSeek();
            }
            setPlaying(true);
          } else if (status === STATUS.paused || status === STATUS.ended || status === STATUS.loading) {
            // Paused before first play means blocked.
            if (status === STATUS.paused && askedPlay && !played) {
              askedPlay = false;
              onBlocked();
            }
            setPlaying(false);
            if (status === STATUS.ended && ready) notify('ended');
          }
          return;
        }
        case 'player-error:video:play':
          askedPlay = false;
          if (ready) onBlocked();
          return;
        case 'error': {
          const kind = niconicoErrorKind(data.code);
          if (!ready && kind === 'failed') {
            earlyError = true;
            return;
          } // Generic errors can precede a successful load. Remember them for the timeout.
          if (!ready) fail(kind);
          else onError(kind);
          return;
        }
      }
    };
    const source = {
      position: () => Math.min(expected(), length || Infinity),
      duration: () => length,
      get paused() {
        return !sample.playing;
      },
      get rate() {
        return 1;
      },
      play: () => {
        askedPlay = true;
        post('play');
      },
      pause: () => post('pause'),
      seek: seconds => {
        const to = Math.max(0, seconds);
        seeking = { to };
        sendSeek();
        sample = { ...sample, time: to, at: now() };
        notify('seeked');
      },
      setRate: () => {},
      destroy: () => {
        if (gone) return;
        gone = true;
        clearTimeout(waiting);
        win.removeEventListener('message', onMessage);
        frame.remove();
      },
    };
    const fail = reason => {
      source.destroy();
      reject(new Error(reason));
    };
    const waiting = setTimeout(() => {
      if (!ready) fail(earlyError ? 'failed' : 'timeout');
    }, timeout);
    win.addEventListener('message', onMessage);
    onCreate(() => {
      if (!ready && !gone) fail('cancelled');
    });
  });
}
