'use strict'; // Run the silent timeline entirely from embedded data. Avoid storage, requests, downloads and page scrolling.
function setupViewer() {
  const main = document.querySelector('.viewer-main');
  if (!main) return;
  const framed = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();
  document.documentElement.classList.toggle('viewer-framed', framed);
  for (const dot of document.querySelectorAll('.viewer-dot[data-color]'))
    if (/^#[0-9A-Fa-f]{6}$/.test(dot.dataset.color)) dot.style.backgroundColor = dot.dataset.color;
  const share = document.querySelector('[data-share]'),
    download = document.querySelector('[data-download]');
  if (framed) {
    if (share) share.hidden = true;
    if (download) download.hidden = true;
  }
  const copy = document.querySelector('[data-copy]'),
    code = document.getElementById('viewer-code'),
    copyStatus = document.querySelector('[data-copy-status]');
  if (copy && code && !framed && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    copy.hidden = false;
    copy.addEventListener('click', () => {
      navigator.clipboard.writeText(code.value).then(
        () => {
          copyStatus.textContent = copy.dataset.copiedLabel || '';
        },
        () => {
          code.focus();
          code.select();
        }
      );
    });
  }
  if (code) code.addEventListener('focus', () => code.select());
  const duration = Number(main.dataset.duration) || 0; // The clock: song time in seconds, from 0 to the song's duration, with no sound.
  const player = document.querySelector('[data-player]'),
    play = document.querySelector('[data-play]'),
    seek = document.querySelector('[data-seek]');
  const clockText = document.querySelector('[data-clock]'),
    cue = document.querySelector('[data-cue]'),
    cueLabel = document.querySelector('[data-cue-label]');
  const cueText = document.querySelector('[data-cue-text]'),
    list = document.querySelector('[data-events]');
  if (!player || !play || !seek || !duration) return;
  const rows = list
    ? [...list.querySelectorAll('.viewer-event')].map(element => {
        const shout = element.querySelector('.viewer-text');
        return {
          element,
          start: Number(element.dataset.start),
          end: Number(element.dataset.end),
          kind: element.dataset.kind,
          reachable: !element.hasAttribute('data-unreachable'), // Negative offsets can put a listed cue beyond the end. Disable jumps.
          get title() {
            return element.dataset.title || '';
          }, // Show call text now and title next (spec §4.3, lib/editor.js eventTitle).
          get text() {
            return shout ? shout.textContent : element.dataset.title || '';
          },
          get titleLang() {
            return element.dataset.titleLang || '';
          }, // tools/embed-page.js uses '' for page language.
          get textLang() {
            return shout ? shout.getAttribute('lang') || '' : element.dataset.titleLang || '';
          },
        };
      })
    : [];
  const cues = rows.filter(row => row.kind !== 'part' && row.reachable); // Lead with shouts. Singer parts appear only in the list.
  player.hidden = false;
  cue.hidden = !cues.length;
  const format = seconds => {
    // Whole seconds, rounded down, as the rows' times are written (tools/embed-page.js).
    const total = Math.max(0, Math.floor(seconds));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  };
  const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: true };
  let time = 0,
    playing = false,
    startedAt = 0,
    startedFrom = 0,
    frame = 0,
    followed = null;
  function show() {
    seek.value = String(time);
    clockText.textContent = format(time);
    let first = null;
    for (const row of rows) {
      const active = row.reachable && row.start <= time && time < row.end;
      if (active) {
        if (row.element.getAttribute('aria-current') !== 'time') row.element.setAttribute('aria-current', 'time');
      } else if (row.element.hasAttribute('aria-current')) row.element.removeAttribute('aria-current');
      if (active && !first && row.kind !== 'part' && row.reachable) first = row; // Never activate a row at or past song end, even when stopped.
    }
    const next = first ? null : cues.find(row => row.start > time);
    if (cues.length) {
      cue.classList.toggle('is-next', !first);
      cueLabel.textContent = first ? cueLabel.dataset.nowLabel : next ? cueLabel.dataset.nextLabel : '';
      const [text, lang] = first ? [first.text, first.textLang] : next ? [next.title, next.titleLang] : ['', ''];
      cueText.textContent = text;
      if (lang) cueText.setAttribute('lang', lang);
      else cueText.removeAttribute('lang');
    }
    const target = first || next; // Keep the active call visible by scrolling only the list inside the embed.
    if (!playing || !list || !target || target === followed) return;
    followed = target;
    const top = target.element.offsetTop - list.offsetTop;
    if (top < list.scrollTop || top + target.element.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTo({ top: Math.max(0, top - list.clientHeight / 3), behavior: reduced.matches ? 'auto' : 'smooth' });
  }

  function tick(now) {
    // Keep one pending frame. Sample the clock on return without replaying missed ticks.
    frame = 0;
    if (!playing) return;
    time = Math.min(duration, startedFrom + (now - startedAt) / 1000);
    if (time >= duration) setPlaying(false);
    show();
    if (playing) frame = requestAnimationFrame(tick);
  }
  function syncLabel() {
    play.textContent = playing ? play.dataset.pauseLabel : play.dataset.playLabel;
  }
  function anchor() {
    startedAt = performance.now();
    startedFrom = time;
  }
  document.addEventListener('cb-locale-change', () => {
    syncLabel();
    show();
  });
  function setPlaying(on) {
    if (on && time >= duration) time = 0;
    playing = on;
    if (playing) anchor();
    else {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    }
    syncLabel();
    play.setAttribute('aria-pressed', String(playing));
    if (playing && !frame) frame = requestAnimationFrame(tick);
  }
  /** Moves the clock to `seconds`, kept inside the song. */ function jump(seconds) {
    time = Math.min(duration, Math.max(0, Number(seconds) || 0));
    followed = null;
    if (playing) anchor();
    show();
  }
  play.setAttribute('aria-pressed', 'false');
  play.addEventListener('click', () => setPlaying(!playing));
  seek.addEventListener('input', () => jump(seek.value));
  if (list) {
    // The time of a row moves the clock to it.
    list.addEventListener('click', event => {
      const button =
        event.target && typeof event.target.closest === 'function' ? event.target.closest('.viewer-at') : null;
      const row = button && rows.find(item => item.element.contains(button));
      if (row?.reachable) jump(row.start);
    });
  }
  show();
}
if (globalThis.CBLocale) globalThis.CBLocale.ready.then(setupViewer);
else setupViewer();
