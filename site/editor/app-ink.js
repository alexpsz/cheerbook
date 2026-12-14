// Only active lyrics and cheers are split. --b runs from resting (0) to full ink (1).
import lib from '/editor/lib.js';
import { h, clear } from '/editor/dom.js';
import { motionOptions, reducedMotion } from '/editor/app-motion.js';
export const graphemes = lib.editor.characters;
export const inkText = text => h('span', { class: 'ink' }, text);
const easingBack = new WeakMap(); // Texts easing back, each with the timer after which it is one piece again.
export function splitInk(node, text, timing) {
  clearTimeout(easingBack.get(node));
  node.classList.remove('settling');
  clear(node);
  const chars = graphemes(text),
    marks = chars.map(c => h('span', { class: 'ch' }, c));
  node.append(...marks);
  return { spans: marks, last: [], ...timing?.(chars) };
}
/** A fixed line's brightness depends only on its lit width or last lit character. Reduced motion uses a boolean. */
export function paintInk(fill, on, time) {
  const { widths, last } = fill,
    view = lib.lyricsview;
  const edge = reducedMotion() ? on : widths ? view.litWidth(widths, time, fill) : view.litCharacters(fill, time);
  if (edge === fill.edge) return;
  view.visitInks(fill, edge, fill.spans.length, (i, b) => {
    if (last[i] !== b) {
      last[i] = b;
      fill.spans[i].style.setProperty('--b', String(b));
    }
  });
  fill.edge = edge;
}
/** One piece of text again, in its resting ink (as `node` was drawn with `inkText(text)`). */
export function restInk(node, text) {
  clearTimeout(easingBack.get(node));
  easingBack.delete(node);
  node.classList.remove('settling');
  if (node.childElementCount !== 1 || !node.firstElementChild.classList.contains('ink'))
    clear(node).append(inkText(text));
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
