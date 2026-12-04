// Tapping the words of one cheer and fitting MIX to the beat.
import { state, chart, root, E, transport, t, playbackTime, spans, cheer, seek, $, position, S, V } from '/editor/app.js';
import { status, statusWord } from '/editor/app-status.js';
import { syncTapButton, setGrid, handNote } from '/editor/app-beat.js';
import { phoneSeg } from '/editor/app-phone.js';
import { reducedMotion } from '/editor/app-motion.js';
import { h, clear } from '/editor/dom.js';
import { dropHeld } from '/editor/app-members.js';
import { manual } from '/editor/app-video.js';
import { changed } from '/editor/app-drafts.js';

// ---------------------------------------------------------------------------------------------
// 逐词跟拍 (word-by-word tapping), as in Liveglow's editor: on the selected MIX or call, playback
// starts a beat before the lyric line ahead of it; each Space (or a tap on "记下一个词") is the
// start of the next word; the first press is the new start. The presses are written as one undo
// step (lib/editor.js `applyWordTaps`). T or the button ends it early, Esc cancels.

// Set by a pointer press of "记下这个词", so the click after it is not counted again.
let pointerPressed = false;

export const wordTapEvent = () => (state.selected !== null ? chart().events[state.selected] : null);

export function startWordTap() {
  if (state.wordTap || root.dataset.mode === 'watch') return;
  const index = state.selected;
  const event = wordTapEvent();
  if (!E.wordTappable(event)) {
    status(statusWord(root.dataset.phone ? 'editor.status.words.selectPhone' : 'editor.status.words.selectDesktop'), true);
    return;
  }
  if (!transport.ready) { status(statusWord('editor.status.words.needDuration'), true); return; }
  // Hand sync follows a player elsewhere: the clock cannot be moved back for the run-up.
  const hand = manual();
  if (hand && hand.phase !== 'running') { status(statusWord('editor.status.words.needPlayback'), true); return; }
  dropHeld(t('editor.status.recording.cancelled'), 'done');
  pointerPressed = false;
  // Tempo taps left unfinished are dropped, so a later T does not finish them by surprise.
  state.taps = null;
  syncTapButton();
  const expectedStart = playbackTime(event.start);
  const lyricSpans = spans();
  // Where focus was (the dock's button, "这一条", or the page for T): it goes back there afterwards.
  const origin = document.activeElement;
  const segment = root.dataset.phSeg;
  if (segment) phoneSeg('sticks');
  state.wordTap = { index, words: cheer.words(event.text).length, presses: [], grid: state.grid, spans: lyricSpans, expectedStart,
    segment, origin: origin && origin !== document.body ? origin : null, originFocus: origin && origin.dataset ? origin.dataset.focus || null : null };
  // 其他应援的起点也算进起播参照，前奏里连续的 MIX 也能先听到上一句。
  const cueStarts = chart().events.filter((other, at) => at !== index).map(other => playbackTime(other.start));
  if (!hand) seek(E.wordTapLeadIn(expectedStart, lyricSpans, state.grid, cueStarts));
  if (transport.paused) transport.play().catch(() => status(statusWord('editor.status.playback.blocked'), true));
  status(statusWord(root.dataset.phone ? 'editor.status.words.tapPhone' : 'editor.status.words.tapDesktop'), true);
  renderWordTap(true);
  revealWordTap();
}

/**
 * The prompt comes to the maker, as Liveglow's overlay does: focus on "记下这个词", and where the page
 * scrolls (a narrow or short window) the page moves just enough to show it whole, clear of the player
 * stuck at the top. Nothing moves when it is already in view.
 */
function revealWordTap() {
  const box = $('word-tap-prompt');
  if (box.hidden) return;
  $('word-tap-next').focus({ preventScroll: true });
  if (root.dataset.phSeg) return;
  const rect = box.getBoundingClientRect();
  const video = $('video-panel');
  const stuck = root.dataset.layout !== 'bench' && !video.hidden ? Math.max(0, video.getBoundingClientRect().bottom) : 0;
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

export function finishWordTap() {
  const tap = state.wordTap;
  if (!tap) return;
  state.wordTap = null;
  returnFocus(tap);
  renderWordTap(true);
  if (!tap.presses.length) { status(statusWord(root.dataset.phone ? 'editor.status.words.emptyPhone' : 'editor.status.words.emptyDesktop'), true); return; }
  // Its kind or words changed meanwhile in "这一条": the presses no longer fit it.
  const now = chart().events[tap.index];
  if (!E.wordTappable(now) || cheer.words(now.text).length !== tap.words) { status(statusWord('editor.status.words.eventChanged'), true); return; }
  const result = state.ed.applyWordTaps(tap.index, tap.presses, tap.grid, tap.spans);
  if (!result) { status(statusWord('editor.status.words.failed'), true); return; }
  // Presses on the beat are also a tempo: kept for a song with no beat yet, as Liveglow does.
  if (result.gridFromPresses && !state.grid && result.grid) {
    const guessed = S.makeGrid(result.grid.beat, result.grid.anchor, 'words');
    setGrid(guessed, () => handNote(guessed));
  }
  state.selected = tap.index;
  state.fresh = tap.index;
  // Words left off the beat or filled in are worth a look: that summary stays.
  status(statusWord('editor.status.words.saved', { summary: result.summary }), true, { brief: !(result.unsnapped > 0 || result.filled > 0), kind: 'done' });
  changed();
}

/** Esc, or anything that takes the event away (undo, a new chart, watching): the event stays as it was. */
export function cancelWordTap(reason = t('editor.status.words.cancelled'), kind = 'done') {
  const tap = state.wordTap;
  if (!tap) return;
  state.wordTap = null;
  returnFocus(tap);
  renderWordTap(true);
  if (reason) status(reason, true, { kind });
}

/**
 * Focus inside the prompt, which is about to hide, goes back where it was when tapping began: the same
 * control (or the one rebuilt in its place in "这一条"), the page itself after T, else the dock's button.
 */
function returnFocus(tap) {
  const inPrompt = $('word-tap-prompt').contains(document.activeElement);
  if (inPrompt && root.dataset.phSeg) $('word-tap-prompt').hidden = true;
  if (root.dataset.phSeg === 'sticks' && tap.segment && tap.segment !== 'sticks') phoneSeg(tap.segment);
  if (!inPrompt) return;
  const rebuilt = tap.originFocus ? document.querySelector(`#selected-panel [data-focus="${CSS.escape(tap.originFocus)}"]`) : null;
  // A lyric row or cheer tag is rebuilt by the edit that follows and has no key to find it again.
  const kept = tap.origin && tap.origin.isConnected && !tap.origin.closest('#timeline') ? tap.origin : null;
  const back = kept || rebuilt;
  if (back && back.getClientRects().length) back.focus({ preventScroll: true });
  else if (!tap.origin && !tap.originFocus) document.activeElement.blur();
  else $('word-tap').focus({ preventScroll: true });
}

// The prompt over the dock: the whole MIX in large type, the word to press bright, the pressed
// ones dim; before the first word, "准备 2 · 1" over the two beats where it was expected.
let wordTapKey = '';
export function renderWordTap(force = false) {
  const box = $('word-tap-prompt');
  const tap = state.wordTap;
  const button = $('word-tap');
  $('open-share').classList.toggle('primary', !tap);
  if (!tap) {
    box.hidden = true;
    wordTapKey = '';
    button.replaceChildren(h('span', {}, t('editor.wordTap.title')), h('span', { class: 'k' }, 'T'));
    button.setAttribute('aria-pressed', 'false');
    syncWordTapButton();
    return;
  }
  const prompt = E.wordTapPrompt(tap.presses.length, tap.words, position(), tap.expectedStart, tap.grid ? tap.grid.beat : 0.6);
  const key = JSON.stringify([prompt, tap.presses.length, state.display, !!root.dataset.phone]);
  if (!force && key === wordTapKey) return;
  wordTapKey = key;
  box.hidden = false;
  button.replaceChildren(h('span', {}, t('editor.wordTap.progress', { count: tap.presses.length, total: tap.words })), h('span', { class: 'k' }, 'T'));
  button.setAttribute('aria-pressed', 'true');
  syncWordTapButton();
  const view = E.wordTapWords(chart(), tap.index, state.library) || { words: [], kana: [], romaji: [] };
  const next = prompt.kind === 'next' ? prompt.index : prompt.kind === 'done' ? tap.words : (tap.presses.length ? tap.words : null);
  let line = t('editor.wordTap.done');
  if (prompt.kind === 'waiting') line = t(root.dataset.phone ? 'editor.wordTap.waitPhone' : 'editor.wordTap.waitDesktop');
  if (prompt.kind === 'countdown') line = t('editor.wordTap.countdown', { count: prompt.value });
  if (prompt.kind === 'next') {
    line = t(root.dataset.phone ? 'editor.wordTap.nextPhone' : 'editor.wordTap.nextDesktop', { count: tap.presses.length, total: tap.words });
  }
  // Screen readers hear the word to press with the count; the large words are for the eyes.
  $('word-tap-line').replaceChildren(line, prompt.kind === 'next' && view.words[prompt.index] ? h('span', { class: 'visually-hidden' }, t('editor.wordTap.spokenWord', { word: view.words[prompt.index] })) : '');
  $('word-tap-line').classList.toggle('count', prompt.kind === 'countdown');
  const show = state.display;
  const words = clear($('word-tap-words'));
  view.words.forEach((word, i) => {
    const column = V.rubyColumn(word, view.kana[i], view.romaji[i], show);
    words.append(h('span', { class: next === null ? 'w' : i === next ? 'w on' : i < next ? 'w past' : 'w' },
      h('span', { class: 'orig', lang: 'ja' }, column.segments.map(segment => (segment.ruby ? h('ruby', {}, segment.base, h('rt', {}, segment.ruby)) : segment.base))),
      column.romaji ? h('span', { class: 'romaji', lang: 'ja-Latn' }, column.romaji) : null));
  });
  if (root.dataset.phSeg && next !== null && words.children[next]) {
    const active = words.children[next].getBoundingClientRect();
    const viewport = words.getBoundingClientRect();
    if (active.bottom > viewport.bottom) words.scrollTop += active.bottom - viewport.bottom;
    else if (active.top < viewport.top) words.scrollTop -= viewport.top - active.top;
  }
}

export function syncWordTapButton() {
  const button = $('word-tap');
  const tapping = !!state.wordTap;
  const ready = tapping || (root.dataset.mode !== 'watch' && E.wordTappable(wordTapEvent()));
  button.setAttribute('aria-disabled', String(!ready));
  if (tapping) button.title = t(root.dataset.phone ? 'editor.wordTap.saveEarly' : 'editor.wordTap.saveEarlyWithKey');
  else if (ready) button.title = t(root.dataset.phone ? 'editor.wordTap.markPhoneTitle' : 'editor.wordTap.markWithKeyTitle');
  else button.title = t('editor.wordTap.selectEvent');
}

/** 更多 → every MIX fitted to its lyric gap, earliest first; tapped ones keep their start and words. */
export function fitAllMix() {
  $('more-dialog').close();
  const lyricSpans = spans();
  if (!lyricSpans.length) { status(statusWord('editor.status.mix.needLyricGap'), true); return; }
  if (!chart().events.some(event => event.kind === 'mix')) { status(statusWord('editor.status.mix.none'), true); return; }
  cancelWordTap(null);
  const moved = state.ed.fitAllMixToLyricGaps(lyricSpans, state.grid);
  if (!moved) { status(statusWord('editor.status.mix.allUnchanged'), true); return; }
  status(statusWord('editor.status.mix.allAligned'), true, { brief: true });
  changed();
}

export function resetWordTapKey() { wordTapKey = ''; }

export function wireWordTapNext() {
  // A pointer press counts on the way down (no click delay); the click that follows it is skipped,
  // and any other click (Enter, assistive technology) counts once.
  $('word-tap-next').addEventListener('pointerdown', event => { if (event.button !== 0 || !event.isPrimary) return; event.preventDefault(); pointerPressed = true; pressWord(); });
  $('word-tap-next').addEventListener('click', () => { if (pointerPressed) { pointerPressed = false; return; } pressWord(); });
}
