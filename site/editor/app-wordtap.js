// Tapping the words of one cheer and fitting MIX to the beat.
import {
  needsRender,
  invalidate,
  state,
  chart,
  root,
  E,
  transport,
  t,
  playbackTime,
  spans,
  seek,
  $,
  position,
  S,
  selectFresh,
} from '/editor/app.js';
import { markedWords } from '/editor/app-lyrics.js';
import { notify, status, statusWord } from '/editor/app-status.js';
import { clearTempoTaps, setGrid, handNote } from '/editor/app-beat.js';
import { phoneSeg } from '/editor/app-phone.js';
import { reducedMotion } from '/editor/app-motion.js';
import { h, clear } from '/editor/dom.js';
import { dropHeld } from '/editor/app-members.js';
import { manual } from '/editor/app-video.js';
import { changed } from '/editor/app-drafts.js';
// Start ahead of the selected MIX or call and record each word against the playback clock.
let pointerPressed = false; // Set by a pointer press of "记下这个词", so the click after it is not counted again.
export const wordTapEvent = () => (state.selected !== null ? chart().events[state.selected] : null);
export function startWordTap() {
  if (state.wordTap || root.dataset.mode === 'watch') return;
  const index = state.selected,
    event = wordTapEvent(),
    words = E.tappableCount(event);
  if (!words)
    return notify.action(root.dataset.phone ? 'editor.status.words.selectPhone' : 'editor.status.words.selectDesktop');
  if (!transport.ready) return notify.action('editor.status.words.needDuration');
  const hand = manual(); // Hand sync follows a player elsewhere: the clock cannot be moved back for the run-up.
  if (hand && hand.phase !== 'running') return notify.action('editor.status.words.needPlayback');
  dropHeld(t('editor.status.recording.cancelled'), 'done');
  pointerPressed = false;
  clearTempoTaps(); // Tempo taps left unfinished are dropped, so a later T does not finish them by surprise.
  const expectedStart = playbackTime(event.start),
    lyricSpans = spans();
  const origin = document.activeElement,
    segment = root.dataset.phSeg; // Restore focus to the dock, 这一条 or the page after T.
  if (segment) phoneSeg('sticks');
  state.wordTap = {
    index,
    words,
    presses: [],
    grid: state.grid,
    spans: lyricSpans,
    expectedStart,
    segment,
    origin: origin && origin !== document.body ? origin : null,
    originFocus: origin && origin.dataset ? origin.dataset.focus || null : null,
  };
  const cueStarts = chart()
    .events.filter((other, at) => at !== index)
    .map(other => playbackTime(other.start)); // 其他应援的起点也算进起播参照，前奏里连续的 MIX 也能先听到上一句。
  if (!hand) seek(E.wordTapLeadIn(expectedStart, lyricSpans, state.grid, cueStarts));
  if (transport.paused) transport.play().catch(() => notify.action('editor.status.playback.blocked'));
  notify.action(root.dataset.phone ? 'editor.status.words.tapPhone' : 'editor.status.words.tapDesktop');
  renderWordTap(true);
  revealWordTap();
}
/** Focus the word tap action and scroll only enough to clear the pinned player. */
function revealWordTap() {
  const box = $('word-tap-prompt');
  if (box.hidden) return;
  $('word-tap-next').focus({ preventScroll: true });
  if (root.dataset.phSeg) return;
  const rect = box.getBoundingClientRect();
  const video = $('video-panel'),
    stuck = root.dataset.layout !== 'bench' && !video.hidden ? Math.max(0, video.getBoundingClientRect().bottom) : 0;
  const margin = 12;
  let by = 0;
  if (rect.bottom > window.innerHeight - margin) by = rect.bottom - (window.innerHeight - margin);
  if (rect.top - by < stuck + margin) by = rect.top - (stuck + margin);
  if (Math.abs(by) >= 1) window.scrollBy({ top: by, behavior: reducedMotion() ? 'auto' : 'smooth' });
}
export function pressWord() {
  const tap = state.wordTap;
  if (!tap) return;
  tap.presses.push(position());
  if (tap.presses.length >= tap.words) finishWordTap();
  else renderWordTap(true);
}
function takeWordTap() {
  const tap = state.wordTap;
  if (!tap) return;
  state.wordTap = null;
  returnFocus(tap);
  renderWordTap(true);
  return tap;
}
export function finishWordTap() {
  const tap = takeWordTap();
  if (!tap) return;
  if (!tap.presses.length)
    return notify.action(root.dataset.phone ? 'editor.status.words.emptyPhone' : 'editor.status.words.emptyDesktop');
  const count = E.tappableCount(chart().events[tap.index]); // Its kind or words changed meanwhile in "这一条": the presses no longer fit it.
  if (!count || count !== tap.words) return notify.action('editor.status.words.eventChanged');
  const result = state.ed.applyWordTaps(tap.index, tap.presses, tap.grid, tap.spans);
  if (!result) return notify.action('editor.status.words.failed');
  if (result.gridFromPresses && !state.grid && result.grid) {
    // Keep the tapped tempo if this song has no grid yet.
    const guessed = S.makeGrid(result.grid.beat, result.grid.anchor, 'words');
    setGrid(guessed, () => handNote(guessed));
  }
  selectFresh(tap.index);
  // Words left off the beat or filled in are worth a look: that summary stays.
  status(statusWord('editor.status.words.saved', { summary: result.summary }), true, {
    brief: !(result.unsnapped > 0 || result.filled > 0),
    kind: 'done',
  });
  changed();
}
/** Esc, or anything that takes the event away (undo, a new chart, watching): the event stays as it was. */
export function cancelWordTap(reason = t('editor.status.words.cancelled'), kind = 'done') {
  if (takeWordTap() && reason) status(reason, true, { kind });
}
/** Restore the prior focus before hiding the tap prompt if focus is still inside. */
function returnFocus(tap) {
  const inPrompt = $('word-tap-prompt').contains(document.activeElement);
  if (inPrompt && root.dataset.phSeg) $('word-tap-prompt').hidden = true;
  if (root.dataset.phSeg === 'sticks' && tap.segment && tap.segment !== 'sticks') phoneSeg(tap.segment);
  if (!inPrompt) return;
  const rebuilt = tap.originFocus
    ? document.querySelector(`#selected-panel [data-focus="${CSS.escape(tap.originFocus)}"]`)
    : null;
  // A lyric row or cheer tag is rebuilt by the edit that follows and has no key to find it again.
  const kept = tap.origin && tap.origin.isConnected && !tap.origin.closest('#timeline') ? tap.origin : null,
    back = kept || rebuilt;
  if (back && back.getClientRects().length) back.focus({ preventScroll: true });
  else if (!tap.origin && !tap.originFocus) document.activeElement.blur();
  else $('word-tap').focus({ preventScroll: true });
}
export function renderWordTap(force = false) {
  // Show all MIX words. Dim past words and cue the next with a two-beat countdown.
  const box = $('word-tap-prompt'),
    tap = state.wordTap,
    button = $('word-tap');
  $('open-share').classList.toggle('primary', !tap);
  if (!tap) {
    box.hidden = true;
    invalidate(renderWordTap);
    button.replaceChildren(h('span', {}, t('editor.wordTap.title')), h('span', { class: 'k' }, 'T'));
    button.setAttribute('aria-pressed', 'false');
    syncWordTapButton();
    return;
  }
  const prompt = E.wordTapPrompt(
    tap.presses.length,
    tap.words,
    position(),
    tap.expectedStart,
    tap.grid ? tap.grid.beat : 0.6
  );
  if (
    !needsRender(renderWordTap, prompt.kind, prompt.value, tap.presses.length, state.display, !!root.dataset.phone) &&
    !force
  )
    return;
  box.hidden = false;
  button.replaceChildren(
    h('span', {}, t('editor.wordTap.progress', { count: tap.presses.length, total: tap.words })),
    h('span', { class: 'k' }, 'T')
  );
  button.setAttribute('aria-pressed', 'true');
  syncWordTapButton();
  const view = E.wordTapWords(chart(), tap.index, state.library) || { words: [], kana: [], romaji: [] };
  const next =
    prompt.kind === 'next' ? prompt.index : prompt.kind === 'done' ? tap.words : tap.presses.length ? tap.words : null;
  let line = t('editor.wordTap.done');
  if (prompt.kind === 'waiting')
    line = t(root.dataset.phone ? 'editor.wordTap.waitPhone' : 'editor.wordTap.waitDesktop');
  if (prompt.kind === 'countdown') line = t('editor.wordTap.countdown', { count: prompt.value });
  if (prompt.kind === 'next')
    line = t(root.dataset.phone ? 'editor.wordTap.nextPhone' : 'editor.wordTap.nextDesktop', {
      count: tap.presses.length,
      total: tap.words,
    });
  // Screen readers hear the word to press with the count; the large words are for the eyes.
  $('word-tap-line').replaceChildren(
    line,
    prompt.kind === 'next' && view.words[prompt.index]
      ? h('span', { class: 'visually-hidden' }, t('editor.wordTap.spokenWord', { word: view.words[prompt.index] }))
      : ''
  );
  $('word-tap-line').classList.toggle('count', prompt.kind === 'countdown');
  const words = clear($('word-tap-words'));
  words.append(...markedWords(view.words, view, next, () => 'ja'));
  if (!root.dataset.phSeg || next === null || !words.children[next]) return;
  const active = words.children[next].getBoundingClientRect(),
    viewport = words.getBoundingClientRect();
  if (active.bottom > viewport.bottom) words.scrollTop += active.bottom - viewport.bottom;
  else if (active.top < viewport.top) words.scrollTop -= viewport.top - active.top;
}
export function syncWordTapButton() {
  const button = $('word-tap'),
    tapping = !!state.wordTap,
    ready = tapping || (root.dataset.mode !== 'watch' && E.wordTappable(wordTapEvent()));
  button.setAttribute('aria-disabled', String(!ready));
  if (tapping) button.title = t(root.dataset.phone ? 'editor.wordTap.saveEarly' : 'editor.wordTap.saveEarlyWithKey');
  else if (ready)
    button.title = t(root.dataset.phone ? 'editor.wordTap.markPhoneTitle' : 'editor.wordTap.markWithKeyTitle');
  else button.title = t('editor.wordTap.selectEvent');
}
/** 更多 → every MIX fitted to its lyric gap, earliest first; tapped ones keep their start and words. */
export function fitAllMix() {
  $('more-dialog').close();
  const lyricSpans = spans();
  if (!lyricSpans.length) return notify.action('editor.status.mix.needLyricGap');
  if (!chart().events.some(event => event.kind === 'mix')) return notify.action('editor.status.mix.none');
  cancelWordTap(null);
  if (!state.ed.fitAllMixToLyricGaps(lyricSpans, state.grid)) return notify.action('editor.status.mix.allUnchanged');
  notify.brief('editor.status.mix.allAligned');
  changed();
}
export function wireWordTapNext() {
  // Count pointerdown immediately and suppress its click. Count keyboard and assistive clicks once.
  $('word-tap-next').addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    pointerPressed = true;
    pressWord();
  });
  $('word-tap-next').addEventListener('click', () => {
    if (pointerPressed) {
      pointerPressed = false;
      return;
    }
    pressWord();
  });
}
