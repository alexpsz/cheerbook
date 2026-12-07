'use strict';
// The read-only embed page (tools/embed-page.js). Everything is in the page already; this
// script only adds a silent clock that plays the timeline, member colours (the CSP allows no style
// attribute, so they are set through the CSSOM), and the copy button of the embed code. The code and the
// download link are shown only when the page is opened on its own: inside a frame the reader wants the
// cheers, and the snippet's sandbox does not allow downloads. It asks nothing of any site, stores
// nothing, and never moves the page.

function setupViewer() {
  const main = document.querySelector('.viewer-main');
  if (!main) return;
  const framed = (() => { try { return window.self !== window.top; } catch { return true; } })();
  document.documentElement.classList.toggle('viewer-framed', framed);

  for (const dot of document.querySelectorAll('.viewer-dot[data-color]')) {
    if (/^#[0-9A-Fa-f]{6}$/.test(dot.dataset.color)) dot.style.backgroundColor = dot.dataset.color;
  }

  const share = document.querySelector('[data-share]');
  const download = document.querySelector('[data-download]');
  if (framed) {
    if (share) share.hidden = true;
    if (download) download.hidden = true;
  }
  const copy = document.querySelector('[data-copy]');
  const code = document.getElementById('viewer-code');
  const copyStatus = document.querySelector('[data-copy-status]');
  if (copy && code && !framed && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    copy.hidden = false;
    copy.addEventListener('click', () => {
      navigator.clipboard.writeText(code.value).then(() => {
        copyStatus.textContent = copy.dataset.copiedLabel || '';
      }, () => {
        code.focus();
        code.select();
      });
    });
  }
  if (code) code.addEventListener('focus', () => code.select());

  // The clock: song time in seconds, from 0 to the song's duration, with no sound.
  const duration = Number(main.dataset.duration) || 0;
  const player = document.querySelector('[data-player]');
  const play = document.querySelector('[data-play]');
  const seek = document.querySelector('[data-seek]');
  const clockText = document.querySelector('[data-clock]');
  const cue = document.querySelector('[data-cue]');
  const cueLabel = document.querySelector('[data-cue-label]');
  const cueText = document.querySelector('[data-cue-text]');
  const list = document.querySelector('[data-events]');
  if (!player || !play || !seek || !duration) return;
  const rows = list ? [...list.querySelectorAll('.viewer-event')].map(element => {
    const shout = element.querySelector('.viewer-text');
    return {
      element,
      start: Number(element.dataset.start),
      end: Number(element.dataset.end),
      kind: element.dataset.kind,
      // Past the song's end (a negative offset): listed, never reached, never jumped to (the build disables it).
      reachable: !element.hasAttribute('data-unreachable'),
      // "Now" shows what is shouted; "next" its name (spec/README.md §4.3, built with lib/editor.js eventTitle).
      get title() { return element.dataset.title || ''; },
      get text() { return shout ? shout.textContent : element.dataset.title || ''; },
      // The language tools/embed-page.js tagged each with ('' for the page's).
      get titleLang() { return element.dataset.titleLang || ''; },
      get textLang() { return shout ? shout.getAttribute('lang') || '' : element.dataset.titleLang || ''; },
    };
  }) : [];
  // Shouted lines lead the cue; a part (who sings) is marked in the list only.
  const cues = rows.filter(row => row.kind !== 'part' && row.reachable);
  player.hidden = false;
  cue.hidden = !cues.length;

  // Whole seconds, rounded down, as the rows' times are written (tools/embed-page.js).
  const format = seconds => {
    const total = Math.max(0, Math.floor(seconds));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  };
  const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: true };
  let time = 0, playing = false, startedAt = 0, startedFrom = 0, frame = 0, followed = null;

  function show() {
    seek.value = String(time);
    clockText.textContent = format(time);
    let first = null;
    for (const row of rows) {
      const active = row.reachable && row.start <= time && time < row.end;
      if (active) { if (row.element.getAttribute('aria-current') !== 'time') row.element.setAttribute('aria-current', 'time'); }
      else if (row.element.hasAttribute('aria-current')) row.element.removeAttribute('aria-current');
      // A row that starts at or after the song's end is never "now", even with the clock stopped at the end.
      if (active && !first && row.kind !== 'part' && row.reachable) first = row;
    }
    const next = first ? null : cues.find(row => row.start > time);
    if (cues.length) {
      cue.classList.toggle('is-next', !first);
      cueLabel.textContent = first ? cueLabel.dataset.nowLabel : next ? cueLabel.dataset.nextLabel : '';
      const [text, lang] = first ? [first.text, first.textLang] : next ? [next.title, next.titleLang] : ['', ''];
      cueText.textContent = text;
      if (lang) cueText.setAttribute('lang', lang); else cueText.removeAttribute('lang');
    }
    // While playing, keep the line being called in view inside the list, not by scrolling the embedding page.
    const target = first || next;
    if (playing && list && target && target !== followed) {
      followed = target;
      const top = target.element.offsetTop - list.offsetTop;
      if (top < list.scrollTop || top + target.element.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTo({ top: Math.max(0, top - list.clientHeight / 3), behavior: reduced.matches ? 'auto' : 'smooth' });
      }
    }
  }

  // One frame callback is ever pending. A hidden frame or tab pauses it and the browser resumes that same
  // callback on return; the time is read from the clock, so nothing is lost and nothing is scheduled twice.
  function tick(now) {
    frame = 0;
    if (!playing) return;
    time = Math.min(duration, startedFrom + (now - startedAt) / 1000);
    if (time >= duration) pause();
    show();
    if (playing) frame = requestAnimationFrame(tick);
  }
  document.addEventListener('cb-locale-change', () => { play.textContent = playing ? play.dataset.pauseLabel : play.dataset.playLabel; show(); });
  function start() {
    if (time >= duration) time = 0;
    playing = true;
    startedAt = performance.now();
    startedFrom = time;
    play.textContent = play.dataset.pauseLabel;
    play.setAttribute('aria-pressed', 'true');
    if (!frame) frame = requestAnimationFrame(tick);
  }
  function pause() {
    playing = false;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    play.textContent = play.dataset.playLabel;
    play.setAttribute('aria-pressed', 'false');
  }
  /** Moves the clock to `seconds`, kept inside the song. */
  function jump(seconds) {
    time = Math.min(duration, Math.max(0, Number(seconds) || 0));
    followed = null;
    if (playing) { startedAt = performance.now(); startedFrom = time; }
    show();
  }
  play.setAttribute('aria-pressed', 'false');
  play.addEventListener('click', () => { if (playing) pause(); else start(); });
  seek.addEventListener('input', () => jump(seek.value));
  // The time of a row moves the clock to it.
  if (list) {
    list.addEventListener('click', event => {
      const button = event.target && typeof event.target.closest === 'function' ? event.target.closest('.viewer-at') : null;
      const row = button && rows.find(item => item.element.contains(button));
      if (!row || !row.reachable) return;
      jump(row.start);
    });
  }
  show();
}
if (globalThis.CBLocale) globalThis.CBLocale.ready.then(setupViewer); else setupViewer();
