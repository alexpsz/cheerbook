// lib/video.js validates the id. Only the YouTube IFrame Player API controls the frame.
import { sampledVideo } from '/editor/timesource.js';
const API_SRC = 'https://www.youtube.com/iframe_api';
let loading = null;
/** Whether the IFrame Player API is still being fetched (a request is out, neither arrived nor failed yet). */
export function youtubeAPILoading() {
  return loading !== null && !(window.YT && window.YT.Player);
}
/** Loads the IFrame Player API once. Rejects with 'blocked' or 'timeout' when YouTube cannot be reached; a later call tries again. */
export function loadYouTubeAPI({ timeout = 15000 } = {}) {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = reason => {
      clearTimeout(timer);
      script.remove();
      loading = null;
      reject(new Error(reason));
    };
    const timer = setTimeout(() => fail('timeout'), timeout);
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timer);
      resolve(window.YT);
    };
    script.src = API_SRC;
    script.addEventListener('error', () => fail('blocked'));
    document.head.append(script);
  });
  return loading;
}
/** What the player's error codes mean for the visitor (IFrame Player API, onError). */
export const youtubeErrorKind = code =>
  code === 101 || code === 150 ? 'embedDisabled' : code === 100 ? 'gone' : 'failed';
/** A replaced request rejects without touching the new player. After readiness, errors go to onError. */
export async function createYouTubePlayer(
  container,
  id,
  {
    start = 0,
    notify = () => {},
    onError = () => {},
    current = () => true,
    now = () => performance.now() / 1000,
    timeout = 15000,
  } = {}
) {
  const YT = await loadYouTubeAPI({ timeout });
  if (!current()) throw new Error('cancelled');
  return new Promise((resolve, reject) => {
    const holder = document.createElement('div'),
      mount = document.createElement('div'); // Keep the existing cover node and its keyboard focus.
    holder.append(mount);
    for (const child of [...container.children]) if (!child.classList?.contains('video-cover')) child.remove();
    container.prepend(holder);
    let ready = false,
      gone = false,
      timer = null;
    const { source, report } = sampledVideo(
      {
        play: () => player.playVideo(),
        pause: () => player.pauseVideo(),
        seek(seconds) {
          player.seekTo(seconds, true);
          return seconds;
        },
        setRate: rate => {
          player.setPlaybackRate(rate);
        },
        destroy: () => {
          if (gone) return;
          gone = true;
          clearInterval(timer);
          clearTimeout(waiting);
          try {
            player.destroy();
          } catch {
            /* already gone */
          }
          holder.remove();
        },
      },
      { start, now, notify }
    );
    const state = {
      // Read YT properties only after a valid position arrives. Both polls and callbacks enter here.
      get paused() {
        return player.getPlayerState() !== YT.PlayerState.PLAYING;
      },
      get rate() {
        return player.getPlaybackRate() || 1;
      },
      get duration() {
        return player.getDuration();
      },
    };
    const read = () => {
      if (!gone) report(player.getCurrentTime(), state);
    };
    const fail = reason => {
      source.destroy();
      reject(new Error(reason));
    };
    const waiting = setTimeout(() => {
      if (!ready) fail('timeout');
    }, timeout); // The API being there does not mean the player will answer.
    const player = new YT.Player(mount, {
      width: '100%',
      height: '100%',
      videoId: id,
      playerVars: {
        playsinline: 1,
        rel: 0,
        origin: location.origin,
        ...(start > 0 ? { start: Math.floor(start) } : {}),
      },
      events: {
        onReady: () => {
          if (gone) return;
          clearTimeout(waiting);
          if (!current()) {
            fail('cancelled');
            return;
          }
          ready = true;
          read();
          timer = setInterval(read, 250);
          resolve(source);
        },
        onStateChange: event => {
          if (!ready || gone) return;
          read();
          if (event.data === YT.PlayerState.ENDED) notify('ended');
        },
        onPlaybackRateChange: () => {
          if (ready) read();
        },
        onError: event => {
          if (gone) return;
          const kind = youtubeErrorKind(event.data);
          if (!ready) fail(kind);
          else onError(kind);
        },
      },
    });
  });
}
