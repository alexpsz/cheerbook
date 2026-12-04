// The ink fill on the page, shared by the lyric list's focus line and the cheers a watcher reads: a text
// split into characters measured once, each character's ink (--b: 0 the resting ink, 1 the full ink)
// written only when it changes, and one piece of text again once it has eased back — only what is being
// filled stays split. What the ink is at a time is lib/lyricsview.js's to say.
import lib from '/editor/lib.js';
import { h, clear } from '/editor/dom.js';
import { motionOptions, reducedMotion } from '/editor/app-motion.js';

/** A text as the characters a reader sees (a flag, a letter with its accent), which is what gets its own ink. */
export const graphemes = lib.editor.characters;

/** A text in its resting ink, one piece. */
export function inkText(text) {
  return h('span', { class: 'ink' }, text);
}

/**
 * A text lit as the one piece it is, not split: a fill of a single mark, for `paintInk` and `settleInk`.
 * For what is shown in place of a cheer's words (its name), which has no words to fill one by one.
 */
export function wholeInk(node) {
  clearTimeout(easingBack.get(node));
  node.classList.remove('settling');
  return { spans: [node.firstElementChild], last: [] };
}

// Texts easing back, each with the timer after which it is one piece again.
const easingBack = new WeakMap();

/** Splits `node`'s text into `chars` and measures them, once: `{ spans, widths, along, size, last }`. */
export function splitInk(node, chars) {
  clearTimeout(easingBack.get(node));
  node.classList.remove('settling');
  clear(node);
  const marks = chars.map(c => h('span', { class: 'ch' }, c));
  node.append(...marks);
  const widths = marks.map(mark => mark.getBoundingClientRect().width);
  // Wrapped text counts in reading order: a character's position is its offset along the text.
  const along = []; let sum = 0;
  for (const width of widths) { along.push(sum); sum += width; }
  return { spans: marks, widths, along, size: parseFloat(getComputedStyle(node).fontSize) || 16, last: [] };
}

/**
 * Sets each character's ink for this frame; only changed values touch the page. `inksAt(fill, time)`
 * says each character's (lib/lyricsview.js's `fillInks`). Reduce Motion: no sweep, the whole text is
 * lit at once while `on`.
 */
export function paintInk(fill, on, inksAt, time) {
  const values = reducedMotion() ? null : inksAt(fill, time);
  for (let i = 0; i < fill.spans.length; i++) {
    const b = values ? values[i] : on ? 1 : 0;
    if (fill.last[i] !== b) { fill.last[i] = b; fill.spans[i].style.setProperty('--b', String(b)); }
  }
}

/** One piece of text again, in its resting ink (as `node` was drawn with `inkText(text)`). */
export function restInk(node, text) {
  clearTimeout(easingBack.get(node));
  easingBack.delete(node);
  node.classList.remove('settling');
  if (node.childElementCount !== 1 || !node.firstElementChild.classList.contains('ink')) clear(node).append(inkText(text));
}

/** What was just sung or shouted eases back to its resting ink, and is then one piece of text again. */
export function settleInk(node, text) {
  node.classList.add('settling');
  for (const mark of node.querySelectorAll('.ink, .ch')) mark.style.setProperty('--b', '0');
  clearTimeout(easingBack.get(node));
  const wait = motionOptions('enter').duration;
  if (wait > 0) easingBack.set(node, setTimeout(restInk, wait + 50, node, text));
  else restInk(node, text);
}
