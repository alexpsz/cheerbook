// A niconico video as the editor's time source, through the message interface
// of niconico's own embed player (embed.nicovideo.jp, `jsapi=1`). Nothing here runs, and nothing is
// fetched from niconico, until the visitor has pasted a link and chosen to load the video. The frame's
// address is built by lib/video.js `niconicoEmbedURL` from a checked id; this file never builds one.
//
// niconico publishes no documentation for this interface. What it does here was taken from the two
// write-ups that agree with each other and with the live player:
//   - zenn.dev/xpadev/articles/8f742c8f8ce3d0 (the message names and their data, 2022–2023)
//   - github.com/piro0919/niconico-embed-player src/embed.ts (checked against the player 2026-10)
// Commands go to the frame as `{ eventName, data, sourceConnectorType: 1, playerId }`, addressed to
// https://embed.nicovideo.jp only. The player answers with the same `playerId`: 'loadComplete' (the
// video's length in `videoInfo.lengthInSeconds`), 'playerMetadataChange' (about four times a second,
// `currentTime` and `duration` in milliseconds), 'statusChange' or the older 'playerStatusChange'
// (`playerStatus` 1 loading, 2 playing, 3 paused, 4 ended) and 'error' (`code`). There is no playback
// rate: it is always 1×. A seek sent before the video has ever played is ignored by the player, so one
// asked for then is sent again when it first plays.
//
// As with YouTube (site/editor/youtube.js), the position is the last report carried forward on the
// page's clock in between, so the cheer band moves smoothly and cannot drift.

const ORIGIN = 'https://embed.nicovideo.jp';
const STATUS = Object.freeze({ loading: 1, playing: 2, paused: 3, ended: 4 });

/** What the player's error codes mean for the visitor (the same kinds as youtube.js `youtubeErrorKind`). */
export function niconicoErrorKind(code) {
  if (code === 'externally_unwatchable') return 'embedDisabled';
  if (code === 'possibly_deleted_video') return 'gone';
  return 'failed';
}

/**
 * Puts the player at `src` (from lib/video.js `niconicoEmbedURL`, made with `playerId`) into
 * `container` and resolves with a source for the transport (site/editor/timesource.js `useVideo`)
 * once the player says the video is loaded.
 *
 * `start` is where the video opens (the `from` the address carries, here exact); `videoId`, when given,
 * is the id the player must report, so another video it moves on to is not followed. `notify(name)` is told
 * 'play', 'pause', 'ended', 'seeked' and 'durationchange'; `onError(kind)` gets 'embedDisabled', 'gone'
 * or 'failed' after it is ready; `onBlocked()` when the browser refused a play the page asked for.
 * `current()` says whether this load is still wanted: one closed or replaced while it waited rejects
 * with 'cancelled'. Rejects with 'timeout' when the player does not come up in time ('failed' when it
 * sent an unclear error meanwhile), or at once with 'embedDisabled' or 'gone'.
 */
export function createNiconicoPlayer(container, src, playerId, {
  start = 0, videoId = null, title = 'niconico', notify = () => {}, onError = () => {}, onBlocked = () => {}, current = () => true,
  win = window, doc = document, now = () => performance.now() / 1000, timeout = 15000,
} = {}) {
  return new Promise((resolve, reject) => {
    const frame = doc.createElement('iframe');
    frame.src = src;
    frame.title = title;
    // The player starts playing only for a press; delegating autoplay lets the page's play button count.
    frame.allow = 'autoplay; fullscreen; picture-in-picture';
    // The frame may run its player and open niconico in a new tab, but can never navigate this page away.
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation');
    container.replaceChildren(frame);

    let ready = false, gone = false, length = 0, played = false, pendingSeek = null, askedPlay = false, reported = null, earlyError = false, foreign = false;
    let sample = { time: start, at: now(), playing: false };
    const expected = () => (sample.playing ? sample.time + (now() - sample.at) : sample.time);
    const post = (eventName, data) => {
      if (gone || !frame.contentWindow) return;
      const message = { eventName, sourceConnectorType: 1, playerId, ...(data ? { data } : {}) };
      try { frame.contentWindow.postMessage(message, ORIGIN); } catch { /* the frame went away */ }
    };
    const setLength = seconds => {
      if (Number.isFinite(seconds) && seconds > 0 && Math.abs(seconds - length) > 0.001) { length = seconds; if (ready) notify('durationchange'); }
    };
    const setPlaying = playing => {
      const before = sample.playing;
      sample = { time: expected(), at: now(), playing };
      if (playing && !before) notify('play');
      else if (!playing && before) notify('pause');
    };

    const onMessage = event => {
      if (gone || event.origin !== ORIGIN || event.source !== frame.contentWindow) return;
      const message = event.data;
      if (!message || typeof message !== 'object' || message.playerId !== playerId) return;
      const data = message.data && typeof message.data === 'object' ? message.data : {};
      switch (message.eventName) {
        case 'loadComplete': {
          // The player may move on to another video (one it recommends at the end): that one is not followed.
          const info = data.videoInfo && typeof data.videoInfo === 'object' ? data.videoInfo : {};
          foreign = videoId !== null && info.watchId !== videoId && info.videoId !== videoId;
          if (foreign) { setPlaying(false); return; }
          setLength(Number(info.lengthInSeconds));
          if (ready) return;
          if (!current()) { fail('cancelled'); return; }
          ready = true;
          clearTimeout(waiting);
          resolve(source);
          return;
        }
        case 'playerMetadataChange': {
          if (foreign) return;
          setLength(Number(data.duration) / 1000);
          const time = Number(data.currentTime) / 1000;
          if (!Number.isFinite(time) || time < 0) return;
          // A seek asked for before the first play waits for it (the player ignores it until then): its
          // reports of the opening second meanwhile do not take the position back.
          if (pendingSeek !== null) return;
          // The player sometimes sends the same position twice; taken again, it would set the clock back.
          if (time === reported && sample.playing) return;
          reported = time;
          // The visitor dragged niconico's own progress bar (as youtube.js judges a jump).
          const jumped = Math.abs(time - expected()) > 0.35;
          sample = { ...sample, time, at: now() };
          if (jumped && ready) notify('seeked');
          return;
        }
        case 'statusChange':
        case 'playerStatusChange': {
          if (foreign) return;
          const status = data.playerStatus;
          if (status === STATUS.playing) {
            askedPlay = false;
            if (!played) {
              played = true;
              if (pendingSeek !== null) { const to = pendingSeek; pendingSeek = null; post('seek', { time: Math.round(to * 1000) }); }
            }
            setPlaying(true);
          } else if (status === STATUS.paused || status === STATUS.ended || status === STATUS.loading) {
            // Paused straight after a play the page asked for, before it ever played: the browser said no.
            if (status === STATUS.paused && askedPlay && !played) { askedPlay = false; onBlocked(); }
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
          const kind = niconicoErrorKind(typeof data.code === 'string' ? data.code : '');
          // Before the video loads, an error that says nothing definite may pass (a first load on a
          // phone has been seen to fail once and then load): it is kept, and the wait goes on.
          if (!ready && kind === 'failed') { earlyError = true; return; }
          if (!ready) fail(kind); else onError(kind);
          return;
        }
        default:
      }
    };

    const source = {
      position: () => Math.min(expected(), length || Infinity),
      duration: () => length,
      get paused() { return !sample.playing; },
      // niconico's player has one speed.
      get rate() { return 1; },
      play: () => { askedPlay = true; post('play'); },
      pause: () => post('pause'),
      seek: seconds => {
        const to = Math.max(0, seconds);
        if (!played) pendingSeek = to;
        post('seek', { time: Math.round(to * 1000) });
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
    const fail = reason => { source.destroy(); reject(new Error(reason)); };
    const waiting = setTimeout(() => { if (!ready) fail(earlyError ? 'failed' : 'timeout'); }, timeout);
    win.addEventListener('message', onMessage);
  });
}
