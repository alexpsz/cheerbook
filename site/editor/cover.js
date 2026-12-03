// The cover the home page's click left in the video area (/editor/cover-sync.js drew it before the first frame),
// handed over to the YouTube player (continuity). It lies over the player, in the same 16:9 frame,
// while the player loads underneath, and goes:
// - once the player is ready: at once if the video is already playing, otherwise after a short moment (READY_HOLD:
//   a phone often blocks playing by itself after a page change, and the cover must never hide the player's own
//   play button), by fading out;
// - when the editor turns out not to load that video (another video, none, or the visitor closed it): at once;
// - when the video fails, or nothing is ready after STALL: it stays, saying so, with "重试" (the editor loads the
//   video again) and "在 YouTube 打开"; a player that becomes ready after all still takes over.
// The editor tells it what its video is doing through track() whenever it draws the video area, and once through
// settle() when it has decided what to load; while the cover holds the place, the area stays open (renderVideo).
// Pure DOM, no network; the words come from the editor (bind).

/** How long a ready player that is not playing stays under the cover (ms). */
export const READY_HOLD = 350;
/** How long the cover waits for a player before saying it failed (ms). */
export const STALL = 6000;

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * One cover's hand-over. `note`: { id, element } as cover-sync.js left it (null: there is none, and every call is a
 * no-op that holds nothing). `options`: timers and the reduced-motion question, replaceable in tests.
 */
export function createCover(note, { setTimeout: later = globalThis.setTimeout, clearTimeout: cancel = globalThis.clearTimeout, fadeMs = fadeDuration } = {}) {
  const element = note && note.element && YOUTUBE_ID.test(note.id) ? note.element : null;
  // waiting → (ready → leaving) | failed → … → gone. `seen`: the editor has shown this video at least once.
  let phase = element ? 'waiting' : 'gone';
  let seen = false, settled = false, retrying = false, failure = null;
  let stall = null, hold = null, fade = null;
  let words = key => key, retry = () => {}, changed = () => {};
  const frame = element ? element.parentNode : null;
  const root = element ? element.ownerDocument.documentElement : null;

  // The player replaces the frame's content when it is created: the cover goes back on top of it.
  const keep = element && typeof MutationObserver === 'function' ? new MutationObserver(() => {
    if (holding() && frame && !element.isConnected) frame.append(element);
  }) : null;
  if (keep && frame) keep.observe(frame, { childList: true });
  // Counted from when the editor starts loading the cover's video, not from the page's start.
  const wait = () => { if (stall !== null) cancel(stall); stall = later(() => { if (phase === 'waiting') fail('stalled'); }, STALL); };

  function holding() { return phase !== 'gone'; }

  /** Runs `load` (the editor loading the cover's video again) without taking its passing close for the end. */
  function reloading(load) {
    retrying = true;
    try { load(); } finally { retrying = false; }
  }

  /** Whether keyboard focus is on the cover (its message, its buttons). */
  function focused() {
    const active = element.ownerDocument.activeElement;
    return !!active && (active === element || (typeof element.contains === 'function' && element.contains(active)));
  }

  /**
   * Focus taken off the cover as what it was on goes: to the player if it is there, otherwise the play button, otherwise
   * the video area itself; while the video loads again, to the cover's own "connecting" message.
   */
  function handFocus(toCover) {
    const doc = element.ownerDocument;
    if (toCover) {
      element.removeAttribute('aria-hidden');
      element.setAttribute('role', 'status');
      element.setAttribute('aria-label', words('editor.cover.loading'));
      element.tabIndex = -1;
      element.focus({ preventScroll: true });
      return;
    }
    const play = doc.getElementById('play');
    const target = frame.querySelector('iframe') || (play && !play.disabled ? play : null) || frame;
    if (target === frame) frame.tabIndex = -1;
    target.focus({ preventScroll: true });
  }

  function end() {
    if (phase === 'gone') return;
    phase = 'gone';
    for (const timer of [stall, hold, fade]) if (timer !== null) cancel(timer);
    keep?.disconnect();
    const had = focused();
    element.remove();
    if (had) handFocus(false);
    root.removeAttribute('data-cover');
    root.removeAttribute('data-cover-morph');
    // The editor draws the video area again without the cover (it may close, if no video came).
    Promise.resolve().then(() => changed());
  }

  function leave() {
    if (phase === 'leaving' || phase === 'gone') return;
    phase = 'leaving';
    clearProblem();
    element.dataset.state = 'leaving';
    root.setAttribute('data-cover', 'leaving');
    const ms = fadeMs(element);
    if (ms <= 0) { end(); return; }
    element.addEventListener('transitionend', end, { once: true });
    fade = later(end, ms + 100);
  }

  function ready(player) {
    if (phase !== 'waiting' && phase !== 'failed') return;
    phase = 'ready';
    clearProblem();
    if (player && player.paused === false) { leave(); return; }
    hold = later(leave, READY_HOLD);
  }

  function fail(kind) {
    // A real error wins over a hand-over still waiting to start (ready, within READY_HOLD).
    if (phase !== 'waiting' && phase !== 'failed' && phase !== 'ready') return;
    if (hold !== null) { cancel(hold); hold = null; }
    phase = 'failed';
    failure = kind;
    showProblem();
  }

  function showProblem() {
    if (!element || element.querySelector('.video-cover-problem')) return;
    const doc = element.ownerDocument;
    const box = doc.createElement('div');
    box.className = 'video-cover-problem';
    box.setAttribute('role', 'alert');
    const text = doc.createElement('p');
    text.textContent = words('editor.cover.failed');
    const again = doc.createElement('button');
    again.type = 'button';
    again.className = 'button primary';
    again.textContent = words('editor.cover.retry');
    again.addEventListener('click', () => {
      // Back to waiting, under the cover, while the editor loads the video again (one still loading is let go and
      // loaded afresh). Its closing the old one on the way is not a close.
      if (phase !== 'failed') return;
      phase = 'waiting';
      clearProblem({ reloading: true });
      wait();
      reloading(retry);
    });
    const open = doc.createElement('a');
    open.href = 'https://www.youtube.com/watch?v=' + note.id;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    open.className = 'button';
    open.textContent = words('editor.cover.open');
    const actions = doc.createElement('div');
    actions.className = 'video-cover-actions';
    actions.append(again, open);
    box.append(text, actions);
    element.removeAttribute('aria-hidden');
    element.dataset.state = 'failed';
    element.append(box);
  }

  function clearProblem({ reloading: again = false } = {}) {
    if (!element) return;
    const box = element.querySelector('.video-cover-problem');
    const had = !!box && focused();
    box?.remove();
    element.setAttribute('aria-hidden', 'true');
    element.removeAttribute('role');
    element.removeAttribute('aria-label');
    delete element.dataset.state;
    failure = null;
    if (had) handFocus(again);
  }

  return {
    /** Whether the cover still holds the video area open. */
    holding,
    /** The cover's state, for tests: 'waiting', 'ready', 'leaving', 'failed' or 'gone'. */
    get phase() { return phase; },
    get failure() { return failure; },
    /** `words(key)` gives the editor's words; `retry()` loads the cover's video again; `changed()` redraws the video area. */
    bind(options) {
      if (typeof options?.words === 'function') words = options.words;
      if (typeof options?.retry === 'function') retry = options.retry;
      if (typeof options?.changed === 'function') changed = options.changed;
    },
    /**
     * What the editor's video (`state.video`) is now: the cover's own YouTube video loading, ready or failed, another
     * one, or none. Returns whether the cover still holds the area open.
     */
    track(video) {
      if (phase === 'gone') return false;
      const ours = !!video && video.link?.platform === 'youtube' && video.link.id === note.id && (video.mode === 'youtube' || video.mode === 'failed');
      if (!video) {
        // Before the editor has decided, no video yet is only the start; after it was shown, it was closed.
        if (!retrying && (seen || settled)) end();
        return holding();
      }
      if (!ours) { end(); return false; }
      if (!seen && phase === 'waiting') wait();
      seen = true;
      if (video.mode === 'failed') fail(video.failure || 'failed');
      else if (video.player) ready(video.player);
      else if (phase === 'ready' || phase === 'leaving') { /* loading again after it was ready: let it go on */ }
      return holding();
    },
    /** The editor's own "重试" for the cover's video: the cover stays over the new load. */
    again(load) {
      if (phase === 'gone') { load(); return; }
      if (phase === 'failed') { phase = 'waiting'; clearProblem(); wait(); }
      reloading(load);
    },
    /** The editor has decided what to load first (`video` as it now is): no cover video means the cover goes. */
    settle(video) {
      settled = true;
      return this.track(video);
    },
  };
}

/** The fade-out's length, from the stylesheet (0 under reduced motion, or when the element is not styled). */
function fadeDuration(element) {
  const view = element.ownerDocument.defaultView;
  if (!view) return 0;
  const style = view.getComputedStyle(element);
  const parse = value => {
    const text = String(value || '').trim().split(',')[0].trim();
    if (text.endsWith('ms')) return parseFloat(text) || 0;
    if (text.endsWith('s')) return (parseFloat(text) || 0) * 1000;
    return 0;
  };
  return parse(style.transitionDuration) + parse(style.transitionDelay);
}

/** This page's cover, if /editor/cover-sync.js drew one. */
export const cover = createCover(globalThis.__cbCover || null);
