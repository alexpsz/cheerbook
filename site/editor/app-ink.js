// The ink fill on the page, shared by the lyric list's focus line and the cheers under a line: a text
// split into characters measured once, each character's ink (--b: 0 the dim ink, 1 the full ink)
// written only when it changes. What the ink is at a time is lib/lyricsview.js's to say.
import { h, clear } from '/editor/dom.js';
import { reducedMotion } from '/editor/app-motion.js';

/** A text as the characters a reader sees (a flag, a letter with its accent), which is what gets its own ink. */
export const graphemes = text => (typeof Intl !== 'undefined' && Intl.Segmenter
  ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map(part => part.segment)
  : [...text]);

/** Splits `node`'s text into `chars` and measures them, once: `{ spans, widths, along, size, last }`. */
export function splitInk(node, chars) {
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

/** What was just sung or shouted eases back to the dim ink. */
export function settleInk(node) {
  node.classList.add('settling');
  for (const mark of node.querySelectorAll('.ch')) mark.style.setProperty('--b', '0');
}
