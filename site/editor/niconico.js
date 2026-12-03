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

// How far the position is carried forward on the page's clock past the player's last report of a new
// position. Reports come about every 0.27 s; when they stop moving while the player still says it is
// playing (a stall it does not report), the clock stops this far on instead of running ahead.
const MAX_AHEAD = 1;
// A seek is over when the player reports a position this close to it: reports still on their way from
// before the seek are not taken for the visitor moving the video back.
const SEEK_NEAR = 1;
// How long a seek waits for that report once the player plays (seconds); then it follows the player again.
const SEEK_WAIT = 4;

/**
 * A number of seconds the player reported (`scale` 1000 for milliseconds); null for anything else (`true`,
 * `null`, a string, NaN, a negative). A length must be above 0. Neither is capped: a video may run longer
 * than the day a song's start may lie in (lib/video.js FILE_START), which the editor checks on its own.
 */
const reportedSeconds = (value, { positive = false, scale = 1000 } = {}) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (positive && value === 0)) return null;
  return value / scale;
};
/** The ids a 'loadComplete' names its video by: only non-empty strings count. */
const reportedIds = info => [info.watchId, info.videoId].filter(id => typeof id === 'string' && id !== '');

/**
 * Puts the player at `src` (from lib/video.js `niconicoEmbedURL`, made with `playerId`) into
 * `container` and resolves with a source for the transport (site/editor/timesource.js `useVideo`)
 * once the player says the video is loaded.
 *
 * `start` is where the video opens (the `from` the address carries, here exact); `videoId`, when given,
 * is the id the player must report. `notify(name)` is told 'play', 'pause', 'ended', 'seeked' and
 * 'durationchange'; `onError(kind)` gets 'embedDisabled', 'gone' or 'failed' after it is ready;
 * `onBlocked()` when the browser refused a play the page asked for; `onSwitched()` once, when the player names
 * another video as the one it loaded (one it recommends): from then on nothing it reports is followed.
 * `onCreate(cancel)` is called at once with a function that lets this load go while it waits (the
 * promise then rejects with 'cancelled'), so closing or replacing the video frees it straight away.
 * `current()` says whether this load is still wanted: one closed or replaced while it waited rejects
 * with 'cancelled'. Rejects with 'timeout' when the player does not come up in time ('failed' when it
 * sent an unclear error meanwhile), or at once with 'embedDisabled' or 'gone'.
 */
export function createNiconicoPlayer(container, src, playerId, {
  start = 0, videoId = null, title = 'niconico', notify = () => {}, onError = () => {}, onBlocked = () => {}, onSwitched = () => {},
  onCreate = () => {}, current = () => true, win = window, doc = document, now = () => performance.now() / 1000, timeout = 15000,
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

    let ready = false, gone = false, length = 0, played = false, askedPlay = false, earlyError = false, foreign = false;
    // Until the player names `videoId` as the video it loaded, what it reports may be about another one
    // (a video it showed first, or one still on its way out): none of it is taken.
    let confirmed = videoId === null;
    // A seek the player has not yet shown: `{ to, until }`; until it first plays, the player ignores
    // seeks, so one asked for then is sent again when it plays, and waits from there.
    let seeking = null;
    // `time` is the player's last report of a new position and `at` when it came; carrying it forward
    // counts from there only, so a repeated "playing" does not move it on.
    let sample = { time: start, at: now(), playing: false };
    const expected = () => (sample.playing ? sample.time + Math.min(now() - sample.at, MAX_AHEAD) : sample.time);
    const post = (eventName, data) => {
      if (gone || !frame.contentWindow) return;
      const message = { eventName, sourceConnectorType: 1, playerId, ...(data ? { data } : {}) };
      try { frame.contentWindow.postMessage(message, ORIGIN); } catch { /* the frame went away */ }
    };
    const setLength = seconds => {
      if (seconds !== null && Math.abs(seconds - length) > 0.001) { length = seconds; if (ready) notify('durationchange'); }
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
            // A load that names no video says nothing about which one is showing: it neither confirms ours
            // nor means the player moved on.
            if (!ids.includes(videoId)) {
              // Another video: before ours loads it is not ours to wait for; after, the player moved on.
              if (ids.length && ready) { setPlaying(false); foreign = true; onSwitched(); }
              return;
            }
            if (!confirmed) {
              // Ours at last: whatever came before was about another video, so it starts over from here.
              confirmed = true;
              length = 0;
              sample = { time: start, at: now(), playing: false };
            }
          }
          setLength(reportedSeconds(info.lengthInSeconds, { positive: true, scale: 1 }));
          if (ready) return;
          if (!current()) { fail('cancelled'); return; }
          ready = true;
          clearTimeout(waiting);
          resolve(source);
          return;
        }
        case 'playerMetadataChange': {
          if (!confirmed) return;
          setLength(reportedSeconds(data.duration, { positive: true }));
          const time = reportedSeconds(data.currentTime);
          // A position past the end of the video (more than a report's worth) is not one it can be at.
          if (time === null || (length > 0 && time > length + 1)) return;
          if (seeking) {
            // Before it first plays the player has not been sent the seek yet (it would ignore it): a report
            // then, however near, is where it still stands, and the seek waits to be sent.
            if (!played) return;
            if (Math.abs(time - seeking.to) > SEEK_NEAR && now() < seeking.until) return;
            seeking = null;
          }
          // The same position again (the player sends some twice, and keeps sending one while it stalls):
          // the clock goes on from the last new one, at most MAX_AHEAD past it.
          if (time === sample.time && sample.playing) return;
          // The visitor dragged niconico's own progress bar (as youtube.js judges a jump).
          const jumped = Math.abs(time - expected()) > 0.35;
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
              if (seeking) { seeking.until = now() + SEEK_WAIT; post('seek', { time: Math.round(seeking.to * 1000) }); }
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
          // Before the video loads, an error that says nothing definite may pass (a first load has been
          // seen to fail once and then load): it is kept, and the wait goes on.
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
        seeking = { to, until: played ? now() + SEEK_WAIT : Infinity };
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
    // Letting go while it waits; once it is ready the source's own destroy() does it.
    onCreate(() => { if (!ready && !gone) fail('cancelled'); });
  });
}
