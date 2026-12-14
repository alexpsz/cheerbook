export const READY_HOLD = 350,
  STALL = 6000; // Keep the cover until ready. Offer retry and a direct link on failure only.
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
export function createCover(
  note,
  {
    setTimeout: later = globalThis.setTimeout,
    clearTimeout: cancel = globalThis.clearTimeout,
    fadeMs = fadeDuration,
  } = {}
) {
  const element = note?.element && YOUTUBE_ID.test(note.id) ? note.element : null,
    doc = element?.ownerDocument,
    frame = element?.parentNode,
    root = doc?.documentElement;
  let phase = element ? 'waiting' : 'gone',
    failure = null,
    timer = null,
    seen = false,
    settled = false,
    retrying = false;
  let words = key => key,
    retry = () => {},
    changed = () => {},
    connecting = () => false;
  const holding = () => phase !== 'gone',
    boxOnCover = () => element?.querySelector('.video-cover-problem');
  const keep =
    element && typeof MutationObserver === 'function'
      ? new MutationObserver(() => {
          // Player creation may replace the frame's children.
          if (holding() && frame && !element.isConnected) frame.append(element);
        })
      : null;
  if (frame) keep?.observe(frame, { childList: true });

  function enter(next) {
    // One deadline per phase for loading, paused handoff or fade.
    if (timer !== null) cancel(timer);
    timer = null;
    phase = next;
  }
  function after(ms, action) {
    timer = later(() => {
      timer = null;
      action();
    }, ms);
  }
  function stalled() {
    if (connecting()) {
      showBox('connecting');
      after(STALL, stalled);
    } else fail('stalled');
  }
  function focused() {
    const active = doc.activeElement;
    return !!active && (active === element || element.contains?.(active));
  }
  function handFocus(toCover) {
    if (toCover) {
      element.removeAttribute('aria-hidden');
      element.setAttribute('role', 'status');
      element.setAttribute('aria-label', words('editor.video.connectingYoutube'));
      element.tabIndex = -1;
      element.focus({ preventScroll: true });
    } else {
      const play = doc.getElementById('play'),
        target = frame.querySelector('iframe') || (play && !play.disabled ? play : frame);
      if (target === frame) frame.tabIndex = -1;
      target.focus({ preventScroll: true });
    }
  }
  function end() {
    if (!holding()) return;
    enter('gone');
    keep?.disconnect();
    const hadFocus = focused();
    element.remove();
    if (hadFocus) handFocus(false);
    root.removeAttribute('data-cover');
    root.removeAttribute('data-cover-morph');
    Promise.resolve().then(() => changed());
  }
  function leave() {
    enter('leaving');
    clearProblem();
    element.dataset.state = 'leaving';
    root.setAttribute('data-cover', 'leaving');
    const ms = fadeMs(element);
    if (ms <= 0) return end();
    element.addEventListener('transitionend', end, { once: true });
    after(ms + 100, end);
  }
  function ready(player) {
    if (phase !== 'waiting' && phase !== 'failed') return;
    enter('ready');
    clearProblem();
    if (player.paused === false) leave();
    else after(READY_HOLD, leave);
  }
  function fail(kind) {
    if (!holding() || phase === 'leaving') return;
    enter('failed');
    failure = kind;
    showBox('failed');
  }
  function refreshWords(box = boxOnCover()) {
    if (box) {
      box.querySelector('p').textContent = words(
        box.dataset.kind === 'failed' ? 'editor.cover.failed' : 'editor.video.connectingYoutube'
      );
      box.querySelector('a').textContent = words('editor.cover.open');
      const button = box.querySelector('button');
      if (button) button.textContent = words('editor.video.retry');
    } else if (element?.hasAttribute('aria-label'))
      element.setAttribute('aria-label', words('editor.video.connectingYoutube'));
  }
  const node = (tag, props) => Object.assign(doc.createElement(tag), props);
  function showBox(kind) {
    const old = boxOnCover();
    if (old?.dataset.kind === kind) return;
    const hadFocus = !!old && focused();
    const box = node('div', { className: 'video-cover-problem' });
    box.dataset.kind = kind;
    box.setAttribute('role', kind === 'failed' ? 'alert' : 'status');
    const actions = node('div', { className: 'video-cover-actions' });
    box.append(doc.createElement('p'), actions);
    if (kind === 'failed') {
      const button = node('button', { type: 'button', className: 'button primary' });
      button.addEventListener('click', () => {
        if (phase === 'failed') reload(retry, true);
      });
      actions.append(button);
    }
    actions.append(
      node('a', {
        href: 'https://www.youtube.com/watch?v=' + note.id,
        target: '_blank',
        rel: 'noopener noreferrer',
        className: 'button',
      })
    );
    refreshWords(box);
    for (const attr of ['aria-hidden', 'role', 'aria-label']) element.removeAttribute(attr);
    element.dataset.state = kind;
    if (old) old.replaceWith(box);
    else element.append(box);
    if (hadFocus) actions.firstChild.focus({ preventScroll: true });
  }
  function clearProblem(toCover = false) {
    const box = boxOnCover(),
      hadFocus = !!box && focused();
    box?.remove();
    element.setAttribute('aria-hidden', 'true');
    element.removeAttribute('role');
    element.removeAttribute('aria-label');
    delete element.dataset.state;
    failure = null;
    if (hadFocus) handFocus(toCover);
  }
  function reload(load, toCover) {
    if (!holding()) {
      load();
      return;
    }
    if (phase === 'failed') {
      enter('waiting');
      clearProblem(toCover);
      after(STALL, stalled);
    }
    retrying = true; // Loading the replacement briefly removes the previous player.
    try {
      load();
    } finally {
      retrying = false;
    }
  }
  function track(video) {
    if (!holding()) return false;
    if (!video) {
      if (!retrying && (seen || settled)) end();
    } else if (
      video.link?.platform !== 'youtube' ||
      video.link.id !== note.id ||
      !['youtube', 'failed'].includes(video.mode)
    ) {
      end();
    } else {
      if (!seen && phase === 'waiting') after(STALL, stalled);
      seen = true;
      if (video.mode === 'failed') fail(video.failure || 'failed');
      else if (video.player) ready(video.player);
    }
    return holding();
  }
  return {
    holding,
    track,
    refreshWords: () => refreshWords(),
    get phase() {
      return phase;
    },
    get failure() {
      return failure;
    },
    owns(node) {
      return holding() && node === element;
    },
    bind(options) {
      if (typeof options?.words === 'function') words = options.words;
      if (typeof options?.connecting === 'function') connecting = options.connecting;
      if (typeof options?.retry === 'function') retry = options.retry;
      if (typeof options?.changed === 'function') changed = options.changed;
    },
    again(load) {
      reload(load, false);
    },
    settle(video) {
      settled = true;
      return this.track(video);
    },
  };
}
/** The fade-out's length, from the stylesheet (0 under reduced motion, or when the element is not styled). */ function fadeDuration(
  element
) {
  const view = element.ownerDocument.defaultView;
  if (!view) return 0;
  const style = view.getComputedStyle(element);
  const parse = value => {
    const text = String(value || '')
      .trim()
      .split(',')[0]
      .trim();
    return text.endsWith('ms') ? parseFloat(text) || 0 : text.endsWith('s') ? (parseFloat(text) || 0) * 1000 : 0;
  };
  return parse(style.transitionDuration) + parse(style.transitionDelay);
}
/** This page's cover, if /editor/cover-sync.js drew one. */
export const cover = createCover(globalThis.__cbCover || null);
