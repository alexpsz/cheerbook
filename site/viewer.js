'use strict';
// The read-only embed page (tools/embed-page.js). Everything is in the page already; this
// script only adds a silent clock that plays the timeline, member colours (the CSP allows no style
// attribute, so they are set through the CSSOM), and the copy button of the embed code, which is shown
// only when the page is opened on its own (an author looking for the code), never inside a frame.
// It asks nothing of any site, stores nothing, and never moves the page.

(function () {
  const main = document.querySelector('.viewer-main');
  if (!main) return;
  const framed = (() => { try { return window.self !== window.top; } catch { return true; } })();
  document.documentElement.classList.toggle('viewer-framed', framed);

  for (const dot of document.querySelectorAll('.viewer-dot[data-color]')) {
    if (/^#[0-9A-Fa-f]{6}$/.test(dot.dataset.color)) dot.style.backgroundColor = dot.dataset.color;
  }

  // The embed code: hidden inside a frame (the reader there wants the cheers, not the code).
  const share = document.querySelector('[data-share]');
  if (share && framed) share.hidden = true;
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
  const rows = list ? [...list.querySelectorAll('.viewer-event')].map(element => ({
    element,
    start: Number(element.dataset.start),
    end: Number(element.dataset.end),
    kind: element.dataset.kind,
    text: (element.querySelector('.viewer-text') || element.querySelector('.viewer-name') || element.querySelector('.viewer-kind')).textContent,
  })) : [];
  // Shouted lines lead the cue; a part (who sings) is marked in the list only.
  const cues = rows.filter(row => row.kind !== 'part');
  player.hidden = false;
  cue.hidden = !cues.length;

  const format = seconds => {
    const total = Math.max(0, Math.floor(seconds));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let time = 0, playing = false, startedAt = 0, startedFrom = 0, frame = 0, followed = null;

  function show() {
    seek.value = String(time);
    clockText.textContent = format(time);
    let first = null;
    for (const row of rows) {
      const active = row.start <= time && time < row.end;
      if (active) { if (row.element.getAttribute('aria-current') !== 'time') row.element.setAttribute('aria-current', 'time'); }
      else if (row.element.hasAttribute('aria-current')) row.element.removeAttribute('aria-current');
      if (active && !first && row.kind !== 'part') first = row;
    }
    const next = first ? null : cues.find(row => row.start > time);
    const current = first || next;
    if (cues.length) {
      cue.classList.toggle('is-next', !first);
      cueLabel.textContent = first ? cueLabel.dataset.nowLabel : next ? cueLabel.dataset.nextLabel : '';
      cueText.textContent = current ? current.text : '';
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

  function tick(now) {
    time = Math.min(duration, startedFrom + (now - startedAt) / 1000);
    if (time >= duration) pause();
    show();
    if (playing) frame = requestAnimationFrame(tick);
  }
  function start() {
    if (time >= duration) time = 0;
    playing = true;
    startedAt = performance.now();
    startedFrom = time;
    play.textContent = play.dataset.pauseLabel;
    play.setAttribute('aria-pressed', 'true');
    frame = requestAnimationFrame(tick);
  }
  function pause() {
    playing = false;
    cancelAnimationFrame(frame);
    play.textContent = play.dataset.playLabel;
    play.setAttribute('aria-pressed', 'false');
  }
  play.setAttribute('aria-pressed', 'false');
  play.addEventListener('click', () => { if (playing) pause(); else start(); });
  seek.addEventListener('input', () => {
    time = Math.min(duration, Math.max(0, Number(seek.value) || 0));
    followed = null;
    if (playing) { startedAt = performance.now(); startedFrom = time; }
    show();
  });
  // The time of a row moves the clock to it.
  if (list) {
    list.addEventListener('click', event => {
      const button = event.target instanceof Element ? event.target.closest('.viewer-at') : null;
      const row = button && rows.find(item => item.element.contains(button));
      if (!row) return;
      time = row.start;
      followed = null;
      if (playing) { startedAt = performance.now(); startedFrom = time; }
      show();
    });
  }
  // A hidden frame or tab keeps its place: requestAnimationFrame stops there, and time is read from the clock.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && playing) frame = requestAnimationFrame(tick);
  });
  show();
})();
