// The ink fill on the page, shared by the lyric list's focus line and the cheers under a line: a text
// split into characters measured once, each character's ink (--b: 0 the dim ink, 1 the full ink)
// written only when it changes. What the ink is at a time is lib/lyricsview.js's to say.
import { h, clear } from '/editor/dom.js';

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

/** Sets each character's ink (`values`, or one number for them all); only changed values touch the page. */
export function writeInk(fill, values) {
  for (let i = 0; i < fill.spans.length; i++) {
    const b = typeof values === 'number' ? values : values[i];
    if (fill.last[i] !== b) { fill.last[i] = b; fill.spans[i].style.setProperty('--b', String(b)); }
  }
}

/** What was just sung or shouted eases back to the dim ink. */
export function settleInk(node) {
  node.classList.add('settling');
  for (const mark of node.querySelectorAll('.ink, .ch')) mark.style.setProperty('--b', '0');
}
